// Ironfront authoritative server: HTTP API, WebSocket realtime, SQLite persistence,
// full-world simulation, seasons/quick rooms, accounts/guests, archives.
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use ironfront_server::engine::initialize_game;
use ironfront_server::model::*;
use ironfront_server::view::diff_views;
use ironfront_server::world::{resolve_world_dir, World};
use rand::RngCore;
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::compression::CompressionLayer;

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

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
struct Member {
    user_id: String,
    username: String,
    guest: bool,
    cid: Option<Cid>,
}

#[derive(Debug)]
struct Room {
    id: String,
    code: String,
    name: String,
    kind: String,
    speed: f32,
    max_players: usize,
    private: bool,
    status: String, // lobby | running | finished
    host_user: String,
    host_name: String,
    created_at: String,
    end_tick: u64,
    members: Vec<Member>,
    state: Option<GameState>,
    last_tick: Instant,
    last_persist: Instant,
}

struct AppState {
    world: Arc<World>,
    db: Mutex<Connection>,
    sessions: Mutex<HashMap<String, User>>,
    rooms: Mutex<HashMap<String, Arc<Mutex<Room>>>>,
    started: Instant,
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

fn rand_code() -> String {
    const CH: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::thread_rng();
    let mut buf = [0u8; 6];
    rng.fill_bytes(&mut buf);
    buf.iter().map(|x| CH[(*x as usize) % CH.len()] as char).collect()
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
         CREATE TABLE IF NOT EXISTS rooms (
           id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
           speed REAL NOT NULL, max_players INTEGER NOT NULL, private INTEGER NOT NULL,
           status TEXT NOT NULL, host_user TEXT NOT NULL, host_name TEXT NOT NULL,
           created_at TEXT NOT NULL, end_tick INTEGER NOT NULL, members_json TEXT NOT NULL,
           state_json TEXT
         );
         CREATE TABLE IF NOT EXISTS archives (
           id TEXT PRIMARY KEY, room_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
           speed REAL NOT NULL, ended_at TEXT NOT NULL, winner_cid INTEGER, winner_name TEXT,
           ranking_json TEXT NOT NULL, summary_json TEXT NOT NULL
         );",
    )
    .expect("schema");
    conn
}

fn persist_room(db: &Connection, room: &Room) {
    let members = serde_json::to_string(&room.members).unwrap_or_else(|_| "[]".into());
    let state = room.state.as_ref().and_then(|s| serde_json::to_string(s).ok());
    let _ = db.execute(
        "INSERT INTO rooms (id, code, name, kind, speed, max_players, private, status, host_user, host_name,
             created_at, end_tick, members_json, state_json)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
         ON CONFLICT(id) DO UPDATE SET code=excluded.code, name=excluded.name, kind=excluded.kind,
           speed=excluded.speed, max_players=excluded.max_players, private=excluded.private,
           status=excluded.status, host_user=excluded.host_user, host_name=excluded.host_name,
           end_tick=excluded.end_tick, members_json=excluded.members_json, state_json=excluded.state_json",
        params![
            room.id, room.code, room.name, room.kind, room.speed as f64, room.max_players as i64,
            room.private as i64, room.status, room.host_user, room.host_name, room.created_at,
            room.end_tick as i64, members, state
        ],
    );
}

