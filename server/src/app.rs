//! Server state, router and background loops (shared world, MySQL persistence, monitoring).
use crate::admin_api;
use crate::auth_api;
use crate::backup;
pub use crate::db::now_secs;
use crate::db::{Db, SessionUser};
use crate::engine::initialize_game;
use crate::world::{resolve_world_dir, World};
use crate::ws;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::body::{Body, Bytes};
use axum::extract::{Path as AxPath, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::{Json, Router};
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

pub type ApiError = (StatusCode, Json<Value>);
pub type ApiResult = Result<Json<Value>, ApiError>;
pub type User = SessionUser;

pub fn err(code: StatusCode, msg: &str) -> ApiError {
    (code, Json(json!({"error": msg})))
}

#[derive(Clone, Debug)]
pub struct SharedWorld {
    pub state: crate::model::GameState,
    pub last_tick: Instant,
    pub last_persist: Instant,
    pub speed: f32,
    pub tick_ms: u64,
}

#[derive(Default)]
pub struct AuthLimiter {
    pub hits: HashMap<String, (Instant, u32)>,
    pub login_failures: HashMap<String, (Instant, u32)>,
}

#[derive(Default)]
pub struct RuntimeMetrics {
    pub tick_ms_ema: f64,
    pub persist_ms_ema: f64,
    pub db_ms_ema: f64,
    pub persisted_at: u64,
    pub error_count: i64,
    pub last_tick_at: u64,
}

pub struct AppState {
    pub world: Arc<World>,
    pub db: Arc<Db>,
    pub game: Mutex<SharedWorld>,
    pub started: Instant,
    pub ip_users: Mutex<HashMap<String, Vec<String>>>,
    pub admin_token: String,
    pub auth_limiter: Mutex<AuthLimiter>,
    pub ws_connections: AtomicUsize,
    pub maintenance: AtomicBool,
    pub metrics: Mutex<RuntimeMetrics>,
    pub session_ttl_secs: u64,
    pub world_dir: PathBuf,
    pub world_cache: Mutex<HashMap<String, Bytes>>,
}

impl AppState {
    pub fn is_admin_token(&self, headers: &HeaderMap) -> bool {
        if self.admin_token.is_empty() { return false; }
        headers.get("x-admin-token").and_then(|v| v.to_str().ok()).map(|t| t == self.admin_token).unwrap_or(false)
    }

    pub fn bearer(headers: &HeaderMap, token_q: Option<&str>) -> Option<String> {
        let bearer = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|s| s.to_string());
        bearer.or_else(|| token_q.map(|s| s.to_string())).filter(|s| !s.is_empty())
    }

    pub fn get_user(&self, headers: &HeaderMap, token_q: Option<&str>) -> Option<User> {
        let token = Self::bearer(headers, token_q)?;
        let user = self.db.get_session(&token).ok().flatten()?;
        // Guest-only accounts were removed; legacy guest sessions are no longer valid.
        if user.guest { return None; }
        Some(user)
    }

    pub fn allow_auth(&self, headers: &HeaderMap) -> bool {
        let ip = client_ip(headers);
        let mut lim = self.auth_limiter.lock().unwrap();
        let now = Instant::now();
        let entry = lim.hits.entry(ip).or_insert((now, 0));
        if now.duration_since(entry.0) > Duration::from_secs(60) { *entry = (now, 0); }
        entry.1 += 1;
        entry.1 <= 60
    }

    pub fn auth_locked(&self, key: &str) -> bool {
        let lim = self.auth_limiter.lock().unwrap();
        if let Some((t, n)) = lim.login_failures.get(key) {
            return *n >= 8 && t.elapsed() < Duration::from_secs(300);
        }
        false
    }

    pub fn note_auth_failure(&self, key: &str) {
        let mut lim = self.auth_limiter.lock().unwrap();
        let now = Instant::now();
        let e = lim.login_failures.entry(key.to_string()).or_insert((now, 0));
        if now.duration_since(e.0) > Duration::from_secs(300) { *e = (now, 0); }
        e.1 += 1;
    }

    pub fn clear_auth_failures(&self, key: &str) {
        self.auth_limiter.lock().unwrap().login_failures.remove(key);
    }

    pub fn note_ip(&self, headers: &HeaderMap, user_id: &str) {
        let ip = client_ip(headers);
        let mut map = self.ip_users.lock().unwrap();
        let entry = map.entry(ip).or_default();
        if !entry.iter().any(|u| u == user_id) { entry.push(user_id.to_string()); }
    }

    pub fn log_error(&self, source: &str, message: &str, meta: Option<&str>) {
        self.db.record_error("error", source, message, meta);
        let mut m = self.metrics.lock().unwrap();
        m.error_count += 1;
    }
}

