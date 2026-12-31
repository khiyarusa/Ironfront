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
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{any, get, post};
use axum::{Json, Router};
use rand::RngCore;
use serde_json::{json, Value};
use std::collections::HashMap;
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
        self.db.get_session(&token).ok().flatten()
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

/// Release a country owned by a user (guest logout, orphan cleanup). Persists the world
/// immediately so the shared map frees the country for the next player.
pub fn release_owned_country(state: &AppState, user_id: &str, username: &str, reason: &str) -> bool {
    let mut g = state.game.lock().unwrap();
    let Some(cid) = g.state.countries.iter().position(|c| c.user_id.as_deref() == Some(user_id)) else {
        return false;
    };
    {
        let c = &mut g.state.countries[cid];
        c.user_id = None;
        c.username = None;
        c.is_ai = true;
        c.ai_personality = "opportunist".to_string();
    }
    g.state.record_system_mutation(cid as crate::model::Cid, json!({"type": "_release", "reason": reason}));
    let name_fa = state.world.meta.countries.get(cid).map(|c| c.fa.clone()).unwrap_or_else(|| format!("#{cid}"));
    let name_en = state.world.meta.countries.get(cid).map(|c| c.name.clone()).unwrap_or_else(|| format!("#{cid}"));
    match reason {
        "guest_logout" => g.state.push_event(
            "guest_left",
            &format!("{username} از بازی خارج شد؛ کشور {name_fa} آزاد شد."),
            &format!("{username} left; {name_en} is free again."),
            None, Some(cid as u16), 1,
        ),
        _ => g.state.push_event(
            "guest_released",
            &format!("کشور {name_fa} از مهمان رهاشده آزاد شد."),
            &format!("{name_en} released from an inactive guest."),
            None, Some(cid as u16), 1,
        ),
    }
    g.last_persist = Instant::now();
    let snap = g.state.clone();
    let tick = snap.tick;
    drop(g);
    let _ = state.db.persist_world(&snap, tick, None);
    true
}

/// Guests are temporary: if their session is gone (logout or server-side cleanup) their
/// country goes back to AI. Permanent accounts keep their country across logins/restarts.
fn reconcile_guest_countries(state: &AppState) {
    let owned: Vec<(crate::model::Cid, String)> = {
        let g = state.game.lock().unwrap();
        g.state.countries.iter().filter_map(|c| c.user_id.clone().map(|uid| (c.cid, uid))).collect()
    };
    let mut released = 0usize;
    for (cid, uid) in owned {
        let should_release = match state.db.user_is_guest(&uid) {
            Some(true) => !state.db.user_has_active_session(&uid),
            None => true,
            Some(false) => false,
        };
        if should_release {
            let username = format!("guest:{uid}");
            let mut g = state.game.lock().unwrap();
            if let Some(c) = g.state.countries.get_mut(cid as usize) {
                if c.user_id.as_deref() == Some(uid.as_str()) {
                    c.user_id = None; c.username = None; c.is_ai = true; c.ai_personality = "opportunist".into();
                    g.state.record_system_mutation(cid, json!({"type": "_release", "reason": "guest_reconcile"}));
                    g.state.push_event(
                        "guest_released",
                        "کشور یک مهمان رهاشده آزاد شد.",
                        "An inactive guest's country was released.",
                        None, Some(cid), 1,
                    );
                    released += 1;
                }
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
        eprintln!("reconcile: released {released} guest countries");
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
    });
    let tick_state = state.clone();
    tokio::spawn(async move { tick_loop(tick_state).await; });
    let metric_state = state.clone();
    tokio::spawn(async move { metrics_loop(metric_state).await; });
    let backup_state = state.clone();
    tokio::spawn(async move { backup_loop(backup_state).await; });
    reconcile_guest_countries(&state);
    sweep_stale_guests(&state);

    let dist = resolve_client_dist();
    let static_dir = resolve_client_static();
    let index = dist.join("index.html");
    let admin_page = dist.join("admin.html");
    let static_service = ServeDir::new(&dist).fallback(ServeFile::new(&index));
    let world_service = ServeDir::new(&world_dir);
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
        .route("/api/auth/guest", post(auth_api::guest))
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
        .nest_service("/world", world_service)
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

fn sweep_stale_guests(state: &AppState) {
    let hours = std::env::var("IRONFRONT_GUEST_RELEASE_HOURS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(72);
    if hours == 0 { return; }
    let ids = state.db.stale_guest_countries(hours * 3600);
    if ids.is_empty() { return; }
    let mut g = state.game.lock().unwrap();
    let mut released = 0;
    for cid in ids {
        if let Some(c) = g.state.countries.get_mut(cid as usize) {
            if c.user_id.is_some() && !c.is_ai {
                c.user_id = None;
                c.username = None;
                c.is_ai = true;
                c.ai_personality = "opportunist".to_string();
                g.state.record_system_mutation(cid as crate::model::Cid, json!({"type": "_release", "reason": "guest_stale"}));
                released += 1;
            }
        }
    }
    if released > 0 {
        g.state.push_event(
            "guest_released",
            &format!("{released} کشور مهمان‌های غایب به حالت هوش مصنوعی برگشت."),
            &format!("{released} abandoned guest countries returned to AI."),
            None, None, 1,
        );
        g.last_persist = Instant::now();
        let snap = g.state.clone();
        let tick = snap.tick;
        drop(g);
        let _ = state.db.persist_world(&snap, tick, None);
    }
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
        let mut do_sweep = false;
        let (snap, ticked, tick_ms_now) = {
            let mut g = state.game.lock().unwrap();
            if g.last_tick.elapsed() < Duration::from_millis(g.tick_ms) {
                continue;
            }
            g.last_tick = Instant::now();
            if g.state.finished { continue; }
            g.state.tick(&state.world);
            do_sweep = g.state.tick % 750 == 0;
            let ms = tick_start.elapsed().as_secs_f64() * 1000.0;
            let due = g.last_persist.elapsed() > Duration::from_secs(12);
            if due { g.last_persist = Instant::now(); }
            (if due { Some(g.state.clone()) } else { None }, true, ms)
        };
        if ticked {
            if do_sweep { sweep_stale_guests(&state); }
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
        "version": "2.0.0-stage1",
        "time": now_secs(),
    }))
}

/// Helper used by main binary when resolving backups at startup.
#[allow(dead_code)]
pub fn backup_info() -> Vec<Value> { backup::list_backups() }