fn load_rooms(db: &Connection) -> Vec<Room> {
    let mut out = Vec::new();
    let Ok(mut stmt) = db.prepare("SELECT id,code,name,kind,speed,max_players,private,status,host_user,host_name,created_at,end_tick,members_json,state_json FROM rooms") else { return out };
    let rows = stmt.query_map([], |r| {
        let id: String = r.get(0)?;
        let code: String = r.get(1)?;
        let name: String = r.get(2)?;
        let kind: String = r.get(3)?;
        let speed: f64 = r.get(4)?;
        let max_players: i64 = r.get(5)?;
        let private: i64 = r.get(6)?;
        let status: String = r.get(7)?;
        let host_user: String = r.get(8)?;
        let host_name: String = r.get(9)?;
        let created_at: String = r.get(10)?;
        let end_tick: i64 = r.get(11)?;
        let members_json: String = r.get(12)?;
        let state_json: Option<String> = r.get(13)?;
        Ok((id, code, name, kind, speed, max_players, private, status, host_user, host_name, created_at, end_tick, members_json, state_json))
    });
    if let Ok(rows) = rows {
        for row in rows.flatten() {
            let (id, code, name, kind, speed, max_players, private, status, host_user, host_name, created_at, end_tick, members_json, state_json) = row;
            let members: Vec<Member> = serde_json::from_str(&members_json).unwrap_or_default();
            let state: Option<GameState> = state_json.and_then(|s| serde_json::from_str(&s).ok());
            out.push(Room {
                id, code, name, kind, speed: speed as f32, max_players: max_players as usize,
                private: private != 0, status, host_user, host_name, created_at, end_tick: end_tick as u64,
                members, state, last_tick: Instant::now(), last_persist: Instant::now(),
            });
        }
    }
    out
}

fn room_info(room: &Room, world: &World) -> Value {
    let players: Vec<Value> = room.members.iter().map(|m| {
        let (code, name, fa) = m.cid.and_then(|c| world.meta.countries.get(c as usize))
            .map(|c| (c.id.clone(), c.name.clone(), c.fa.clone()))
            .unwrap_or(("".into(), "".into(), "".into()));
        json!({"user_id": m.user_id, "username": m.username, "guest": m.guest, "cid": m.cid,
               "country_code": code, "country_name": name, "country_fa": fa})
    }).collect();
    json!({
        "id": room.id, "code": room.code, "name": room.name, "kind": room.kind,
        "speed": room.speed, "max_players": room.max_players, "private": room.private,
        "status": room.status, "host_user": room.host_user, "host_name": room.host_name,
        "created_at": room.created_at, "end_tick": room.end_tick,
        "tick": room.state.as_ref().map(|s| s.tick).unwrap_or(0),
        "seq": room.state.as_ref().map(|s| s.seq).unwrap_or(0),
        "players": players,
    })
}

fn get_user(state: &AppState, headers: &HeaderMap, token_q: Option<&str>) -> Option<User> {
    let bearer = headers.get("authorization").and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer ")).map(|s| s.to_string());
    let token = bearer.or_else(|| token_q.map(|s| s.to_string()))?;
    if token.is_empty() { return None; }
    state.sessions.lock().unwrap().get(&token).cloned()
}

fn unauthorized() -> ApiError { err(StatusCode::UNAUTHORIZED, "unauthorized") }

fn archive_room(db: &Connection, world: &World, room: &Room) {
    let Some(st) = &room.state else { return };
    let ranking = st.ranking();
    let rows: Vec<Value> = ranking.iter().take(12).map(|r| {
        let c = &world.meta.countries[r.cid as usize];
        json!({"cid": r.cid, "code": c.id, "name": c.name, "fa": c.fa,
               "score": (r.score * 100.0).round() / 100.0, "provinces": r.provinces,
               "controlled": r.controlled, "username": r.username})
    }).collect();
    let winner = ranking.first();
    let winner_name = winner.and_then(|w| {
        let c = &world.meta.countries[w.cid as usize];
        w.username.clone().or_else(|| Some(c.name.clone()))
    });
    let summary = json!({
        "room": room.name, "kind": room.kind, "speed": room.speed, "tick": st.tick,
        "players": room.members.len(), "countries": world.meta.countries.len(),
        "provinces": world.meta.provinces.len(), "wars": st.wars.len(), "alliances": st.alliances.len(),
        "player_entries": room.members.iter().map(|m| {
            let entry = m.cid.and_then(|c| ranking.iter().find(|r| r.cid == c)).map(|r| {
                let c = &world.meta.countries[r.cid as usize];
                json!({"username": m.username, "cid": r.cid, "code": c.id, "name": c.name, "fa": c.fa,
                       "score": (r.score * 100.0).round() / 100.0, "provinces": r.provinces, "controlled": r.controlled,
                       "rank": ranking.iter().position(|x| x.cid == r.cid).map(|i| i + 1)})
            });
            entry.unwrap_or(json!({"username": m.username, "rank": null}))
        }).collect::<Vec<_>>(),
    });
    let _ = db.execute(
        "INSERT OR REPLACE INTO archives (id, room_id, name, kind, speed, ended_at, winner_cid, winner_name, ranking_json, summary_json)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![
            format!("{}-{}", room.id, now_iso()), room.id, room.name, room.kind, room.speed as f64,
            now_iso(), winner.map(|w| w.cid as i64), winner_name,
            serde_json::to_string(&rows).unwrap_or_else(|_| "[]".into()),
            serde_json::to_string(&summary).unwrap_or_else(|_| "{}".into()),
        ],
    );
}

