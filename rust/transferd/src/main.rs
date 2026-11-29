mod subtitles_api;

use anyhow::{Context, Result, ensure};
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{
        HeaderMap, StatusCode,
        header::{ACCEPT_RANGES, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE},
    },
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use bytes::Bytes;
use clap::Parser;
use flick_upstream::{
    torrent::{TorrentInput, TransferConfig, TransferSession},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

#[derive(Parser, Debug)]
struct Args {
    #[arg(long, default_value = "0")]
    port: u16,
    #[arg(long)]
    tls_probe: Option<String>,
    #[arg(long)]
    instance_id: String,
    #[arg(long)]
    download_dir: PathBuf,
    #[arg(long)]
    state_dir: PathBuf,
    #[arg(long, default_value = "512")]
    playback_cache_mib: u64,
}

struct AppState {
    session: Arc<TransferSession>,
    instance_id: String,
    subtitle_key: String,
    subtitle_dir: PathBuf,
    resolved: tokio::sync::Mutex<HashMap<String, flick_upstream::torrent::ResolvedTorrent>>,
    hashes: tokio::sync::Mutex<HashMap<String, String>>,
    subtitle_download: tokio::sync::Mutex<()>,
}

#[derive(Deserialize)]
struct ResolveRequest {
    input: String,
}

#[derive(Deserialize)]
struct StartRequest {
    input: String,
    #[serde(default)]
    files: Vec<usize>,
}

#[derive(Deserialize)]
struct MediaQuery {
    index: usize,
}

#[derive(Serialize)]
struct Ready {
    ready: bool,
    instance_id: String,
    upstream: &'static str,
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = Args::parse();
    if let Some(url) = &args.tls_probe {
        let response = reqwest::Client::builder().https_only(true).timeout(Duration::from_secs(12)).build()?
            .head(url).send().await.context("TLS probe failed")?;
        println!("FLICK_TLS_OK {}", response.status().as_u16());
        return Ok(());
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "flick_tv_transferd=info".into()),
        )
        .with_writer(std::io::stderr)
        .init();

    let subtitle_dir = args.state_dir.join("subtitles");
    let mut transfer_config = TransferConfig::local(args.download_dir, args.state_dir);
    // The product is local-first: no remote library or Tailscale service is
    // exposed. Magnet playback still needs public BitTorrent discovery, so
    // let the upstream core use DHT and its fallback trackers.
    transfer_config.public_discovery = true;
    transfer_config.playback_cache_limit_bytes = Some(
        args.playback_cache_mib
            .checked_mul(1024 * 1024)
            .context("playback cache limit overflows bytes")?,
    );
    let session = TransferSession::start(transfer_config)
        .await
        .context("start upstream Flick transfer session")?;
    let state = Arc::new(AppState {
        session: Arc::new(session),
        instance_id: args.instance_id.clone(),
        subtitle_key: std::env::var("FLICK_OPENSUBTITLES_KEY").unwrap_or_default(),
        subtitle_dir,
        resolved: tokio::sync::Mutex::new(HashMap::new()),
        hashes: tokio::sync::Mutex::new(HashMap::new()),
        subtitle_download: tokio::sync::Mutex::new(()),
    });

    let router = Router::new()
        .route("/health", get(health))
        .route("/v1/torrents", get(list).post(start))
        .route("/v1/torrents/resolve", post(resolve))
        .route("/v1/torrents/{id}/release", post(release_playback))
        .route("/v1/torrents/release-all", post(release_all_playback))
        .route("/v1/torrents/{id}/media", get(media))
        .route("/v1/library", get(library))
        .route("/v1/subtitles/search", post(subtitles_api::search))
        .route("/v1/subtitles/download", post(subtitles_api::download))
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind(("127.0.0.1", args.port)).await?;
    let port = listener.local_addr()?.port();
    println!("FLICK_TV_TRANSFERD_READY {} {}", port, args.instance_id);

    let shutdown_state = state.clone();
    tokio::select! {
        result = axum::serve(listener, router) => result?,
        _ = tokio::signal::ctrl_c() => {},
    }
    shutdown_state.session.shutdown().await;
    Ok(())
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Ready> {
    Json(Ready {
        ready: true,
        instance_id: state.instance_id.clone(),
        upstream: "flick@5260f9b8ca55",
    })
}

async fn resolve(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ResolveRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let resolved = state
        .session
        .resolve(input(body.input.clone()).await.map_err(ApiError::internal)?, Vec::new(), Duration::from_secs(60))
        .await
        .map_err(ApiError::internal)?;
    let mut cache = state.resolved.lock().await;
    if cache.len() >= 8 { cache.clear(); }
    cache.insert(body.input, resolved.clone());
    Ok(Json(resolved))
}

async fn start(
    State(state): State<Arc<AppState>>,
    Json(body): Json<StartRequest>,
) -> Result<impl IntoResponse, ApiError> {
    ApiError::require(!body.files.is_empty(), "Select at least one video file")?;
    let cached = state.resolved.lock().await.remove(&body.input);
    let resolved = if let Some(cached) = cached { cached } else {
        state.session.resolve(input(body.input).await?, Vec::new(), Duration::from_secs(60)).await?
    };
    ApiError::require(body.files.iter().all(|index| resolved.files.iter().any(|file| file.index == *index && flick_upstream::library::is_video(&file.relative_path))), "Only video files may be selected")?;
    let id = state
        .session
        .download(&resolved, (!body.files.is_empty()).then_some(body.files))
        .await
        .map_err(ApiError::internal)?;
    state
        .session
        .resume(&id, Vec::new())
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(state.session.snapshot(&id).map_err(ApiError::internal)?))
}

