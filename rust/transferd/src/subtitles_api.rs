//! HTTP adaptation only. Search, sorting, saving and the hash algorithm belong
//! to the pinned upstream module; never hash sparse/unverified torrent bytes.
use super::{ApiError, AppState};
use anyhow::{Context, Result, ensure};
use axum::{Json, extract::State};
use flick_upstream::subtitles::{Client, SubtitleResult};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{io::{Seek, SeekFrom, Write}, path::PathBuf, sync::Arc, time::{Duration, SystemTime, UNIX_EPOCH}};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SearchRequest {
    #[serde(default)] query: String,
    #[serde(default)] title: String,
    #[serde(default)] hash: Option<String>,
    #[serde(default)] languages: String,
    #[serde(default)] api_key: String,
    #[serde(default)] torrent_id: Option<String>,
    #[serde(default)] index: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DownloadRequest {
    #[serde(alias = "file_id")] file_id: u64,
    #[serde(alias = "file_name")] file_name: String,
    language: String,
    #[serde(default)] release: String,
    #[serde(default)] downloads: u64,
    #[serde(default, alias = "hash_match")] hash_match: bool,
    #[serde(default, alias = "hearing_impaired")] hearing_impaired: bool,
    #[serde(alias = "video_stem")] video_stem: String,
    #[serde(default)] api_key: String,
}

pub(super) async fn search(State(state): State<Arc<AppState>>, Json(body): Json<SearchRequest>) -> Result<Json<Value>, ApiError> {
    let key = if body.api_key.is_empty() { &state.subtitle_key } else { &body.api_key };
    let client = Client::new(key)?;
    let query = if body.query.trim().is_empty() {
        flick_upstream::subtitles::query_from_title(&body.title)
    } else { body.query.trim().to_owned() };
    ApiError::require(!query.is_empty() || body.hash.is_some(), "Enter a video title")?;
    let hash = match (body.hash, body.torrent_id) {
        (Some(hash), _) => Some(hash),
        (None, Some(id)) => verified_hash(&state, &id, body.index).await,
        _ => None,
    };
    let languages = if body.languages.is_empty() { "zh,en" } else { &body.languages };
    let results = client.search(&query, hash.as_deref(), languages).await?;
    let items = results.into_iter().map(|r| json!({
        "fileId":r.file_id,"fileName":r.file_name,"language":r.language,
        "release":r.release,"downloads":r.downloads,"hashMatch":r.hash_match,
        "hearingImpaired":r.hearing_impaired,
    })).collect::<Vec<_>>();
    Ok(Json(json!({"items":items,"query":query,"matchMode":if hash.is_some() {"hash"} else {"title"}})))
}

pub(super) async fn download(State(state): State<Arc<AppState>>, Json(body): Json<DownloadRequest>) -> Result<Json<Value>, ApiError> {
    ApiError::require(body.file_id>0, "Invalid subtitle file")?;
    let _download_guard = state.subtitle_download.lock().await;
    let cache_dir = state.subtitle_dir.join("cache");
    let cached = cache_dir.join(format!("{}.json",body.file_id));
    if let Ok(bytes) = tokio::fs::read(&cached).await {
        if let Ok(mut value) = serde_json::from_slice::<Value>(&bytes) {
            value["cached"]=json!(true);
            return Ok(Json(value));
        }
    }
    let key = if body.api_key.is_empty() { &state.subtitle_key } else { &body.api_key };
    let client = Client::new(key)?;
    let result = SubtitleResult {file_id:body.file_id,file_name:body.file_name,language:body.language,
        release:body.release,downloads:body.downloads,hash_match:body.hash_match,hearing_impaired:body.hearing_impaired};
    let subtitle = client.download(&result).await?;
    let folder = state.subtitle_dir.clone();
    let stem = body.video_stem;
    let path = tokio::task::spawn_blocking(move || subtitle.save(&folder,&stem)).await??;
    let bytes = tokio::fs::read(&path).await?;
    let text = decode(&bytes)?;
    let value = json!({"fileName":path.file_name().unwrap_or_default().to_string_lossy(),
        "extension":path.extension().unwrap_or_default().to_string_lossy(),
        "language":result.language,"text":text,"cached":false});
    tokio::fs::create_dir_all(&cache_dir).await?;
    // Cache the decoded file rather than the expiring download link. Reopening
    // the same result must not spend another OpenSubtitles download quota.
    let temp = cached.with_extension(format!("{}.tmp",nonce()));
    tokio::fs::write(&temp,serde_json::to_vec(&value)?).await?;
    tokio::fs::rename(&temp,&cached).await?;
    Ok(Json(value))
}