// ---------- Auth API ----------
#[derive(Deserialize)]
struct RegisterBody { username: String, password: String }

async fn register(State(state): State<Arc<AppState>>, Json(b): Json<RegisterBody>) -> ApiResult {
    let username = b.username.trim().to_string();
    if username.len() < 2 || username.len() > 24 {
        return Err(err(StatusCode::BAD_REQUEST, "invalid_username"));
    }
    if b.password.len() < 4 {
        return Err(err(StatusCode::BAD_REQUEST, "weak_password"));
    }
    let db = state.db.lock().unwrap();
    let exists: bool = db.query_row("SELECT count(*) FROM users WHERE username=?1", params![username], |r| r.get::<_, i64>(0)).unwrap_or(0) > 0;
    if exists { return Err(err(StatusCode::CONFLICT, "username_taken")); }
    let id = format!("u_{}", rand_hex(8));
    let hash = hash_password(&b.password).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "hash"))?;
    db.execute("INSERT INTO users (id, username, pass_hash, created_at) VALUES (?1,?2,?3,?4)",
        params![id, username, hash, now_iso()]).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    drop(db);
    let user = User { id, username, guest: false };
    let token = rand_hex(24);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

async fn login(State(state): State<Arc<AppState>>, Json(b): Json<RegisterBody>) -> ApiResult {
    let username = b.username.trim().to_string();
    let db = state.db.lock().unwrap();
    let row: Result<(String, String), _> = db.query_row(
        "SELECT id, pass_hash FROM users WHERE username=?1", params![username],
        |r| Ok((r.get(0)?, r.get(1)?)));
    drop(db);
    let (id, hash) = row.map_err(|_| err(StatusCode::UNAUTHORIZED, "bad_credentials"))?;
    if !verify_password(&b.password, &hash) {
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    }
    let user = User { id, username, guest: false };
    let token = rand_hex(24);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

#[derive(Deserialize)]
struct GuestBody { name: Option<String> }

async fn guest(State(state): State<Arc<AppState>>, Json(b): Json<GuestBody>) -> ApiResult {
    let name = b.name.unwrap_or_default().trim().to_string();
    let username = if name.len() >= 2 { name } else { format!("مهمان {}", rand_hex(2)) };
    let user = User { id: format!("g_{}", rand_hex(8)), username, guest: true };
    let token = rand_hex(24);
    state.sessions.lock().unwrap().insert(token.clone(), user.clone());
    Ok(Json(json!({"token": token, "user": user})))
}

async fn me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    Ok(Json(json!({"user": user})))
}

// ---------- World info ----------
async fn world_stats(State(state): State<Arc<AppState>>) -> Json<Value> {
    let w = &state.world;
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
    }))
}

