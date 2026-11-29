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
    subtitles::{Client as SubtitleClient, SubtitleResult},
    torrent::{TorrentInput, TransferConfig, TransferSession},
};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::Arc,
    time::Duration,
};

#[derive(Parser, Debug)]
struct Args {
    #[arg(long, default_value = "0")]
    port: u16,
    #[arg(long)]
    instance_id: String,
    #[arg(long)]
    download_dir: PathBuf,
    #[arg(long)]
    state_dir: PathBuf,
}

struct AppState {
    session: Arc<TransferSession>,
    instance_id: String,
    subtitle_key: String,
    subtitle_dir: PathBuf,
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

#[derive(Deserialize)]
struct SubtitleSearchRequest {
    query: String,
    #[serde(default)]
    hash: Option<String>,
    #[serde(default = "default_languages")]
    languages: String,
}

#[derive(Deserialize)]
struct SubtitleDownloadRequest {
    file_id: u64,
    file_name: String,
    language: String,
    #[serde(default)]
    release: String,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    hash_match: bool,
    #[serde(default)]
    hearing_impaired: bool,
    video_stem: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SubtitleResultView {
    file_id: u64,
    file_name: String,
    language: String,
    release: String,
    downloads: u64,
    hash_match: bool,
    hearing_impaired: bool,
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
    let session = TransferSession::start(transfer_config)
        .await
        .context("start upstream Flick transfer session")?;
    let state = Arc::new(AppState {
        session: Arc::new(session),
        instance_id: args.instance_id.clone(),
        subtitle_key: std::env::var("FLICK_OPENSUBTITLES_KEY").unwrap_or_default(),
        subtitle_dir,
    });

    let router = Router::new()
        .route("/health", get(health))
        .route("/v1/torrents", get(list).post(start))
        .route("/v1/torrents/resolve", post(resolve))
        .route("/v1/torrents/{id}/media", get(media))
        .route("/v1/subtitles/search", post(subtitle_search))
        .route("/v1/subtitles/download", post(subtitle_download))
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
        .resolve(input(body.input).map_err(ApiError::internal)?, Vec::new(), Duration::from_secs(60))
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(resolved))
}

async fn start(
    State(state): State<Arc<AppState>>,
    Json(body): Json<StartRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let resolved = state
        .session
        .resolve(input(body.input).map_err(ApiError::internal)?, Vec::new(), Duration::from_secs(60))
        .await
        .map_err(ApiError::internal)?;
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
    let range = parse_range(&headers, total).map_err(ApiError::internal)?;
    let mut blocking = stream.into_blocking(&tokio::runtime::Handle::current());
    if range.0 > 0 {
        blocking
            .seek(range.0)
            .map_err(ApiError::internal)?;
    }
    let length = range.1 - range.0 + 1;
    // Keep one blocking task per HTTP response instead of spawning one task
    // for every 64 KiB read. A torrent read may wait for a verified piece, so
    // the blocking side must stay off the Tokio worker threads; the channel
    // gives the response backpressure without a mutex around every chunk.
    let (sender, receiver) =
        tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(4);
    tokio::task::spawn_blocking(move || {
        let mut stream = blocking;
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
    let body = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|item| (item, receiver))
    });
    let mut response = Body::from_stream(body).into_response();
    *response.status_mut() = if range.0 == 0 && range.1 + 1 == total {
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
    headers.insert(CONTENT_TYPE, "application/octet-stream".parse().unwrap());
    headers.insert(CONTENT_LENGTH, length.to_string().parse().unwrap());
    if range.0 != 0 || range.1 + 1 != total {
        headers.insert(
            CONTENT_RANGE,
            format!("bytes {}-{}/{}", range.0, range.1, total)
                .parse()
                .unwrap(),
        );
    }
    Ok(response)
}

async fn subtitle_search(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SubtitleSearchRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let client = SubtitleClient::new(&state.subtitle_key).map_err(ApiError::internal)?;
    let results = client
        .search(
            body.query.trim(),
            body.hash.as_deref(),
            &body.languages,
        )
        .await
        .map_err(ApiError::internal)?;
    let results = results.into_iter().map(subtitle_view).collect::<Vec<_>>();
    Ok(Json(serde_json::json!({"items": results})))
}

async fn subtitle_download(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SubtitleDownloadRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let client = SubtitleClient::new(&state.subtitle_key).map_err(ApiError::internal)?;
    let result = SubtitleResult {
        file_id: body.file_id,
        file_name: body.file_name,
        language: body.language,
        release: body.release,
        downloads: body.downloads,
        hash_match: body.hash_match,
        hearing_impaired: body.hearing_impaired,
    };
    let subtitle = client.download(&result).await.map_err(ApiError::internal)?;
    let path = subtitle
        .save(&state.subtitle_dir, &body.video_stem)
        .map_err(ApiError::internal)?;
    let text = tokio::fs::read_to_string(&path)
        .await
        .map_err(ApiError::internal)?;
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("subtitle.srt")
        .to_owned();
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("srt")
        .to_owned();
    Ok(Json(serde_json::json!({
        "fileName": file_name,
        "language": result.language,
        "extension": extension,
        "text": text
    })))
}

fn input(value: String) -> Result<TorrentInput> {
    let value = value.trim().to_owned();
    ensure!(!value.is_empty(), "torrent input is empty");
    if value.starts_with("magnet:") {
        Ok(TorrentInput::Magnet(value))
    } else {
        Ok(TorrentInput::File(value.into()))
    }
}

fn default_languages() -> String {
    "en".into()
}

fn subtitle_view(result: SubtitleResult) -> SubtitleResultView {
    SubtitleResultView {
        file_id: result.file_id,
        file_name: result.file_name,
        language: result.language,
        release: result.release,
        downloads: result.downloads,
        hash_match: result.hash_match,
        hearing_impaired: result.hearing_impaired,
    }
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