pub fn client_ip(headers: &HeaderMap) -> String {
    headers.get("x-forwarded-for").and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()).map(|s| s.to_string()))
        .unwrap_or_else(|| "local".to_string())
}

pub fn now_iso() -> String {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0).to_string()
}

pub fn rand_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

pub fn hash_password(pw: &str) -> Result<String, String> {
    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let salt = SaltString::encode_b64(&salt).map_err(|e| e.to_string())?;
    let hash = Argon2::default().hash_password(pw.as_bytes(), &salt).map_err(|e| e.to_string())?;
    Ok(hash.to_string())
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .ok()
        .map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

pub fn unauthorized() -> ApiError {
    err(StatusCode::UNAUTHORIZED, "unauthorized")
}

pub fn country_of_user(st: &crate::model::GameState, user: &User) -> Option<crate::model::Cid> {
    st.countries.iter().find(|c| c.user_id.as_deref() == Some(user.id.as_str())).map(|c| c.cid)
}

/// Release any country still attached to a legacy guest-only account. Guest login was
/// removed, so those countries return to AI on startup (written to the replay log for
/// deterministic catch-up, with player-facing neutral wording).
fn reconcile_guest_countries(state: &AppState) {
    let owned: Vec<(crate::model::Cid, String)> = {
        let g = state.game.lock().unwrap();
        g.state.countries.iter().filter_map(|c| c.user_id.clone().map(|uid| (c.cid, uid))).collect()
    };
    let mut released = 0usize;
    for (cid, uid) in owned {
        if state.db.user_is_guest(&uid) != Some(true) { continue; }
        let mut g = state.game.lock().unwrap();
        if let Some(c) = g.state.countries.get_mut(cid as usize) {
            if c.user_id.as_deref() == Some(uid.as_str()) {
                c.user_id = None; c.username = None; c.is_ai = true; c.ai_personality = "opportunist".into();
                g.state.record_system_mutation(cid, json!({"type": "_release", "reason": "legacy_guest"}));
                released += 1;
            }
        }
    }
    if released > 0 {
        let snap = {
            let mut g = state.game.lock().unwrap();
            g.last_persist = Instant::now();
            g.state.clone()
        };
        let tick = snap.tick;
        let _ = state.db.persist_world(&snap, tick, None);
        eprintln!("reconcile: released {released} legacy guest countries");
    }
}

async fn api_not_found() -> ApiError {
    err(StatusCode::NOT_FOUND, "not_found")
}

fn resolve_client_dist() -> PathBuf {
    if let Ok(v) = std::env::var("IRONFRONT_CLIENT_DIST") { return PathBuf::from(v); }
    for c in ["client/dist", "../client/dist"] {
        let p = PathBuf::from(c);
        if p.exists() { return p; }
    }
    PathBuf::from("client/dist")
}

fn resolve_client_static() -> PathBuf {
    if let Ok(v) = std::env::var("IRONFRONT_CLIENT_STATIC") { return PathBuf::from(v); }
    for c in ["client/static", "../client/static"] {
        let p = PathBuf::from(c);
        if p.exists() { return p; }
    }
    PathBuf::from("client/static")
}

async fn security_headers(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert("x-content-type-options", axum::http::HeaderValue::from_static("nosniff"));
    h.insert("x-frame-options", axum::http::HeaderValue::from_static("DENY"));
    h.insert("referrer-policy", axum::http::HeaderValue::from_static("strict-origin-when-cross-origin"));
    h.insert("permissions-policy", axum::http::HeaderValue::from_static("geolocation=(), microphone=(), camera=()"));
    h.insert("x-ironfront-world", axum::http::HeaderValue::from_static("shared"));
    res
}

async fn observability(State(state): State<Arc<AppState>>, req: Request, next: Next) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let t = Instant::now();
    let res = next.run(req).await;
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    if res.status().is_server_error() {
        let msg = format!("{} {} -> {}", method, path, res.status().as_u16());
        state.db.record_error("error", "http", &msg, Some(&format!("{{\"ms\":{ms:.1}}}")));
    } else if ms > 1500.0 && !path.starts_with("/world") {
        state.db.record_error("warn", "slow", &format!("{path} took {ms:.0}ms"), None);
    }
    res
}