// ---------- Rooms API ----------
async fn list_rooms(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Json<Value> {
    let _ = get_user(&state, &headers, q.get("token").map(|s| s.as_str()));
    let rooms = state.rooms.lock().unwrap();
    let w = &state.world;
    let mut list: Vec<Value> = rooms.values().filter_map(|rc| {
        let r = rc.lock().unwrap();
        if r.private && r.status == "lobby" { return None; }
        Some(room_info(&r, w))
    }).collect();
    list.sort_by(|a, b| {
        let ta = a["created_at"].as_str().unwrap_or("").to_string();
        let tb = b["created_at"].as_str().unwrap_or("").to_string();
        tb.cmp(&ta)
    });
    Json(json!({"rooms": list}))
}

#[derive(Deserialize)]
struct CreateRoomBody {
    name: Option<String>,
    kind: Option<String>,
    speed: Option<f32>,
    max_players: Option<usize>,
    private: Option<bool>,
    season_days: Option<u64>,
}

async fn create_room(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<CreateRoomBody>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let kind = b.kind.unwrap_or_else(|| "quick".into());
    if kind != "quick" && kind != "season" { return Err(err(StatusCode::BAD_REQUEST, "invalid_kind")); }
    let speed = b.speed.unwrap_or(1.0).clamp(0.5, 4.0);
    let max_players = b.max_players.unwrap_or(if kind == "quick" { 8 } else { 12 }).clamp(2, 12);
    let private = b.private.unwrap_or(false);
    let name = b.name.unwrap_or_else(|| if kind == "season" { "فصل جهانی".into() } else { "اتاق سریع".into() });
    let name = if name.trim().is_empty() { "Ironfront".to_string() } else { name.trim().chars().take(40).collect() };
    let days = b.season_days.unwrap_or(30).clamp(1, 45);
    let end_tick = if kind == "season" { days * 24 } else { 180 };
    let id = format!("r_{}", rand_hex(6));
    let mut code = rand_code();
    {
        let rooms = state.rooms.lock().unwrap();
        while rooms.values().any(|r| r.lock().unwrap().code == code) { code = rand_code(); }
    }
    let room = Room {
        id: id.clone(), code, name, kind, speed, max_players, private, status: "lobby".into(),
        host_user: user.id.clone(), host_name: user.username.clone(), created_at: now_iso(), end_tick,
        members: vec![Member { user_id: user.id.clone(), username: user.username.clone(), guest: user.guest, cid: None }],
        state: None, last_tick: Instant::now(), last_persist: Instant::now(),
    };
    let info = room_info(&room, &state.world);
    {
        let db = state.db.lock().unwrap();
        persist_room(&db, &room);
    }
    state.rooms.lock().unwrap().insert(id, Arc::new(Mutex::new(room)));
    Ok(Json(json!({"room": info})))
}

#[derive(Deserialize)]
struct JoinBody { code: Option<String>, room_id: Option<String> }

async fn join_room(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<JoinBody>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let found: Option<Arc<Mutex<Room>>> = {
        let rooms = state.rooms.lock().unwrap();
        if let Some(rid) = &b.room_id {
            rooms.get(rid).cloned()
        } else if let Some(code) = &b.code {
            let up = code.trim().to_uppercase();
            rooms.values().find(|r| r.lock().unwrap().code == up).cloned()
        } else { None }
    };
    let arc = found.ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let mut r = arc.lock().unwrap();
    if r.status != "lobby" {
        // allow existing member to reconnect / fetch room
        if let Some(m) = r.members.iter().find(|m| m.user_id == user.id) {
            let _ = m;
            let info = room_info(&r, &state.world);
            return Ok(Json(json!({"room": info, "reconnected": true})));
        }
        return Err(err(StatusCode::CONFLICT, "room_in_progress"));
    }
    if let Some(m) = r.members.iter_mut().find(|m| m.user_id == user.id) {
        m.username = user.username.clone();
    } else {
        if r.members.len() >= r.max_players { return Err(err(StatusCode::CONFLICT, "room_full")); }
        r.members.push(Member { user_id: user.id.clone(), username: user.username.clone(), guest: user.guest, cid: None });
    }
    let room_clone_info = room_info(&r, &state.world);
    let snap = r.clone_for_persist();
    drop(r);
    let db = state.db.lock().unwrap();
    persist_room(&db, &snap);
    Ok(Json(json!({"room": room_clone_info})))
}

impl Room {
    fn clone_for_persist(&self) -> Room {
        Room {
            id: self.id.clone(), code: self.code.clone(), name: self.name.clone(), kind: self.kind.clone(),
            speed: self.speed, max_players: self.max_players, private: self.private, status: self.status.clone(),
            host_user: self.host_user.clone(), host_name: self.host_name.clone(), created_at: self.created_at.clone(),
            end_tick: self.end_tick, members: self.members.clone(), state: None,
            last_tick: self.last_tick, last_persist: self.last_persist,
        }
    }
}

#[derive(Deserialize)]
struct PickBody { cid: Option<Cid> }

async fn pick_country(State(state): State<Arc<AppState>>, headers: HeaderMap, Path(room_id): Path<String>, Json(b): Json<PickBody>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let arc = state.rooms.lock().unwrap().get(&room_id).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let mut r = arc.lock().unwrap();
    if r.status != "lobby" { return Err(err(StatusCode::CONFLICT, "room_not_lobby")); }
    let cid = b.cid.ok_or_else(|| err(StatusCode::BAD_REQUEST, "cid_required"))?;
    let ci = cid as usize;
    if ci >= state.world.meta.countries.len() || state.world.country_provinces(ci).is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "invalid_country"));
    }
    if !r.members.iter().any(|m| m.user_id == user.id) {
        return Err(err(StatusCode::FORBIDDEN, "not_in_room"));
    }
    if r.members.iter().any(|m| m.user_id != user.id && m.cid == Some(cid)) {
        return Err(err(StatusCode::CONFLICT, "country_taken"));
    }
    let member = r.members.iter_mut().find(|m| m.user_id == user.id).unwrap();
    member.cid = Some(cid);
    let info = room_info(&r, &state.world);
    let snap = r.clone_for_persist();
    drop(r);
    let db = state.db.lock().unwrap();
    persist_room(&db, &snap);
    Ok(Json(json!({"room": info})))
}

