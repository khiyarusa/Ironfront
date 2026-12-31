// Ironfront authoritative server: one shared persistent world, HTTP API, WebSocket delta stream.
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::Response;
use axum::routing::{any, get, post};
use axum::{Json, Router};
use ironfront_server::engine::initialize_game;
use ironfront_server::model::*;
use ironfront_server::view::diff_views;
use ironfront_server::world::{resolve_world_dir, World};
use rand::RngCore;
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tower_http::compression::CompressionLayer;
use tower_http::services::{ServeDir, ServeFile};

type ApiError = (StatusCode, Json<Value>);
type ApiResult = Result<Json<Value>, ApiError>;

fn err(code: StatusCode, msg: &str) -> ApiError {
    (code, Json(json!({"error": msg})))
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
struct User {
    id: String,
    username: String,
    guest: bool,
}

struct SharedWorld {
    state: GameState,
    last_tick: Instant,
    last_persist: Instant,
    speed: f32,
    tick_ms: u64,
}

#[derive(Default)]
struct Moderation {
    muted: HashSet<String>,
    banned: HashSet<String>,
}

#[derive(Default)]
struct AuthLimiter {
    hits: HashMap<String, (Instant, u32)>,
}

fn allow_auth(state: &AppState, headers: &HeaderMap) -> bool {
    let ip = client_ip(headers);
    let mut lim = state.auth_limiter.lock().unwrap();
    let now = Instant::now();
    let entry = lim.hits.entry(ip).or_insert((now, 0));
    if now.duration_since(entry.0) > Duration::from_secs(60) { *entry = (now, 0); }
    entry.1 += 1;
    entry.1 <= 30
}

struct AppState {
    world: Arc<World>,
    db: Mutex<Connection>,
    sessions: Mutex<HashMap<String, User>>,
    game: Mutex<SharedWorld>,
    started: Instant,
    ip_users: Mutex<HashMap<String, Vec<String>>>,
    admin_token: String,
    moderation: Mutex<Moderation>,
    auth_limiter: Mutex<AuthLimiter>,
}

fn is_admin(state: &AppState, headers: &HeaderMap) -> bool {
    if state.admin_token.is_empty() { return false; }
    headers.get("x-admin-token").and_then(|v| v.to_str().ok()).map(|t| t == state.admin_token).unwrap_or(false)
}

fn admin_guard(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    if is_admin(state, headers) { Ok(()) } else { Err(err(StatusCode::FORBIDDEN, "admin_forbidden")) }
}

fn client_ip(headers: &HeaderMap) -> String {
    headers.get("x-forwarded-for").and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(',').next()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
        .or_else(|| headers.get("x-real-ip").and_then(|v| v.to_str().ok()).map(|s| s.to_string()))
        .unwrap_or_else(|| "local".to_string())
}

fn note_ip(state: &AppState, headers: &HeaderMap, user_id: &str) {
    let ip = client_ip(headers);
    let mut map = state.ip_users.lock().unwrap();
    let entry = map.entry(ip).or_default();
    if !entry.iter().any(|u| u == user_id) { entry.push(user_id.to_string()); }
}

fn now_iso() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    format!("{secs}")
}

fn rand_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

fn hash_password(pw: &str) -> Result<String, String> {
    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let salt = SaltString::encode_b64(&salt).map_err(|e| e.to_string())?;
    let hash = Argon2::default().hash_password(pw.as_bytes(), &salt).map_err(|e| e.to_string())?;
    Ok(hash.to_string())
}

fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .ok()
        .map(|h| Argon2::default().verify_password(pw.as_bytes(), &h).is_ok())
        .unwrap_or(false)
}

fn init_db(path: &str) -> Connection {
    let conn = Connection::open(path).expect("open sqlite");
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS users (
           id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS world_state (
           id INTEGER PRIMARY KEY CHECK(id = 1), state_json TEXT NOT NULL, updated_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS sessions (
           token TEXT PRIMARY KEY,
           user_id TEXT NOT NULL,
           username TEXT NOT NULL,
           guest INTEGER NOT NULL,
           created_at TEXT NOT NULL
         );",
    )
    .expect("schema");
    conn
}

fn save_session(db: &Connection, token: &str, user: &User) {
    let _ = db.execute(
        "INSERT OR REPLACE INTO sessions (token, user_id, username, guest, created_at) VALUES (?1,?2,?3,?4,?5)",
        params![token, user.id, user.username, if user.guest { 1i64 } else { 0i64 }, now_iso()],
    );
}

fn load_sessions(db: &Connection) -> HashMap<String, User> {
    let mut out = HashMap::new();
    let Ok(mut stmt) = db.prepare("SELECT token, user_id, username, guest FROM sessions") else {
        return out;
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            User {
                id: r.get(1)?,
                username: r.get(2)?,
                guest: r.get::<_, i64>(3)? != 0,
            },
        ))
    }) else {
        return out;
    };
    for row in rows.flatten() {
        out.insert(row.0, row.1);
    }
    out
}