async fn list(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    Ok(Json(state.session.snapshots().map_err(ApiError::internal)?))
}

async fn release_playback(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    state.session.release_playback(&id).await?;
    Ok(Json(serde_json::json!({"released": true, "id": id})))
}

async fn release_all_playback(
    State(state): State<Arc<AppState>>,
) -> Result<impl IntoResponse, ApiError> {
    state.session.release_all_playback().await?;
    Ok(Json(serde_json::json!({"released": true})))
}

async fn media(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<MediaQuery>,
    headers: HeaderMap,
) -> Result<axum::response::Response, ApiError> {
    // libmpv issues HTTP Range requests while probing and seeking. The
    // upstream VerifiedStream only exposes verified bytes, so every range is
    // served from a fresh seekable stream and never reads sparse data.
    let stream = state
        .session
        .open_stream(&id, query.index)
        .await
        .map_err(ApiError::internal)?;
    let total = stream.len();
    if total == 0 {
        return Err(ApiError::internal(anyhow::anyhow!("empty media file")));
    }
    let ranged = headers.contains_key(RANGE);
    let range = match parse_range(&headers, total) {
        Ok(range) => range,
        Err(_) => {
            let mut response = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            response.headers_mut().insert(CONTENT_RANGE, format!("bytes */{total}").parse().unwrap());
            return Ok(response);
        }
    };
    let blocking = stream.into_blocking(&tokio::runtime::Handle::current());
    let cancel = blocking.canceller();
    let length = range.1 - range.0 + 1;
    // Keep one blocking task per HTTP response instead of spawning one task
    // for every 64 KiB read. A torrent read may wait for a verified piece, so
    // the blocking side must stay off the Tokio worker threads; the channel
    // gives the response backpressure without a mutex around every chunk.
    let (sender, receiver) =
        tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(4);
    tokio::task::spawn_blocking(move || {
        let mut stream = blocking;
        if range.0 > 0 {
            if let Err(error) = stream.seek(range.0) {
                let _ = sender.blocking_send(Err(error));
                return;
            }
        }
        let mut remaining = length;
        while remaining > 0 {
            let count = remaining.min(64 * 1024) as usize;
            let mut bytes = vec![0; count];
            let read = match stream.read(&mut bytes) {
                Ok(read) => read,
                Err(error) => {
                    let _ = sender.blocking_send(Err(error));
                    return;
                }
            };
            if read == 0 {
                return;
            }
            bytes.truncate(read);
            remaining -= read as u64;
            if sender
                .blocking_send(Ok(Bytes::from(bytes)))
                .is_err()
            {
                // The client disconnected. Dropping the verified stream
                // cancels any pending piece read in the upstream engine.
                return;
            }
        }
    });
    let receiver = MediaReader { receiver, cancel };
    let body = futures_util::stream::unfold(receiver, |mut reader| async move {
        reader.receiver.recv().await.map(|item| (item, reader))
    });
    let mut response = Body::from_stream(body).into_response();
    *response.status_mut() = if !ranged {
        StatusCode::OK
    } else {
        StatusCode::PARTIAL_CONTENT
    };
    let headers = response.headers_mut();
    // The browser preview normally reaches this endpoint through the Go
    // redirect. Keep media readable after that cross-port redirect while the
    // Android libmpv client remains unaffected.
    headers.insert("access-control-allow-origin", "*".parse().unwrap());
    headers.insert("cache-control", "no-store".parse().unwrap());
    headers.insert(ACCEPT_RANGES, "bytes".parse().unwrap());
    let file_path = state.session.snapshot(&id).ok().and_then(|s| s.files.into_iter().find(|f| f.index == query.index)).map(|f| f.path);
    let content_type = match file_path.as_ref().and_then(|p|p.extension()).and_then(|e|e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4", "webm" => "video/webm", "mkv" => "video/x-matroska", _ => "application/octet-stream",
    };
    headers.insert(CONTENT_TYPE, content_type.parse().unwrap());
    headers.insert(CONTENT_LENGTH, length.to_string().parse().unwrap());
    if ranged {
        headers.insert(
            CONTENT_RANGE,
            format!("bytes {}-{}/{}", range.0, range.1, total)
                .parse()
                .unwrap(),
        );
    }
    Ok(response)
}