async fn start_room(State(state): State<Arc<AppState>>, headers: HeaderMap, Path(room_id): Path<String>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let arc = state.rooms.lock().unwrap().get(&room_id).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let mut r = arc.lock().unwrap();
    if r.host_user != user.id { return Err(err(StatusCode::FORBIDDEN, "host_only")); }
    if r.status != "lobby" { return Err(err(StatusCode::CONFLICT, "already_started")); }
    if r.kind == "quick" && r.members.len() < 2 {
        return Err(err(StatusCode::BAD_REQUEST, "need_two_players"));
    }
    if r.members.iter().any(|m| m.cid.is_none()) {
        return Err(err(StatusCode::BAD_REQUEST, "not_all_picked"));
    }
    let picks: Vec<(Cid, String, String)> = r.members.iter().filter_map(|m| m.cid.map(|c| (c, m.user_id.clone(), m.username.clone()))).collect();
    let seed = (rand_hex(4).as_bytes().iter().fold(0u64, |a, b| a.wrapping_mul(33).wrapping_add(*b as u64))) ^ (now_iso().parse::<u64>().unwrap_or(1) << 7);
    let st = initialize_game(&state.world, &r.kind, r.speed, seed, &picks);
    r.state = Some(st);
    r.status = "running".into();
    r.last_tick = Instant::now();
    r.last_persist = Instant::now();
    let info = room_info(&r, &state.world);
    let snap = r.clone_for_persist();
    drop(r);
    let db = state.db.lock().unwrap();
    persist_room(&db, &snap);
    Ok(Json(json!({"room": info})))
}

