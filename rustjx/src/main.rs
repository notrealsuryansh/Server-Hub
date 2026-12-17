use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::sse::{Event, KeepAlive, Sse},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::{
    convert::Infallible,
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::{Duration, Instant},
};
use sysinfo::System;
use tokio::sync::{broadcast, RwLock};
use tower_http::compression::CompressionLayer;

#[derive(Clone, Serialize)]
pub struct HostSnapshot {
    pub cpu_percent: f32,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
    pub ram_percent: f32,
    pub uptime_seconds: u64,
    pub os: &'static str,
    pub arch: &'static str,
    pub js_engine: &'static str,
}

#[derive(Clone)]
pub struct AppState {
    pub started_at: Instant,
    pub sys: Arc<RwLock<System>>,
    pub tx: broadcast::Sender<HostSnapshot>,
    pub workspace_root: PathBuf,
    pub auth_token: Option<String>,
}

#[derive(Deserialize)]
pub struct CommandCheckRequest {
    pub binary: String,
    pub cwd: Option<String>,
}

#[derive(Serialize)]
pub struct HealthResponse {
    pub ok: bool,
    pub runtime: &'static str,
    pub js_engine: &'static str,
    pub uptime_ms: u128,
}

const fn active_js_engine() -> &'static str {
    if cfg!(feature = "boa") && !cfg!(feature = "v8") {
        "boa"
    } else {
        "v8"
    }
}

fn validate_binary_name(bin: &str) -> Result<(), &'static str> {
    if bin.is_empty() || bin.len() > 64 {
        return Err("Invalid executable name length");
    }
    if !bin
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Executable name contains disallowed characters");
    }
    Ok(())
}

fn resolve_safe_cwd(workspace_root: &Path, relative: &str) -> Result<PathBuf, &'static str> {
    let candidate = workspace_root.join(relative);
    let canonical = candidate.canonicalize().map_err(|_| "Invalid working directory")?;
    let root_canon = workspace_root
        .canonicalize()
        .map_err(|_| "Invalid workspace root")?;
    if !canonical.starts_with(&root_canon) {
        return Err("Path traversal outside workspace root rejected");
    }
    Ok(canonical)
}

async fn sample_host(sys_lock: &RwLock<System>) -> HostSnapshot {
    let mut sys = sys_lock.write().await;
    sys.refresh_cpu_usage();
    sys.refresh_memory();
    let ram_total_mb = sys.total_memory() / (1024 * 1024);
    let ram_used_mb = sys.used_memory() / (1024 * 1024);
    let ram_percent = if ram_total_mb > 0 {
        (ram_used_mb as f32 / ram_total_mb as f32) * 100.0
    } else {
        0.0
    };

    HostSnapshot {
        cpu_percent: sys.global_cpu_usage(),
        ram_used_mb,
        ram_total_mb,
        ram_percent,
        uptime_seconds: System::uptime(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        js_engine: active_js_engine(),
    }
}

fn check_auth(headers: &HeaderMap, state: &AppState) -> Result<(), StatusCode> {
    if let Some(expected) = &state.auth_token {
        let auth = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let token = auth.strip_prefix("Bearer ").unwrap_or("");
        if token != expected {
            return Err(StatusCode::UNAUTHORIZED);
        }
    }
    Ok(())
}

async fn health_handler(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        ok: true,
        runtime: "rustjx-axum",
        js_engine: active_js_engine(),
        uptime_ms: state.started_at.elapsed().as_millis(),
    })
}

async fn metrics_handler(
    headers: HeaderMap,
    State(state): State<AppState>,
) -> Result<Json<HostSnapshot>, StatusCode> {
    check_auth(&headers, &state)?;
    let snap = sample_host(&state.sys).await;
    Ok(Json(snap))
}

async fn telemetry_sse(
    headers: HeaderMap,
    State(state): State<AppState>,
) -> Result<Sse<impl tokio_stream::Stream<Item = Result<Event, Infallible>>>, StatusCode> {
    check_auth(&headers, &state)?;
    let mut rx = state.tx.subscribe();
    let stream = async_stream::stream! {
        loop {
            match rx.recv().await {
                Ok(snap) => {
                    if let Ok(json) = serde_json::to_string(&snap) {
                        yield Ok(Event::default().event("metrics").data(json));
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    // Bounded broadcast backpressure: skip lagged ticks without blocking producers.
                    continue;
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    };

    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15))))
}

async fn validate_command_handler(
    headers: HeaderMap,
    State(state): State<AppState>,
    Json(payload): Json<CommandCheckRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    check_auth(&headers, &state).map_err(|s| (s, "Unauthorized".to_string()))?;
    validate_binary_name(&payload.binary).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    let cwd = resolve_safe_cwd(&state.workspace_root, payload.cwd.as_deref().unwrap_or("."))
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    // Non-blocking async probe with explicit arg array (never shell: true).
    let output = tokio::process::Command::new(&payload.binary)
        .arg("--version")
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, format!("Spawn failed: {e}")))?;

    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(Json(serde_json::json!({
        "available": output.status.success(),
        "version": version
    })))
}

#[tokio::main]
async fn main() {
    let mut sys = System::new_all();
    sys.refresh_all();

    let (tx, _) = broadcast::channel::<HostSnapshot>(32);
    let state = AppState {
        started_at: Instant::now(),
        sys: Arc::new(RwLock::new(sys)),
        tx: tx.clone(),
        workspace_root: std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
        auth_token: std::env::var("SERVERHUB_AUTH_TOKEN").ok().filter(|s| !s.is_empty()),
    };

    // Bounded async sampling loop only pushes when subscribers exist.
    let bg_state = state.clone();
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(2));
        loop {
            ticker.tick().await;
            if bg_state.tx.receiver_count() > 0 {
                let snap = sample_host(&bg_state.sys).await;
                let _ = bg_state.tx.send(snap);
            }
        }
    });

    // Mount custom Axum endpoints alongside RustJX SSR/static route handlers.
    let app = Router::new()
        .route("/api/health", get(health_handler))
        .route("/api/metrics", get(metrics_handler))
        .route("/api/telemetry/sse", get(telemetry_sse))
        .route("/api/runtime/probe", post(validate_command_handler))
        .layer(CompressionLayer::new())
        .with_state(state);

    // Bind localhost by default unless explicit authenticated bind requested.
    let bind_addr: SocketAddr = std::env::var("SERVERHUB_BIND")
        .unwrap_or_else(|_| "127.0.0.1:3000".to_string())
        .parse()
        .expect("Invalid SERVERHUB_BIND socket address");

    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .expect("Failed to bind ServerHub RustJX listener");
    println!(
        "ServerHub RustJX/Axum server ({}) listening on http://{}",
        active_js_engine(),
        bind_addr
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("Axum server exited unexpectedly");
}
