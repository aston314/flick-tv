use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
};
use clap::Parser;
use flick_upstream::torrent::{TorrentInput, TransferConfig, TransferSession};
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
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "flick_tv_transferd=info".into()),
        )
        .with_writer(std::io::stderr)
        .init();

    let session = TransferSession::start(TransferConfig::local(
        args.download_dir,
        args.state_dir,
    ))
    .await
    .context("start upstream Flick transfer session")?;
    let state = Arc::new(AppState {
        session: Arc::new(session),
        instance_id: args.instance_id.clone(),
    });

    let router = Router::new()
        .route("/health", get(health))
        .route("/v1/torrents", get(list).post(start))
        .route("/v1/torrents/resolve", post(resolve))
        .route("/v1/torrents/{id}/media", get(media))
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
) -> Result<impl IntoResponse, ApiError> {
    let stream = state
        .session
        .open_stream(&id, query.index)
        .await
        .map_err(ApiError::internal)?;
    if stream.is_empty() {
        return Err(ApiError::internal(anyhow::anyhow!("empty media file")));
    }
    // The first adapter milestone exposes the verified stream contract. The
    // native libmpv bridge will consume this stream directly in the next
    // change; keep the endpoint explicit so the HTTP API does not invent a
    // fake completed-file path.
    Ok((
        StatusCode::NOT_IMPLEMENTED,
        Json(serde_json::json!({
            "error": "verified media stream bridge pending",
            "length": stream.len()
        })),
    ))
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