fn persist_world(db: &Connection, st: &GameState) {
    if let Ok(json) = serde_json::to_string(st) {
        let _ = db.execute(
            "INSERT INTO world_state (id, state_json, updated_at) VALUES (1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at",
            params![json, now_iso()],
        );
    }
}

fn load_world(db: &Connection, world: &World) -> Option<GameState> {
    let raw: String = db
        .query_row("SELECT state_json FROM world_state WHERE id = 1", [], |r| r.get(0))
        .ok()?;
    let st: GameState = serde_json::from_str(&raw).ok()?;
    if st.provinces.len() != world.meta.provinces.len() || st.countries.len() != world.meta.countries.len() {
        return None;
    }
    Some(st)
}

fn get_user(state: &AppState, headers: &HeaderMap, token_q: Option<&str>) -> Option<User> {
    let bearer = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(|s| s.to_string());
    let token = bearer.or_else(|| token_q.map(|s| s.to_string()))?;
    if token.is_empty() {
        return None;
    }
    state.sessions.lock().unwrap().get(&token).cloned()
}

fn country_of_user(st: &GameState, user: &User) -> Option<Cid> {
    st.countries
        .iter()
        .find(|c| c.user_id.as_deref() == Some(user.id.as_str()))
        .map(|c| c.cid)
}

fn unauthorized() -> ApiError {
    err(StatusCode::UNAUTHORIZED, "unauthorized")
}

// ---------- Auth API ----------
#[derive(Deserialize)]
struct RegisterBody {
    username: String,
    password: String,
}