pub async fn run() {
    let world_dir = resolve_world_dir();
    let world = Arc::new(World::load_from(&world_dir).expect("load world data"));
    let db = match Db::connect() {
        Ok(d) => Arc::new(d),
        Err(e) => {
            eprintln!("FATAL: database unavailable: {e}");
            std::process::exit(2);
        }
    };
    // Bootstrap owner from env (password never stored in source).
    let admin_user = std::env::var("IRONFRONT_ADMIN_USER").unwrap_or_else(|_| "admin".to_string());
    let admin_pass = std::env::var("IRONFRONT_ADMIN_PASSWORD").unwrap_or_default();
    if !admin_pass.is_empty() {
        if let Ok(hash) = hash_password(&admin_pass) {
            if let Err(e) = db.bootstrap_admin(&admin_user, &hash) {
                eprintln!("admin bootstrap warning: {e}");
            }
        }
    }
    let speed = std::env::var("IRONFRONT_SPEED").ok().and_then(|s| s.parse::<f32>().ok()).unwrap_or(1.0).clamp(0.25, 8.0);
    let default_tick_ms = (2400.0 / speed as f64) as u64;
    let tick_ms = std::env::var("IRONFRONT_TICK_MS").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(default_tick_ms).max(60);
    let state_opt = db.load_world(&world);
    let fresh = state_opt.is_none();
    let game_state = state_opt.unwrap_or_else(|| {
        let mut st = initialize_game(&world, "world", speed, 20261230, &[]);
        st.kind = "world".to_string();
        st
    });
    if fresh {
        let _ = db.persist_world(&game_state, game_state.tick, Some(now_secs()));
        // Seed the current season row from env/config.
        db.ensure_active_season(&world.meta.version, now_secs());
    }
    let state = Arc::new(AppState {
        world: world.clone(),
        db: db.clone(),
        game: Mutex::new(SharedWorld {
            state: game_state,
            last_tick: Instant::now(),
            last_persist: Instant::now(),
            speed,
            tick_ms,
        }),
        started: Instant::now(),
        ip_users: Mutex::new(HashMap::new()),
        admin_token: std::env::var("IRONFRONT_ADMIN_TOKEN").unwrap_or_default(),
        auth_limiter: Mutex::new(AuthLimiter::default()),
        ws_connections: AtomicUsize::new(0),
        maintenance: AtomicBool::new(false),
        metrics: Mutex::new(RuntimeMetrics::default()),
        session_ttl_secs: 30 * 86400,
        world_dir: world_dir.clone(),
        world_cache: Mutex::new(HashMap::new()),
    });
    let tick_state = state.clone();
    tokio::spawn(async move { tick_loop(tick_state).await; });
    let metric_state = state.clone();
    tokio::spawn(async move { metrics_loop(metric_state).await; });
    let backup_state = state.clone();
    tokio::spawn(async move { backup_loop(backup_state).await; });
    reconcile_guest_countries(&state);

    let dist = resolve_client_dist();
    let static_dir = resolve_client_static();
    let index = dist.join("index.html");
    let admin_page = dist.join("admin.html");
    let static_service = ServeDir::new(&dist).fallback(ServeFile::new(&index));
    let font_service = ServeDir::new(static_dir.join("fonts"));
    let icon_service = ServeDir::new(static_dir.join("icons"));
    let manifest_file = ServeFile::new(static_dir.join("manifest.webmanifest"));
    let sw_file = ServeFile::new(static_dir.join("sw.js"));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/world/stats", get(crate::world_api::world_stats))
        .route("/api/world/snapshot", get(crate::world_api::world_snapshot))
        .route("/api/world/ranking", get(crate::world_api::world_ranking))
        .route("/api/world/share", get(crate::world_api::world_share))
        .route("/api/world/audit", get(crate::world_api::world_audit))
        .route("/api/world/profile", get(crate::world_api::world_profile))
        .route("/api/world/replay", get(crate::world_api::world_replay))
        .route("/api/world/pick", post(crate::world_api::pick_country))
        .route("/api/world/tiles/:layer", get(crate::world_api::world_tiles))
        .route("/api/auth/register", post(auth_api::register))
        .route("/api/auth/login", post(auth_api::login))
        .route("/api/auth/logout", post(auth_api::logout))
        .route("/api/me", get(auth_api::me))
        .route("/api/admin/overview", get(admin_api::legacy_overview))
        .route("/api/admin/moderate", post(admin_api::legacy_moderate))
        .route("/api/admin/auth/login", post(admin_api::admin_login))
        .route("/api/admin/auth/logout", post(admin_api::admin_logout))
        .route("/api/admin/me", get(admin_api::admin_me))
        .route("/api/admin/dashboard", get(admin_api::dashboard))
        .route("/api/admin/players", get(admin_api::players))
        .route("/api/admin/player/:id", get(admin_api::player_detail))
        .route("/api/admin/orders", get(admin_api::orders))
        .route("/api/admin/audit", get(admin_api::audit_log))
        .route("/api/admin/events", get(admin_api::events))
        .route("/api/admin/metrics", get(admin_api::metrics))
        .route("/api/admin/world", get(admin_api::world_admin))
        .route("/api/admin/backups", get(admin_api::backups))
        .route("/api/admin/anticheat", get(admin_api::anticheat))
        .route("/api/admin/action", post(admin_api::admin_action))
        .route("/api/*rest", any(api_not_found))
        .route("/ws", get(ws::ws_handler))
        .route("/world/tiles/base.webp", get(serve_world_base_tile))
        .route("/world/tiles/:z/:x/:file", get(serve_world_tile))
        .route("/world/:name", get(serve_world_file))
        .nest_service("/fonts", font_service)
        .nest_service("/icons", icon_service)
        .route_service("/manifest.webmanifest", manifest_file)
        .route_service("/sw.js", sw_file)
        .route_service("/admin", ServeFile::new(admin_page.clone()))
        .route_service("/admin/", ServeFile::new(admin_page))
        .fallback_service(static_service)
        .layer(CompressionLayer::new())
        .layer(middleware::from_fn(security_headers))
        .layer(middleware::from_fn_with_state(state.clone(), observability))
        .with_state(state);

    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0".to_string());
    let listener = tokio::net::TcpListener::bind(format!("{bind}:{port}")).await.expect("bind");
    println!(
        "Ironfront v2 server listening on http://{bind}:{port} ({} countries, {} provinces, MySQL storage, one shared world)",
        world.meta.countries.len(), world.meta.provinces.len()
    );
    axum::serve(listener, app).await.expect("serve");
}