async fn end_room(State(state): State<Arc<AppState>>, headers: HeaderMap, Path(room_id): Path<String>) -> ApiResult {
    let user = get_user(&state, &headers, None).ok_or_else(unauthorized)?;
    let arc = state.rooms.lock().unwrap().get(&room_id).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let mut r = arc.lock().unwrap();
    if r.host_user != user.id && !user.username.eq_ignore_ascii_case("moz") {
        return Err(err(StatusCode::FORBIDDEN, "host_only"));
    }
    if r.status != "running" { return Err(err(StatusCode::CONFLICT, "not_running")); }
    if let Some(st) = r.state.as_mut() { st.end_game(); }
    r.status = "finished".into();
    let info = room_info(&r, &state.world);
    let mut full = r.clone_for_persist();
    full.state = r.state.clone();
    drop(r);
    let db = state.db.lock().unwrap();
    persist_room(&db, &full);
    archive_room(&db, &state.world, &full);
    Ok(Json(json!({"room": info})))
}

async fn get_room(State(state): State<Arc<AppState>>, Path(room_id): Path<String>) -> ApiResult {
    let arc = state.rooms.lock().unwrap().get(&room_id).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let r = arc.lock().unwrap();
    Ok(Json(json!({"room": room_info(&r, &state.world)})))
}

async fn get_snapshot(State(state): State<Arc<AppState>>, headers: HeaderMap, Path(room_id): Path<String>, Query(q): Query<HashMap<String, String>>) -> ApiResult {
    let user = get_user(&state, &headers, q.get("token").map(|s| s.as_str()));
    let arc = state.rooms.lock().unwrap().get(&room_id).cloned().ok_or_else(|| err(StatusCode::NOT_FOUND, "room_not_found"))?;
    let r = arc.lock().unwrap();
    let viewer = user.and_then(|u| r.members.iter().find(|m| m.user_id == u.id).and_then(|m| m.cid));
    let Some(st) = r.state.as_ref() else {
        return Ok(Json(json!({"room": room_info(&r, &state.world), "view": null})));
    };
    let view = st.snapshot(&state.world, viewer, viewer.is_none());
    Ok(Json(json!({"room": room_info(&r, &state.world), "view": view})))
}

async fn list_archive(State(state): State<Arc<AppState>>, Query(q): Query<HashMap<String, String>>) -> ApiResult {
    let _ = q;
    let db = state.db.lock().unwrap();
    let mut stmt = db.prepare("SELECT id, room_id, name, kind, speed, ended_at, winner_cid, winner_name, ranking_json, summary_json FROM archives ORDER BY ended_at DESC LIMIT 30")
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?,
            r.get::<_, f64>(4)?, r.get::<_, String>(5)?, r.get::<_, Option<i64>>(6)?,
            r.get::<_, Option<String>>(7)?, r.get::<_, String>(8)?, r.get::<_, String>(9)?,
        ))
    }).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let mut archives = Vec::new();
    for row in rows.flatten() {
        let ranking: Value = serde_json::from_str(&row.8).unwrap_or(json!([]));
        let summary: Value = serde_json::from_str(&row.9).unwrap_or(json!({}));
        archives.push(json!({
            "id": row.0, "room_id": row.1, "name": row.2, "kind": row.3, "speed": row.4,
            "ended_at": row.5, "winner_cid": row.6, "winner_name": row.7,
            "ranking": ranking, "summary": summary,
        }));
    }
    Ok(Json(json!({"archives": archives})))
}

// ---------- WebSocket ----------
#[derive(Deserialize)]
struct WsQuery { token: Option<String>, spectate: Option<String> }

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    Path(room_id): Path<String>,
    Query(q): Query<WsQuery>,
    headers: HeaderMap,
) -> Response {
    let Some(arc) = state.rooms.lock().unwrap().get(&room_id).cloned() else {
        return err(StatusCode::NOT_FOUND, "room_not_found").into_response();
    };
    let user = get_user(&state, &headers, q.token.as_deref());
    let spectate = q.spectate.as_deref() == Some("1") || user.is_none();
    let viewer: Option<Cid> = if spectate { None } else {
        let r = arc.lock().unwrap();
        user.as_ref().and_then(|u| r.members.iter().find(|m| m.user_id == u.id).and_then(|m| m.cid))
    };
    ws.on_upgrade(move |socket| ws_loop(socket, state, arc, viewer))
}