struct MediaReader {
    receiver: tokio::sync::mpsc::Receiver<Result<Bytes, std::io::Error>>,
    cancel: tokio_util::sync::CancellationToken,
}
impl Drop for MediaReader {
    fn drop(&mut self) { self.cancel.cancel(); }
}

async fn library(State(state): State<Arc<AppState>>) -> Result<impl IntoResponse, ApiError> {
    let mut items = Vec::new();
    for snapshot in state.session.snapshots()? {
        for file in snapshot.files.iter().filter(|f| f.selected && flick_upstream::library::is_video(&f.path)) {
            let episode = flick_upstream::library::parse_episode(&file.path);
            let filename = file.path.file_name().unwrap_or_default().to_string_lossy().to_string();
            let title = flick_upstream::library::display_title(&file.path);
            let (series, series_key, season, number) = match episode {
                Some(e) => (e.show.clone(), e.show_key(), e.season, e.episode),
                None => (String::new(), String::new(), 0, 0),
            };
            items.push(serde_json::json!({
                "id":format!("{}:{}",snapshot.infohash,file.index),
                "title":title,"torrentId":snapshot.infohash,"index":file.index,
                "series":series,"seriesKey":series_key,"season":season,"episode":number,
                "query":flick_upstream::subtitles::query_from_title(&filename),
                "position":0,"duration":0,"progress":0,"poster":"poster-sintel",
                "meta":format!("Torrent · {:.1} MB",file.length as f64/1_000_000.),
            }));
        }
    }
    items.sort_by(|a,b| {
        a["seriesKey"].as_str().cmp(&b["seriesKey"].as_str())
            .then(a["season"].as_u64().cmp(&b["season"].as_u64()))
            .then(a["episode"].as_u64().cmp(&b["episode"].as_u64()))
            .then(a["title"].as_str().cmp(&b["title"].as_str()))
    });
    Ok(Json(serde_json::json!({"items":items})))
}

async fn input(value: String) -> Result<TorrentInput> {
    let value = value.trim().to_owned();
    ensure!(!value.is_empty(), "torrent input is empty");
    if value.starts_with("magnet:") { return Ok(TorrentInput::Magnet(value)); }
    if value.starts_with("https://") { return Ok(TorrentInput::Url(value)); }
    ensure!(!value.contains("://"), "Use a magnet link or HTTPS torrent URL");
    Ok(TorrentInput::File(value.into()))
}

fn parse_range(headers: &HeaderMap, total: u64) -> Result<(u64, u64)> {
    let Some(value) = headers.get(RANGE) else {
        return Ok((0, total - 1));
    };
    let value = value.to_str().context("invalid Range header")?;
    let value = value
        .strip_prefix("bytes=")
        .context("only byte ranges are supported")?;
    ensure!(!value.contains(','), "multiple byte ranges are unsupported");
    let (start, end) = value.split_once('-').context("invalid byte range")?;
    if start.is_empty() {
        let suffix: u64 = end.parse().context("invalid suffix range")?;
        ensure!(suffix > 0, "suffix range is empty");
        let length = suffix.min(total);
        return Ok((total - length, total - 1));
    }
    let start: u64 = start.parse().context("invalid range start")?;
    ensure!(start < total, "range starts beyond media");
    let end = if end.is_empty() {
        total - 1
    } else {
        end.parse::<u64>().context("invalid range end")?.min(total - 1)
    };
    ensure!(start <= end, "range start is after range end");
    Ok((start, end))
}

struct ApiError(anyhow::Error);

impl ApiError {
    fn require(condition: bool, message: &str) -> Result<(), Self> {
        if condition { Ok(()) } else { Err(Self::internal(anyhow::anyhow!("{message}"))) }
    }
    fn internal(error: impl Into<anyhow::Error>) -> Self {
        Self(error.into())
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(error: anyhow::Error) -> Self {
        Self(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> axum::response::Response {
        (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({"error": self.0.to_string()})),
        )
            .into_response()
    }
}

impl From<std::io::Error> for ApiError { fn from(e: std::io::Error) -> Self { Self::internal(e) } }
impl From<serde_json::Error> for ApiError { fn from(e: serde_json::Error) -> Self { Self::internal(e) } }
impl From<tokio::task::JoinError> for ApiError { fn from(e: tokio::task::JoinError) -> Self { Self::internal(e) } }