#[derive(serde::Deserialize)]
struct TilePath {
    z: u32,
    x: u32,
    file: String,
}

fn tile_response(path: PathBuf) -> Response {
    match std::fs::read(&path) {
        Ok(bytes) => {
            let mut res = Response::new(Body::from(bytes));
            let h = res.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/webp"));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=31536000, immutable"));
            res
        }
        Err(_) => (StatusCode::NOT_FOUND, "not found").into_response(),
    }
}

async fn serve_world_base_tile(State(state): State<Arc<AppState>>) -> Response {
    tile_response(state.world_dir.join("tiles").join("base.webp"))
}

async fn serve_world_tile(State(state): State<Arc<AppState>>, AxPath(t): AxPath<TilePath>) -> Response {
    if t.z < 1 || t.z > 4 {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    let Some(stem) = t.file.strip_suffix(".webp") else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let Ok(y) = stem.parse::<u32>() else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    let cols = 1u32 << (t.z + 1);
    let rows = 1u32 << t.z;
    if t.x >= cols || y >= rows {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    tile_response(
        state.world_dir.join("tiles").join(format!("z{}", t.z)).join(t.x.to_string()).join(format!("{y}.webp")),
    )
}

/// Serves world JSON chunks with a pre-gzipped in-memory cache: the 1.4 MB compressed
/// dataset is generated once per process instead of re-compressing every request, so the
/// map loads quickly even on a busy shared host or weak phone connection.
async fn serve_world_file(State(state): State<Arc<AppState>>, AxPath(name): AxPath<String>, headers: HeaderMap) -> Response {
    let safe = name.ends_with(".json")
        && !name.contains("..")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
    if !safe {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    }
    let accepts_gzip = headers.get(header::ACCEPT_ENCODING).and_then(|v| v.to_str().ok()).map(|v| v.contains("gzip")).unwrap_or(false);
    let bytes: Bytes = if accepts_gzip {
        let cached = state.world_cache.lock().unwrap().get(&name).cloned();
        match cached {
            Some(b) => b,
            None => {
                let path = state.world_dir.join(&name);
                let Ok(raw) = std::fs::read(&path) else { return (StatusCode::NOT_FOUND, "not found").into_response(); };
                let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(6));
                if enc.write_all(&raw).is_err() { return (StatusCode::INTERNAL_SERVER_ERROR, "encode error").into_response(); }
                let Ok(out) = enc.finish() else { return (StatusCode::INTERNAL_SERVER_ERROR, "encode error").into_response(); };
                let bytes = Bytes::from(out);
                state.world_cache.lock().unwrap().insert(name.clone(), bytes.clone());
                bytes
            }
        }
    } else {
        let path = state.world_dir.join(&name);
        match std::fs::read(&path) {
            Ok(raw) => Bytes::from(raw),
            Err(_) => return (StatusCode::NOT_FOUND, "not found").into_response(),
        }
    };
    let mut res = Response::new(Body::from(bytes));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=300"));
    h.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    if accepts_gzip {
        h.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    }
    res
}

async fn backup_loop(state: Arc<AppState>) {
    let interval_secs = std::env::var("IRONFRONT_BACKUP_INTERVAL_SECS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(86400).max(300);
    let initial_delay = std::env::var("IRONFRONT_BACKUP_FIRST_SECS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(120);
    tokio::time::sleep(Duration::from_secs(initial_delay)).await;
    loop {
        let st = state.clone();
        let _ = tokio::task::spawn_blocking(move || {
            match backup::backup_now(&st.db.config) {
                Ok(v) => {
                    let name = v["file"].as_str().unwrap_or("backup").to_string();
                    let _ = st.db.record_error("info", "backup", &format!("automatic backup ok: {name}"), None);
                }
                Err(e) => {
                    let _ = st.db.record_error("error", "backup", &format!("automatic backup failed: {e}"), None);
                }
            }
        }).await;
        tokio::time::sleep(Duration::from_secs(interval_secs)).await;
    }
}

async fn tick_loop(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_millis(100));
    loop {
        interval.tick().await;
        let tick_start = Instant::now();
        let (snap, ticked, tick_ms_now) = {
            let mut g = state.game.lock().unwrap();
            if g.last_tick.elapsed() < Duration::from_millis(g.tick_ms) {
                continue;
            }
            g.last_tick = Instant::now();
            if g.state.finished { continue; }
            g.state.tick(&state.world);
            let ms = tick_start.elapsed().as_secs_f64() * 1000.0;
            let due = g.last_persist.elapsed() > Duration::from_secs(12);
            if due { g.last_persist = Instant::now(); }
            (if due { Some(g.state.clone()) } else { None }, true, ms)
        };
        if ticked {
            let mut m = state.metrics.lock().unwrap();
            m.tick_ms_ema = if m.tick_ms_ema == 0.0 { tick_ms_now } else { m.tick_ms_ema * 0.9 + tick_ms_now * 0.1 };
            m.last_tick_at = now_secs();
        }
        if let Some(snap) = snap {
            let db = state.db.clone();
            let st = state.clone();
            let tick = snap.tick;
            let _ = tokio::task::spawn_blocking(move || {
                let t = Instant::now();
                match db.persist_world(&snap, tick, None) {
                    Ok(stats) => {
                        let mut m = st.metrics.lock().unwrap();
                        m.persist_ms_ema = stats.ms;
                        m.persisted_at = now_secs();
                    }
                    Err(e) => {
                        eprintln!("persist failed: {e}");
                        st.db.record_error("error", "persist", &e, None);
                    }
                }
                let _ = t;
            }).await;
        }
    }
}

async fn metrics_loop(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_secs(20));
    loop {
        interval.tick().await;
        let (ok, db_ms) = state.db.ping();
        let (tick, players, alive, wars) = {
            let g = state.game.lock().unwrap();
            let alive = g.state.countries.iter().filter(|c| c.alive).count() as i64;
            let players = g.state.countries.iter().filter(|c| !c.is_ai && c.alive && c.user_id.is_some()).count() as i64;
            (g.state.tick, players, alive, g.state.wars.len() as i64)
        };
        let _ = alive; let _ = wars;
        let (tick_ms, persist_ms, errors) = {
            let mut m = state.metrics.lock().unwrap();
            m.db_ms_ema = if m.db_ms_ema == 0.0 { db_ms } else { m.db_ms_ema * 0.8 + db_ms * 0.2 };
            (m.tick_ms_ema, m.persist_ms_ema, m.error_count)
        };
        let memory_mb = read_memory_mb();
        let ws = state.ws_connections.load(Ordering::Relaxed) as i64;
        state.db.record_metrics(tick, players, ws, tick_ms, if ok { db_ms } else { 9999.0 }, persist_ms, memory_mb, errors);
    }
}

fn read_memory_mb() -> f64 {
    if let Ok(s) = std::fs::read_to_string("/proc/self/statm") {
        if let Some(pages) = s.split_whitespace().nth(1).and_then(|v| v.parse::<f64>().ok()) {
            return (pages * 4096.0) / 1048576.0;
        }
    }
    0.0
}

pub fn memory_mb() -> f64 { read_memory_mb() }

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    let (ok, db_ms) = state.db.ping();
    let (tick, playing, finished) = {
        let g = state.game.lock().unwrap();
        (g.state.tick, g.state.countries.iter().filter(|c| !c.is_ai && c.alive && c.user_id.is_some()).count(), g.state.finished)
    };
    let mem = read_memory_mb();
    let maint = state.maintenance.load(Ordering::Relaxed);
    Json(json!({
        "status": if ok && !maint { "ok" } else if ok { "maintenance" } else { "degraded" },
        "db": if ok { "ok" } else { "error" },
        "db_ms": (db_ms * 100.0).round() / 100.0,
        "engine": "mysql",
        "uptime_sec": state.started.elapsed().as_secs(),
        "world": "shared",
        "tick": tick,
        "players": playing,
        "countries": state.world.meta.countries.len(),
        "provinces": state.world.meta.provinces.len(),
        "ws_connections": state.ws_connections.load(Ordering::Relaxed),
        "memory_mb": (mem * 10.0).round() / 10.0,
        "finished": finished,
        "maintenance": maint,
        "version": "2.0.0",
        "time": now_secs(),
    }))
}

/// Helper used by main binary when resolving backups at startup.
#[allow(dead_code)]
pub fn backup_info() -> Vec<Value> { backup::list_backups() }