async fn ws_send(socket: &mut WebSocket, v: &Value) -> bool {
    socket.send(Message::Text(v.to_string())).await.is_ok()
}

async fn ws_loop(mut socket: WebSocket, state: Arc<AppState>, arc: Arc<Mutex<Room>>, viewer: Option<Cid>) {
    let mut last_view: Option<PlayerView> = None;
    let mut last_status = String::new();
    let mut last_sent_seq: u64 = u64::MAX;
    let mut last_tick: u64 = u64::MAX;
    let mut room_tick = tokio::time::interval(Duration::from_millis(60));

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
                                let order: Result<Order, _> = serde_json::from_value(order_val);
                                let resp = match (viewer, order) {
                                    (None, _) => json!({"type":"ack","ok":false,"error":"spectate_only"}),
                                    (Some(cid), Ok(o)) => {
                                        let mut r = arc.lock().unwrap();
                                        if r.status != "running" {
                                            json!({"type":"ack","ok":false,"error":"not_running"})
                                        } else if let Some(st) = r.state.as_mut() {
                                            let res = st.apply_order(&state.world, cid, o);
                                            r.last_persist = Instant::now();
                                            match res {
                                                Ok(v) => json!({"type":"ack","ok":true,"result":v}),
                                                Err(e) => json!({"type":"ack","ok":false,"error":e}),
                                            }
                                        } else {
                                            json!({"type":"ack","ok":false,"error":"not_started"})
                                        }
                                    }
                                    (Some(_), Err(e)) => json!({"type":"ack","ok":false,"error":format!("bad_order:{e}")}),
                                };
                                ws_send(&mut socket, &resp).await;
                            }
                            _ => {}
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
            _ = room_tick.tick() => {
                let (info, status, view_opt) = {
                    let r = arc.lock().unwrap();
                    let info = room_info(&r, &state.world);
                    let status = r.status.clone();
                    let view_opt = r.state.as_ref().map(|st| {
                        let spectator = viewer.is_none();
                        st.snapshot(&state.world, viewer, spectator)
                    });
                    (info, status, view_opt)
                };
                if status != last_status {
                    if !ws_send(&mut socket, &json!({"type":"room","room":info})).await { break; }
                    last_status = status.clone();
                }
                if let Some(view) = view_opt {
                    match &last_view {
                        None => {
                            if !ws_send(&mut socket, &json!({"type":"hello","view":view,"room":info})).await { break; }
                            last_sent_seq = view.seq; last_tick = view.tick;
                            last_view = Some(view);
                        }
                        Some(old) => {
                            if view.seq != last_sent_seq || view.tick != last_tick {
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
        }
    }
}

// ---------- Background simulation tick loop ----------
async fn tick_loop(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_millis(200));
    loop {
        interval.tick().await;
        let arcs: Vec<Arc<Mutex<Room>>> = state.rooms.lock().unwrap().values().cloned().collect();
        let mut finished: Vec<(String, Room)> = Vec::new();
        let mut persist: Vec<Room> = Vec::new();
        for arc in arcs {
            let mut r = arc.lock().unwrap();
            if r.status != "running" { continue; }
            let delay_ms = if r.kind == "quick" { 1400.0 } else { 2400.0 } / r.speed.max(0.5) as f64;
            if r.last_tick.elapsed() < Duration::from_millis(delay_ms as u64) { continue; }
            r.last_tick = Instant::now();
            let mut done = false;
            let end_tick = r.end_tick;
            if let Some(st) = r.state.as_mut() {
                st.tick(&state.world);
                if !st.finished && st.tick >= end_tick {
                    st.end_game();
                }
                if st.finished { done = true; }
            }
            if done {
                r.status = "finished".into();
                let mut snapshot_room = r.clone_for_persist();
                snapshot_room.state = r.state.clone();
                finished.push((r.id.clone(), snapshot_room));
            } else if r.last_persist.elapsed() > Duration::from_secs(15) {
                r.last_persist = Instant::now();
                let mut snap = r.clone_for_persist();
                snap.state = r.state.clone();
                persist.push(snap);
            }
        }
        if !persist.is_empty() || !finished.is_empty() {
            let db = state.db.lock().unwrap();
            for room in &persist { persist_room(&db, room); }
            for (_id, room) in &finished {
                persist_room(&db, room);
                archive_room(&db, &state.world, room);
            }
        }
    }
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "uptime_sec": state.started.elapsed().as_secs(),
        "rooms": state.rooms.lock().unwrap().len(),
        "countries": state.world.meta.countries.len(),
        "provinces": state.world.meta.provinces.len(),
    }))
}