fn decode(bytes: &[u8]) -> Result<String> {
    ensure!(!bytes.contains(&0) || bytes.starts_with(&[0xff,0xfe]) || bytes.starts_with(&[0xfe,0xff]), "Bitmap subtitles require image extraction; choose SRT, VTT or ASS");
    if let Ok(text)=std::str::from_utf8(bytes) { return Ok(text.trim_start_matches('\u{feff}').to_owned()); }
    let mut detector=chardetng::EncodingDetector::new();detector.feed(bytes,true);
    let encoding=encoding_rs::Encoding::for_bom(bytes).map(|v|v.0).unwrap_or_else(||detector.guess(None,true));
    let (text,_,errors)=encoding.decode(bytes);
    ensure!(!errors,"Could not decode subtitle text");
    Ok(text.into_owned())
}

struct Probe(PathBuf);
impl Drop for Probe { fn drop(&mut self) { let _=std::fs::remove_file(&self.0); } }
struct CancelRead(tokio_util::sync::CancellationToken);
impl Drop for CancelRead { fn drop(&mut self) { self.0.cancel(); } }
fn nonce() -> u128 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos() }

async fn verified_hash(state: &AppState,id: &str,index: usize) -> Option<String> {
    let deadline=tokio::time::Instant::now()+Duration::from_secs(2);
    let key=format!("{id}:{index}");
    if let Some(hash)=state.hashes.lock().await.get(&key) { return Some(hash.clone()); }
    let stream=tokio::time::timeout_at(deadline,state.session.open_stream(id,index)).await.ok()?.ok()?;
    let mut stream=stream.into_blocking(&tokio::runtime::Handle::current());
    let _cancel_on_drop=CancelRead(stream.canceller());
    let folder=state.subtitle_dir.clone();
    let work=tokio::task::spawn_blocking(move || -> Result<String> {
        let size=stream.len();
        ensure!(size>=65536,"Video too small for hash");
        std::fs::create_dir_all(&folder)?;
        let probe=Probe(folder.join(format!("hash-{}.tmp",nonce())));
        let mut file=std::fs::OpenOptions::new().create_new(true).read(true).write(true).open(&probe.0)?;
        file.set_len(size)?;
        for offset in [0,size-65536] {
            stream.seek(offset)?;
            let mut data=vec![0;65536];let mut n=0;
            while n<data.len() { let read=stream.read(&mut data[n..])?;ensure!(read>0,"Unexpected end of video");n+=read; }
            file.seek(SeekFrom::Start(offset))?;file.write_all(&data)?;
        }
        file.flush()?;
        // Delegate the actual OpenSubtitles hash algorithm to upstream.
        flick_upstream::subtitles::movie_hash(&probe.0).context("Identify video")
    });
    let outcome=tokio::time::timeout_at(deadline,work).await;
    let hash=outcome.ok()?.ok()?.ok()?;
    state.hashes.lock().await.insert(key,hash.clone());
    Some(hash)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn webview_download_contract_accepts_camel_case() {
        let request:DownloadRequest=serde_json::from_value(json!({"fileId":42,"fileName":"Movie.zh.srt","language":"zh","videoStem":"Movie","hashMatch":true})).unwrap();
        assert_eq!(request.file_id,42);assert!(request.hash_match);
    }
    #[test] fn decodes_bom_and_chinese_legacy_text() {
        assert_eq!(decode(b"\xef\xbb\xbfHello").unwrap(),"Hello");
        assert_eq!(decode(&[0xff,0xfe,0x2d,0x4e,0x87,0x65]).unwrap(),"中文");
        assert!(decode(b"\x00bitmap").is_err());
    }
}