async fn register(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<RegisterBody>) -> ApiResult {
    if !allow_auth(&state, &headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let username = b.username.trim().to_string();
    if username.len() < 2 || username.len() > 24 {
        return Err(err(StatusCode::BAD_REQUEST, "invalid_username"));
    }
    if b.password.len() < 4 {
        return Err(err(StatusCode::BAD_REQUEST, "weak_password"));
    }
    if state.moderation.lock().unwrap().banned.contains(&username) {
        return Err(err(StatusCode::FORBIDDEN, "banned"));
    }
    let db = state.db.lock().unwrap();
    let exists: bool = db
        .query_row("SELECT count(*) FROM users WHERE username=?1", params![username], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        > 0;
    if exists {
        return Err(err(StatusCode::CONFLICT, "username_taken"));
    }
    let id = format!("u_{}", rand_hex(8));
    let hash = hash_password(&b.password).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "hash"))?;
    db.execute(
        "INSERT INTO users (id, username, pass_hash, created_at) VALUES (?1,?2,?3,?4)",
        params![id, username, hash, now_iso()],
    )
    .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let user = User { id, username, guest: false };
    let token = rand_hex(24);
    save_session(&db, &token, &user);
    drop(db);
    note_ip(&state, &headers, &user.id);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

async fn login(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<RegisterBody>) -> ApiResult {
    if !allow_auth(&state, &headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let username = b.username.trim().to_string();
    let db = state.db.lock().unwrap();
    let row: Result<(String, String), _> = db.query_row(
        "SELECT id, pass_hash FROM users WHERE username=?1",
        params![username],
        |r| Ok((r.get(0)?, r.get(1)?)),
    );
    drop(db);
    let (id, hash) = row.map_err(|_| err(StatusCode::UNAUTHORIZED, "bad_credentials"))?;
    if !verify_password(&b.password, &hash) {
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    }
    if state.moderation.lock().unwrap().banned.contains(&username) {
        return Err(err(StatusCode::FORBIDDEN, "banned"));
    }
    let user = User { id, username, guest: false };
    let token = rand_hex(24);
    {
        let db = state.db.lock().unwrap();
        save_session(&db, &token, &user);
    }
    note_ip(&state, &headers, &user.id);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

#[derive(Deserialize)]
struct GuestBody {
    name: Option<String>,
}

async fn guest(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<GuestBody>) -> ApiResult {
    if !allow_auth(&state, &headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let name = b.name.unwrap_or_default().trim().to_string();
    let username = if name.len() >= 2 { name } else { format!("مهمان {}", rand_hex(2)) };
    let user = User { id: format!("g_{}", rand_hex(8)), username, guest: true };
    let token = rand_hex(24);
    {
        let db = state.db.lock().unwrap();
        save_session(&db, &token, &user);
    }
    note_ip(&state, &headers, &user.id);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

async fn me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    Ok(Json(json!({"user": user})))
}

// ---------- World API ----------
async fn world_stats(State(state): State<Arc<AppState>>) -> Json<Value> {
    let w = &state.world;
    let (tick, speed, players) = {
        let g = state.game.lock().unwrap();
        let players = g.state.countries.iter().filter(|c| !c.is_ai && c.alive && c.user_id.is_some()).count();
        (g.state.tick, g.speed, players)
    };
    Json(json!({
        "countries": w.meta.countries.len(),
        "provinces": w.meta.provinces.len(),
        "cities": w.points.cities.len(),
        "ports": w.points.ports.len(),
        "airports": w.points.airports.len(),
        "curatedPoints": w.points.curated.len(),
        "landEdges": w.graph.land.len(),
        "roadEdges": w.graph.road.len(),
        "railEdges": w.graph.rail.len(),
        "airEdges": w.graph.air.len(),
        "seaZones": w.graph.sea_edges.len(),
        "straits": w.graph.straits.len(),
        "version": w.meta.version,
        "generated": w.meta.generated,
        "fullWorld": true,
        "tick": tick,
        "speed": speed,
        "players": players,
    }))
}

async fn world_snapshot(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = get_user(&state, &headers, None);
    let g = state.game.lock().unwrap();
    let viewer = user.as_ref().and_then(|u| country_of_user(&g.state, u));
    let view = g.state.snapshot(&state.world, viewer, viewer.is_none());
    Ok(Json(json!({"view": view})))
}

#[derive(Deserialize)]
struct PickBody {
    cid: Option<Cid>,
}

async fn pick_country(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<PickBody>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let cid = b.cid.ok_or_else(|| err(StatusCode::BAD_REQUEST, "cid_required"))?;
    let ci = cid as usize;
    if ci >= state.world.meta.countries.len() || state.world.country_provinces(ci).is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "invalid_country"));
    }
    let mut g = state.game.lock().unwrap();
    if let Some(existing) = country_of_user(&g.state, &user) {
        if existing == cid {
            return Ok(Json(json!({"ok": true, "cid": cid})));
        }
        return Err(err(StatusCode::CONFLICT, "already_picked"));
    }
    if let Some(owner) = g.state.countries[ci].user_id.clone() {
        if owner != user.id {
            return Err(err(StatusCode::CONFLICT, "country_taken"));
        }
    }
    if !g.state.countries[ci].alive {
        return Err(err(StatusCode::CONFLICT, "country_dead"));
    }
    let already_ai = g.state.countries[ci].is_ai;
    let c_fa = state.world.meta.countries[ci].fa.clone();
    let c_en = state.world.meta.countries[ci].name.clone();
    {
        let c = &mut g.state.countries[ci];
        c.user_id = Some(user.id.clone());
        c.username = Some(user.username.clone());
        c.is_ai = false;
        c.ai_personality = "player".to_string();
    }
    if already_ai {
        let u = user.username.clone();
        g.state.push_event(
            "country_picked",
            &format!("{u} کشور {c_fa} را برداشت."),
            &format!("{u} took {c_en}."),
            None,
            Some(cid),
            2,
        );
    }
    // Record the pick in the replayable order log (no turn state; just audit history).
    let log_seq = g.state.order_log.len() as u64 + 1;
    let log_tick = g.state.tick;
    g.state.order_log.push(OrderRecord {
        seq: log_seq, tick: log_tick, actor: cid,
        order: json!({"type":"_pick","user_id": user.id, "username": user.username}),
        ok: true, reason: None,
    });
    g.last_persist = Instant::now();
    let snap = g.state.clone();
    drop(g);
    let db = state.db.lock().unwrap();
    persist_world(&db, &snap);
    Ok(Json(json!({"ok": true, "cid": cid})))
}

async fn world_ranking(State(state): State<Arc<AppState>>) -> Json<Value> {
    let g = state.game.lock().unwrap();
    Json(json!({"tick": g.state.tick, "ranking": g.state.ranking()}))
}

async fn world_share(State(state): State<Arc<AppState>>) -> Json<Value> {
    let g = state.game.lock().unwrap();
    let ranking: Vec<_> = g.state.ranking().into_iter().take(8).collect();
    let wars: Vec<_> = g.state.wars.iter().map(|&(a, b)| [a, b]).collect();
    Json(json!({
        "title": "Ironfront",
        "tick": g.state.tick,
        "countries": g.state.countries.iter().filter(|c| c.alive).count(),
        "provinces": g.state.provinces.len(),
        "wars": wars.len(),
        "oil_price": (g.state.oil_price * 100.0).round() / 100.0,
        "top": ranking,
    }))
}

async fn world_audit(State(state): State<Arc<AppState>>) -> Json<Value> {
    let (anomalies, anomaly_count, pending_count) = {
        let g = state.game.lock().unwrap();
        let start = g.state.anomalies.len().saturating_sub(50);
        (g.state.anomalies[start..].to_vec(), g.state.anomalies.len(), g.state.pending_orders.len())
    };
    let mut multi: Vec<(String, usize)> = state.ip_users.lock().unwrap().iter()
        .filter(|(_, users)| users.len() > 1)
        .map(|(ip, users)| (ip.clone(), users.len())).collect();
    multi.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let multi_json: Vec<Value> = multi.iter().take(20).map(|(ip, n)| json!({"ip": ip, "accounts": n})).collect();
    Json(json!({
        "world": "shared",
        "anomaly_count": anomaly_count,
        "anomalies": anomalies,
        "pending_orders": pending_count,
        "multi_account_ips": multi_json,
        "multi_account_ip_count": multi.len(),
    }))
}

async fn world_profile(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let g = state.game.lock().unwrap();
    let cid = country_of_user(&g.state, &user).ok_or_else(|| err(StatusCode::BAD_REQUEST, "pick_country_first"))?;
    let c = &g.state.countries[cid as usize];
    let ranking = g.state.ranking();
    let rank = ranking.iter().position(|r| r.cid == cid).map(|i| i + 1).unwrap_or(0);
    let cp = g.state.country_public(cid as usize);
    let coalition = g.state.coalitions.iter().rev().find(|co| co.active && (co.hegemon == cid || co.members.contains(&cid))).cloned();
    Ok(Json(json!({
        "username": user.username,
        "country": cid,
        "score": (c.score * 100.0).round() / 100.0,
        "rank": rank,
        "provinces_owned": cp.provinces,
        "provinces_controlled": cp.controlled,
        "medals": c.medals,
        "capitals_taken": c.capitals_taken,
        "battles_won": c.battles_won,
        "tech": [c.tech_industry, c.tech_arms, c.tech_logistics],
        "war_weariness": (c.war_weariness * 10.0).round() / 10.0,
        "refugees": (c.refugees * 10.0).round() / 10.0,
        "season_history": g.state.season_history,
        "coalition": coalition,
        "nukes": c.nukes,
        "grudges": c.grudges,
        "intel_reports": g.state.intel_reports.iter().filter(|r| r.owner == cid).rev().take(20).cloned().collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct ReplayQuery { verify: Option<u8> }

async fn world_replay(State(state): State<Arc<AppState>>, Query(q): Query<ReplayQuery>) -> Json<Value> {
    let g = state.game.lock().unwrap();
    let st = &g.state;
    let mut out = json!({
        "tick": st.tick,
        "orders_count": st.order_log.len(),
        "orders": st.order_log.iter().rev().take(100).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>(),
        "events": st.events.iter().rev().take(80).cloned().collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>(),
        "spectator": true,
    });
    if q.verify == Some(1) {
        match st.replay_from_log(&state.world) {
            Ok(replayed) => {
                let rh = replayed.state_hash();
                let ch = st.state_hash();
                out["reproduced_hash"] = json!(rh);
                out["current_hash"] = json!(ch);
                out["matches_current"] = json!(rh == ch);
                if rh != ch {
                    let a = st.state_canonical_json();
                    let b = replayed.state_canonical_json();
                    let mut diff_keys: Vec<String> = Vec::new();
                    if let (Some(am), Some(bm)) = (a.as_object(), b.as_object()) {
                        for (k, av) in am {
                            if bm.get(k) != Some(av) { diff_keys.push(k.clone()); }
                        }
                    }
                    out["diff_keys"] = json!(diff_keys);
                    if let (Some(am), Some(bm)) = (a.as_object(), b.as_object()) {
                        let mut details = json!([]);
                        if let (Some(ac), Some(bc)) = (am.get("countries").and_then(|v| v.as_array()), bm.get("countries").and_then(|v| v.as_array())) {
                            let mut rows = Vec::new();
                            for i in 0..ac.len().min(bc.len()) {
                                if ac[i] != bc[i] {
                                    if let (Some(ao), Some(bo)) = (ac[i].as_object(), bc[i].as_object()) {
                                        let mut f = Vec::new();
                                        for (k, av) in ao { if bo.get(k) != Some(av) { f.push(k.clone()); } }
                                        rows.push(json!({"cid": i, "fields": f, "orig": ac[i], "replay": bc[i]}));
                                    }
                                    if rows.len() >= 3 { break; }
                                }
                            }
                            details = json!(rows);
                        }
                        out["diff_country_details"] = details;
                    }
                }
            }
            Err(e) => { out["replay_error"] = json!(e); }
        }
    }
    Json(out)
}

async fn admin_overview(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    admin_guard(&state, &headers)?;
    let g = state.game.lock().unwrap();
    let sessions = state.sessions.lock().unwrap();
    let modr = state.moderation.lock().unwrap();
    let (anomalies, anomaly_count) = {
        let start = g.state.anomalies.len().saturating_sub(30);
        (g.state.anomalies[start..].to_vec(), g.state.anomalies.len())
    };
    let log: Vec<_> = g.state.order_log.iter().rev().take(50).cloned().collect::<Vec<_>>().into_iter().rev().collect();
    let mut multi: Vec<(String, usize)> = state.ip_users.lock().unwrap().iter()
        .filter(|(_, users)| users.len() > 1).map(|(ip, u)| (ip.clone(), u.len())).collect();
    multi.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    Ok(Json(json!({
        "tick": g.state.tick,
        "finished": g.state.finished,
        "players_online": sessions.len(),
        "countries_alive": g.state.countries.iter().filter(|c| c.alive).count(),
        "wars": g.state.wars.len(),
        "anomaly_count": anomaly_count,
        "anomalies": anomalies,
        "order_log": log,
        "multi_account_ips": multi.iter().take(20).map(|(ip, n)| json!({"ip": ip, "accounts": n})).collect::<Vec<_>>(),
        "muted": modr.muted.iter().cloned().collect::<Vec<_>>(),
        "banned": modr.banned.iter().cloned().collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct ModerateBody {
    action: String,
    username: Option<String>,
    text: Option<String>,
}

async fn admin_moderate(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<ModerateBody>) -> ApiResult {
    admin_guard(&state, &headers)?;
    let name = b.username.unwrap_or_default().trim().to_string();
    match b.action.as_str() {
        "mute" => { if name.is_empty() { return Err(err(StatusCode::BAD_REQUEST, "username_required")); } state.moderation.lock().unwrap().muted.insert(name.clone()); }
        "unmute" => { state.moderation.lock().unwrap().muted.remove(&name); }
        "ban" => { if name.is_empty() { return Err(err(StatusCode::BAD_REQUEST, "username_required")); } state.moderation.lock().unwrap().banned.insert(name.clone()); state.moderation.lock().unwrap().muted.remove(&name); }
        "unban" => { state.moderation.lock().unwrap().banned.remove(&name); }
        "clear_anomalies" => { let mut g = state.game.lock().unwrap(); g.state.anomalies.clear(); }
        "release_country" => {
            if name.is_empty() { return Err(err(StatusCode::BAD_REQUEST, "username_required")); }
            let (cids, snap) = {
                let mut g = state.game.lock().unwrap();
                let cids: Vec<usize> = g.state.countries.iter().enumerate()
                    .filter(|(_, c)| c.username.as_deref() == Some(name.as_str()) || c.user_id.as_deref() == Some(name.as_str()))
                    .map(|(i, _)| i).collect();
                for &ci in &cids {
                    let c = &mut g.state.countries[ci];
                    c.user_id = None;
                    c.username = None;
                    c.is_ai = true;
                    c.ai_personality = "defensive".to_string();
                }
                if !cids.is_empty() {
                    g.state.push_event(
                        "admin_release",
                        &format!("{name} آزاد شد."),
                        &format!("{name} released."),
                        None,
                        cids.first().copied().map(|i| i as Cid),
                        1,
                    );
                    g.last_persist = Instant::now();
                }
                (cids, g.state.clone())
            };
            if cids.is_empty() { return Err(err(StatusCode::NOT_FOUND, "no_country")); }
            {
                let db = state.db.lock().unwrap();
                persist_world(&db, &snap);
            }
            return Ok(Json(json!({"ok": true, "action": "release_country", "countries": cids})));
        }
        "end_season" => { let mut g = state.game.lock().unwrap(); g.state.end_game(); g.last_persist = Instant::now(); }
        "broadcast" => {
            let text = b.text.unwrap_or_default().trim().to_string();
            if text.is_empty() { return Err(err(StatusCode::BAD_REQUEST, "text_required")); }
            let mut g = state.game.lock().unwrap();
            g.state.push_event("admin_broadcast", &text, &text, None, None, 2);
        }
        "backup" => {
            let dir = std::env::var("IRONFRONT_BACKUP_DIR").unwrap_or_else(|_| "/tmp/ironfront-backups".to_string());
            let _ = std::fs::create_dir_all(&dir);
            let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let path = format!("{dir}/ironfront-{ts}.db");
            {
                let db = state.db.lock().unwrap();
                let _ = db.execute("PRAGMA wal_checkpoint(FULL)", []);
                db.execute("VACUUM INTO ?1", params![path]).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "backup_failed"))?;
            }
            let bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let sha = std::fs::read(&path).map(|b| {
                use sha2::{Digest, Sha256};
                let mut h = Sha256::new(); h.update(&b); hex::encode(h.finalize())
            }).unwrap_or_default();
            return Ok(Json(json!({"ok": true, "action": "backup", "path": path, "bytes": bytes, "sha256": sha})));
        }
        _ => return Err(err(StatusCode::BAD_REQUEST, "invalid_action")),
    }
    Ok(Json(json!({"ok": true, "action": b.action})))
}

async fn api_not_found() -> ApiError {
    err(StatusCode::NOT_FOUND, "not_found")
}

// ---------- WebSocket ----------
#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    Query(q): Query<WsQuery>,
    headers: HeaderMap,
) -> Response {
    let user = get_user(&state, &headers, q.token.as_deref());
    ws.on_upgrade(move |socket| ws_loop(socket, state, user))
}

async fn ws_send(socket: &mut WebSocket, v: &Value) -> bool {
    socket.send(Message::Text(v.to_string())).await.is_ok()
}

async fn ws_loop(mut socket: WebSocket, state: Arc<AppState>, user: Option<User>) {
    let mut last_view: Option<PlayerView> = None;
    let mut last_sent_seq: u64 = u64::MAX;
    let mut last_tick: u64 = u64::MAX;
    let mut tick_iv = tokio::time::interval(Duration::from_millis(55));

    loop {
        tokio::select! {
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Text(txt))) => {
                        let Ok(v) = serde_json::from_str::<Value>(&txt) else { continue };
                        match v["type"].as_str().unwrap_or("") {
                            "ping" => { ws_send(&mut socket, &json!({"type":"pong"})).await; }
                            "order" => {
                                let order_val = v.get("order").cloned().unwrap_or(Value::Null);
                                let order_type = order_val.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string();
                                let order: Result<Order, _> = serde_json::from_value(order_val);
                                let moderation_err = user.as_ref().and_then(|u| {
                                    let m = state.moderation.lock().unwrap();
                                    if m.banned.contains(&u.username) { Some("banned") }
                                    else if m.muted.contains(&u.username) && order_type == "chat" { Some("muted") }
                                    else { None }
                                });
                                let resp = match (&user, moderation_err, order) {
                                    (None, _, _) => json!({"type":"ack","ok":false,"error":"login_first"}),
                                    (Some(_), Some(e), _) => json!({"type":"ack","ok":false,"error":e}),
                                    (Some(u), None, Ok(o)) => {
                                        let outcome = {
                                            let mut g = state.game.lock().unwrap();
                                            match country_of_user(&g.state, u) {
                                                None => None,
                                                Some(cid) => {
                                                    let res = g.state.apply_order(&state.world, cid, o);
                                                    g.last_persist = Instant::now();
                                                    Some(res)
                                                }
                                            }
                                        };
                                        match outcome {
                                            None => json!({"type":"ack","ok":false,"error":"pick_country_first"}),
                                            Some(Ok(v)) => json!({"type":"ack","ok":true,"result":v}),
                                            Some(Err(e)) => json!({"type":"ack","ok":false,"error":e}),
                                        }
                                    }
                                    (Some(_), None, Err(_e)) => json!({"type":"ack","ok":false,"error":"bad_order"}),
                                };
                                ws_send(&mut socket, &resp).await;
                                let _ = &v;
                            }
                            _ => {}
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
            _ = tick_iv.tick() => {
                let view = {
                    let g = state.game.lock().unwrap();
                    let viewer = user.as_ref().and_then(|u| country_of_user(&g.state, u));
                    g.state.snapshot(&state.world, viewer, viewer.is_none())
                };
                let viewer_changed = match &last_view {
                    None => true,
                    Some(old) => old.your_country != view.your_country || old.spectator != view.spectator,
                };
                if viewer_changed {
                    if !ws_send(&mut socket, &json!({"type":"hello","view":view})).await { break; }
                    last_sent_seq = view.seq; last_tick = view.tick;
                    last_view = Some(view);
                } else if view.seq != last_sent_seq || view.tick != last_tick {
                    let old = last_view.as_ref().unwrap();
                    let ops = diff_views(old, &view);
                    let delta = StateDelta { seq: view.seq, tick: view.tick, ops };
                    if !ws_send(&mut socket, &json!({"type":"delta","delta":delta})).await { break; }
                    last_sent_seq = view.seq; last_tick = view.tick;
                    last_view = Some(view);
                }
            }
        }
    }
}

// ---------- Shared world tick loop ----------
async fn tick_loop(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_millis(100));
    loop {
        interval.tick().await;
        let snap = {
            let mut g = state.game.lock().unwrap();
            if g.last_tick.elapsed() < Duration::from_millis(g.tick_ms) {
                continue;
            }
            g.last_tick = Instant::now();
            g.state.tick(&state.world);
            if g.last_persist.elapsed() > Duration::from_secs(12) {
                g.last_persist = Instant::now();
                Some(g.state.clone())
            } else {
                None
            }
        };
        if let Some(snap) = snap {
            let db = state.db.lock().unwrap();
            persist_world(&db, &snap);
        }
    }
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    let (tick, playing) = {
        let g = state.game.lock().unwrap();
        (g.state.tick, g.state.countries.iter().filter(|c| !c.is_ai && c.alive && c.user_id.is_some()).count())
    };
    let db_ok = {
        let db = state.db.lock().unwrap();
        db.query_row("SELECT 1", [], |r| r.get::<_, i64>(0)).is_ok()
    };
    Json(json!({
        "status": if db_ok { "ok" } else { "degraded" },
        "db": if db_ok { "ok" } else { "error" },
        "uptime_sec": state.started.elapsed().as_secs(),
        "world": "shared",
        "tick": tick,
        "players": playing,
        "countries": state.world.meta.countries.len(),
        "provinces": state.world.meta.provinces.len(),
    }))
}

fn resolve_client_dist() -> PathBuf {
    if let Ok(v) = std::env::var("IRONFRONT_CLIENT_DIST") {
        return PathBuf::from(v);
    }
    for c in ["client/dist", "../client/dist", "/root/Ironfront/client/dist"] {
        let p = PathBuf::from(c);
        if p.exists() {
            return p;
        }
    }
    PathBuf::from("client/dist")
}

fn resolve_client_static() -> PathBuf {
    if let Ok(v) = std::env::var("IRONFRONT_CLIENT_STATIC") {
        return PathBuf::from(v);
    }
    for c in ["client/static", "../client/static", "/root/Ironfront/client/static"] {
        let p = PathBuf::from(c);
        if p.exists() {
            return p;
        }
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

#[tokio::main]
async fn main() {
    let world_dir = resolve_world_dir();
    let world = Arc::new(World::load_from(&world_dir).expect("load world data"));
    let db_path = std::env::var("IRONFRONT_DB").unwrap_or_else(|_| "server/ironfront.db".to_string());
    if let Some(parent) = PathBuf::from(&db_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let conn = init_db(&db_path);
    let speed = std::env::var("IRONFRONT_SPEED").ok().and_then(|s| s.parse::<f32>().ok()).unwrap_or(1.0).clamp(0.25, 8.0);
    let default_tick_ms = (2400.0 / speed as f64) as u64;
    let tick_ms = std::env::var("IRONFRONT_TICK_MS").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(default_tick_ms).max(60);
    let state_opt = load_world(&conn, &world);
    let fresh = state_opt.is_none();
    let game_state = state_opt.unwrap_or_else(|| {
        let mut st = initialize_game(&world, "world", speed, 20261230, &[]);
        st.kind = "world".to_string();
        st
    });
    if fresh {
        persist_world(&conn, &game_state);
    }
    let loaded_sessions = load_sessions(&conn);
    let state = Arc::new(AppState {
        world: world.clone(),
        db: Mutex::new(conn),
        sessions: Mutex::new(loaded_sessions),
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
        moderation: Mutex::new(Moderation::default()),
        auth_limiter: Mutex::new(AuthLimiter::default()),
    });
    let tick_state = state.clone();
    tokio::spawn(async move { tick_loop(tick_state).await; });

    let dist = resolve_client_dist();
    let static_dir = resolve_client_static();
    let index = dist.join("index.html");
    let static_service = ServeDir::new(&dist).fallback(ServeFile::new(&index));
    let world_service = ServeDir::new(&world_dir);
    let font_service = ServeDir::new(static_dir.join("fonts"));
    let icon_service = ServeDir::new(static_dir.join("icons"));
    let manifest_file = ServeFile::new(static_dir.join("manifest.webmanifest"));
    let sw_file = ServeFile::new(static_dir.join("sw.js"));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/world/stats", get(world_stats))
        .route("/api/world/snapshot", get(world_snapshot))
        .route("/api/world/ranking", get(world_ranking))
        .route("/api/world/share", get(world_share))
        .route("/api/world/audit", get(world_audit))
        .route("/api/world/profile", get(world_profile))
        .route("/api/world/replay", get(world_replay))
        .route("/api/admin/overview", get(admin_overview))
        .route("/api/admin/moderate", post(admin_moderate))
        .route("/api/world/pick", post(pick_country))
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/guest", post(guest))
        .route("/api/me", get(me))
        .route("/api/*rest", any(api_not_found))
        .route("/ws", get(ws_handler))
        .nest_service("/world", world_service)
        .nest_service("/fonts", font_service)
        .nest_service("/icons", icon_service)
        .route_service("/manifest.webmanifest", manifest_file)
        .route_service("/sw.js", sw_file)
        .fallback_service(static_service)
        .layer(CompressionLayer::new())
        .layer(middleware::from_fn(security_headers))
        .with_state(state);

    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0".to_string());
    let listener = tokio::net::TcpListener::bind(format!("{bind}:{port}")).await.expect("bind");
    println!(
        "Ironfront server listening on http://{bind}:{port} ({} countries, {} provinces, one shared world)",
        world.meta.countries.len(),
        world.meta.provinces.len()
    );
    axum::serve(listener, app).await.expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sessions_survive_db_reload() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let path = format!("/tmp/ironfront-session-test-{}-{stamp}.db", std::process::id());
        {
            let conn = init_db(&path);
            let user = User { id: "u_test".into(), username: "test_user".into(), guest: false };
            save_session(&conn, "tok_123", &user);
            let guest = User { id: "g_test".into(), username: "مهمان تست".into(), guest: true };
            save_session(&conn, "tok_guest", &guest);
        }
        let conn = init_db(&path);
        let loaded = load_sessions(&conn);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded["tok_123"].id, "u_test");
        assert!(!loaded["tok_123"].guest);
        assert_eq!(loaded["tok_guest"].username, "مهمان تست");
        assert!(loaded["tok_guest"].guest);
        drop(conn);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(format!("{path}-wal"));
        let _ = std::fs::remove_file(format!("{path}-shm"));
    }
}
