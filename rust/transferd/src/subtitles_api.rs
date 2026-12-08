//! Local torrent-file identity used to remember a subtitle choice for the
//! same exact file. This endpoint does not contact any subtitle provider.
use super::AppState;
use anyhow::{Context, Result, ensure};
use axum::{Json, extract::State};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{Seek, SeekFrom, Write},
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FingerprintRequest {
    torrent_id: String,
    #[serde(default)]
    index: usize,
}

pub(super) async fn fingerprint(
    State(state): State<Arc<AppState>>,
    Json(body): Json<FingerprintRequest>,
) -> Json<Value> {
    match verified_fingerprint(&state, &body.torrent_id, body.index).await {
        Some((hash, size)) => Json(json!({
            "hash": hash,
            "size": size,
            "matchMode": "local-file"
        })),
        None => Json(json!({"matchMode":"unavailable"})),
    }
}

async fn verified_fingerprint(state: &AppState, id: &str, index: usize) -> Option<(String, u64)> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    let key = format!("{id}:{index}");
    if let Some(value) = state.hashes.lock().await.get(&key) {
        return Some(value.clone());
    }

    let stream = tokio::time::timeout_at(deadline, state.session.open_stream(id, index))
        .await
        .ok()?
        .ok()?;
    let mut stream = stream.into_blocking(&tokio::runtime::Handle::current());
    let _cancel_on_drop = CancelRead(stream.canceller());
    let folder = state.subtitle_dir.clone();
    let work = tokio::task::spawn_blocking(move || -> Result<(String, u64)> {
        let size = stream.len();
        ensure!(size >= 65_536, "Video too small for file fingerprint");
        std::fs::create_dir_all(&folder)?;
        let probe = Probe(folder.join(format!("fingerprint-{}.tmp", nonce())));
        let mut file = std::fs::OpenOptions::new()
            .create_new(true)
            .read(true)
            .write(true)
            .open(&probe.0)?;
        file.set_len(size)?;
        for offset in [0, size - 65_536] {
            stream.seek(offset)?;
            let mut data = vec![0; 65_536];
            let mut read = 0;
            while read < data.len() {
                let count = stream.read(&mut data[read..])?;
                ensure!(count > 0, "Unexpected end of video");
                read += count;
            }
            file.seek(SeekFrom::Start(offset))?;
            file.write_all(&data)?;
        }
        file.flush()?;
        let hash = flick_upstream::subtitles::movie_hash(&probe.0)
            .context("Identify selected torrent file")?;
        Ok((hash, size))
    });
    let outcome = tokio::time::timeout_at(deadline, work).await;
    let fingerprint = outcome.ok()?.ok()?.ok()?;
    state.hashes.lock().await.insert(key, fingerprint.clone());
    Some(fingerprint)
}

struct Probe(PathBuf);
impl Drop for Probe {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

struct CancelRead(tokio_util::sync::CancellationToken);
impl Drop for CancelRead {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

fn nonce() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
}

#[cfg(test)]
mod tests {
    use super::*;
    use flick_upstream::torrent::{TorrentInput, TransferConfig, TransferSession};
    use librqbit::{AddTorrent, AddTorrentOptions, ListenerOptions, Session, SessionOptions};
    use std::{collections::HashMap, net::SocketAddr};

    #[tokio::test(flavor = "multi_thread")]
    async fn fingerprints_the_selected_file_from_a_verified_torrent_stream() -> Result<()> {
        const PIECE_BYTES: usize = 64 * 1024;
        let root = tempfile::tempdir()?;
        let seed_dir = root.path().join("seed");
        std::fs::create_dir(&seed_dir)?;
        let video_path = seed_dir.join("hash-fixture.mkv");
        let bytes = (0..512 * 1024)
            .map(|index| ((index * 37 + index / 101) % 251) as u8)
            .collect::<Vec<_>>();
        std::fs::write(&video_path, &bytes)?;
        let torrent = librqbit::create_torrent(
            &video_path,
            librqbit::CreateTorrentOptions {
                piece_length: Some(PIECE_BYTES as u32),
                ..Default::default()
            },
            &librqbit::spawn_utils::BlockingSpawner::new(1),
        )
        .await?;
        let torrent_bytes = torrent.as_bytes()?.to_vec();
        let seed = Session::new_with_opts(
            seed_dir.clone(),
            SessionOptions {
                dht: None,
                listen: Some(ListenerOptions {
                    listen_addr: ([127, 0, 0, 1], 0).into(),
                    ..Default::default()
                }),
                disable_local_service_discovery: true,
                ..Default::default()
            },
        )
        .await?;
        let seed_handle = seed
            .add_torrent(
                AddTorrent::from_bytes(torrent_bytes.clone()),
                Some(AddTorrentOptions {
                    output_folder: Some(seed_dir.to_string_lossy().into_owned()),
                    overwrite: true,
                    ..Default::default()
                }),
            )
            .await?
            .into_handle()
            .context("Missing local seed torrent")?;
        tokio::time::timeout(Duration::from_secs(10), seed_handle.wait_until_completed()).await??;
        let peer: SocketAddr = seed.listen_addr().context("Missing local seed listener")?;

        let receiver = TransferSession::start(TransferConfig::local(
            root.path().join("receiver"),
            root.path().join("receiver-state"),
        ))
        .await?;
        let resolved = receiver
            .resolve(
                TorrentInput::Bytes(torrent_bytes),
                vec![peer],
                Duration::from_secs(10),
            )
            .await?;
        let id = receiver.download(&resolved, Some(vec![0])).await?;
        receiver.resume(&id, vec![peer]).await?;
        tokio::time::timeout(
            Duration::from_secs(20),
            receiver.wait_for_completion(&id, Duration::from_secs(20)),
        )
        .await??;

        let state = AppState {
            session: Arc::new(receiver),
            instance_id: "hash-test".to_owned(),
            subtitle_dir: root.path().join("subtitles"),
            resolved: tokio::sync::Mutex::new(HashMap::new()),
            hashes: tokio::sync::Mutex::new(HashMap::new()),
        };
        let (actual, size) = verified_fingerprint(&state, &id, 0)
            .await
            .context("Could not fingerprint the selected verified torrent file")?;
        let expected = flick_upstream::subtitles::movie_hash(&video_path)?;
        assert_eq!(actual, expected);
        assert_eq!(size, bytes.len() as u64);
        assert_eq!(
            state.hashes.lock().await.get(&format!("{id}:0")),
            Some(&(expected, bytes.len() as u64))
        );
        state.session.shutdown().await;
        seed.stop().await;
        Ok(())
    }
}