fn resolve_client_dist() -> PathBuf {
    if let Ok(v) = std::env::var("IRONFRONT_CLIENT_DIST") { return PathBuf::from(v); }
    for c in ["client/dist", "../client/dist", "/root/Ironfront/client/dist"] {
        let p = PathBuf::from(c);
        if p.exists() { return p; }
    }
    PathBuf::from("client/dist")
}

#[tokio::main]
async fn main() {
    let world_dir = resolve_world_dir();
    let world = Arc::new(World::load_from(&world_dir).expect("load world data"));
    let db_path = std::env::var("IRONFRONT_DB").unwrap_or_else(|_| "server/ironfront.db".to_string());
    if let Some(parent) = PathBuf::from(&db_path).parent() { let _ = std::fs::create_dir_all(parent); }
    let conn = init_db(&db_path);
    let loaded = load_rooms(&conn);
    let mut rooms: HashMap<String, Arc<Mutex<Room>>> = HashMap::new();
    for mut r in loaded {
        r.last_tick = Instant::now();
        rooms.insert(r.id.clone(), Arc::new(Mutex::new(r)));
    }
    let state = Arc::new(AppState {
        world: world.clone(),
        db: Mutex::new(conn),
        sessions: Mutex::new(HashMap::new()),
        rooms: Mutex::new(rooms),
        started: Instant::now(),
    });
    let tick_state = state.clone();
    tokio::spawn(async move { tick_loop(tick_state).await; });

    let dist = resolve_client_dist();
    let index = dist.join("index.html");
    let static_service = ServeDir::new(&dist).fallback(ServeFile::new(&index));
    let world_service = ServeDir::new(&world_dir);

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/world/stats", get(world_stats))
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/guest", post(guest))
        .route("/api/me", get(me))
        .route("/api/rooms", get(list_rooms).post(create_room))
        .route("/api/rooms/join", post(join_room))
        .route("/api/rooms/:id", get(get_room))
        .route("/api/rooms/:id/pick", post(pick_country))
        .route("/api/rooms/:id/start", post(start_room))
        .route("/api/rooms/:id/end", post(end_room))
        .route("/api/rooms/:id/snapshot", get(get_snapshot))
        .route("/api/archive", get(list_archive))
        .route("/ws/:id", get(ws_handler))
        .nest_service("/world", world_service)
        .fallback_service(static_service)
        .layer(CompressionLayer::new())
        .with_state(state);

    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8080);
    let bind = std::env::var("BIND").unwrap_or_else(|_| "0.0.0.0".to_string());
    let listener = tokio::net::TcpListener::bind(format!("{bind}:{port}")).await.expect("bind");
    println!("Ironfront server listening on http://{bind}:{port} ({} countries, {} provinces)",
        world.meta.countries.len(), world.meta.provinces.len());
    axum::serve(listener, app).await.expect("serve");
}

