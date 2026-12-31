//! Separate admin panel API: role-based auth, live dashboard, player/country/war/economy/
//! event/season/server management, compensation, anti-cheat and full audit trail.
use crate::app::{client_ip, err, hash_password, memory_mb, now_secs, rand_hex, verify_password, ApiError, ApiResult, AppState, User};
use crate::backup;
use crate::db::{AuditEntry, DbConfig};
use crate::engine::initialize_game;
use crate::model::*;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use mysql::prelude::Queryable;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;

#[derive(Clone, Debug)]
pub struct Actor {
    pub id: String,
    pub username: String,
    pub role: String,
}

impl Actor {
    fn rank(&self) -> u8 { match self.role.as_str() { "owner" => 3, "admin" => 2, "moderator" => 1, _ => 0 } }
    fn at_least(&self, role: &str) -> bool {
        let need = match role { "owner" => 3, "admin" => 2, "moderator" => 1, _ => 4 };
        self.rank() >= need
    }
}

fn actor_of(state: &AppState, headers: &HeaderMap) -> Option<Actor> {
    if state.is_admin_token(headers) {
        let username = std::env::var("IRONFRONT_ADMIN_USER").unwrap_or_else(|_| "admin".to_string());
        return Some(Actor { id: "legacy-token".into(), username, role: "owner".into() });
    }
    let token = AppState::bearer(headers, None)?;
    let admin = state.db.get_admin_session(&token).ok().flatten()?;
    Some(Actor { id: admin.id, username: admin.username, role: admin.role })
}

fn require_actor(state: &AppState, headers: &HeaderMap) -> Result<Actor, ApiError> {
    actor_of(state, headers).ok_or_else(|| err(StatusCode::FORBIDDEN, "admin_forbidden"))
}

fn require_role(actor: &Actor, role: &str) -> Result<(), ApiError> {
    if actor.at_least(role) { Ok(()) } else { Err(err(StatusCode::FORBIDDEN, &format!("requires_{role}"))) }
}

fn audit(state: &AppState, actor: &Actor, headers: &HeaderMap, action: &str, target: &str, reason: &str, before: Option<Value>, after: Option<Value>, result: &Result<Value, String>) {
    let entry = AuditEntry {
        admin_id: actor.id.clone(),
        admin_username: actor.username.clone(),
        role: actor.role.clone(),
        action: action.to_string(),
        target: target.to_string(),
        reason: reason.to_string(),
        before_json: before.map(|v| v.to_string()),
        after_json: after.map(|v| v.to_string()),
        ip: client_ip(headers),
        ok: result.is_ok(),
        error: result.as_ref().err().cloned(),
    };
    state.db.audit(&entry);
}

#[derive(Deserialize)]
pub struct AdminLoginBody { pub username: String, pub password: String }

pub async fn admin_login(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<AdminLoginBody>) -> ApiResult {
    if !state.allow_auth(&headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let username = b.username.trim().to_string();
    let key = format!("admin|{}|{}", client_ip(&headers), username.to_lowercase());
    if state.auth_locked(&key) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "login_locked")); }
    let row = state.db.find_admin(&username).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let Some((id, hash, role, active)) = row else {
        state.note_auth_failure(&key);
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    };
    if !active || !verify_password(&b.password, &hash) {
        state.note_auth_failure(&key);
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    }
    state.clear_auth_failures(&key);
    let token = rand_hex(32);
    state.db.create_admin_session(&token, &id, 12 * 3600, &client_ip(&headers))
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "session_store_failed"))?;
    let actor = Actor { id: id.clone(), username: username.clone(), role: role.clone() };
    let res = Ok::<Value, String>(json!({"ok": true, "token": token, "admin": {"id": id, "username": username, "role": role}}));
    audit(&state, &actor, &headers, "admin_login", &username, "", None, None, &res);
    match res {
        Ok(v) => Ok(Json(v)),
        Err(e) => Err(err(StatusCode::BAD_REQUEST, &e)),
    }
}

pub async fn admin_logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let actor = require_actor(&state, &headers)?;
    if let Some(token) = AppState::bearer(&headers, None) { state.db.delete_admin_session(&token); }
    let res: Result<Value, String> = Ok(json!({"ok": true}));
    audit(&state, &actor, &headers, "admin_logout", &actor.username, "", None, None, &res);
    Ok(Json(json!({"ok": true})))
}

pub async fn admin_me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let actor = require_actor(&state, &headers)?;
    Ok(Json(json!({"admin": {"id": actor.id, "username": actor.username, "role": actor.role}})))
}

fn alerts_of(state: &AppState, db_ok: bool, db_ms: f64, mem_mb: f64) -> Vec<Value> {
    let mut out = Vec::new();
    if !db_ok {
        out.push(json!({"level": "critical", "key": "db_down", "fa": "دیتابیس در دسترس نیست", "en": "Database unreachable"}));
    } else if db_ms > 250.0 {
        out.push(json!({"level": "warn", "key": "db_slow", "fa": format!("دیتابیس کند است ({db_ms:.0} میلی‌ثانیه)"), "en": format!("Database slow ({db_ms:.0} ms)")}));
    }
    if mem_mb > 1800.0 {
        out.push(json!({"level": "warn", "key": "memory_high", "fa": format!("مصرف حافظه بالا ({mem_mb:.0} مگابایت)"), "en": format!("High memory ({mem_mb:.0} MB)")}));
    }
    let (tick_ms, persist_ms, errors) = {
        let m = state.metrics.lock().unwrap();
        (m.tick_ms_ema, m.persist_ms_ema, m.error_count)
    };
    if tick_ms > 800.0 {
        out.push(json!({"level": "warn", "key": "tick_slow", "fa": format!("تیک بازی کند است ({tick_ms:.0} میلی‌ثانیه)"), "en": format!("Tick slow ({tick_ms:.0} ms)")}));
    }
    if persist_ms > 2500.0 {
        out.push(json!({"level": "warn", "key": "persist_slow", "fa": format!("ذخیره جهان کند است ({persist_ms:.0} میلی‌ثانیه)"), "en": format!("World persist slow ({persist_ms:.0} ms)")}));
    }
    if errors > 10 {
        out.push(json!({"level": "warn", "key": "errors", "fa": format!("{errors} خطای ثبت‌شده"), "en": format!("{errors} logged errors")}));
    }
    if out.is_empty() {
        out.push(json!({"level": "ok", "key": "healthy", "fa": "همه چیز سالم است", "en": "All systems healthy"}));
    }
    out
}

pub async fn dashboard(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let (ok, db_ms) = state.db.ping();
    let (tick, finished, speed, alive, wars, players, econ, anomalies, season_history) = {
        let g = state.game.lock().unwrap();
        let st = &g.state;
        let alive = st.countries.iter().filter(|c| c.alive).count();
        let players = st.countries.iter().filter(|c| !c.is_ai && c.alive && c.user_id.is_some()).count();
        let mut money = 0.0; let mut oil = 0.0; let mut food = 0.0; let mut manpower = 0.0;
        for c in st.countries.iter().filter(|c| c.alive) {
            money += c.money; oil += c.oil; food += c.food; manpower += c.manpower;
        }
        let wars: Vec<Value> = st.wars.iter().map(|(a, b)| json!({
            "a": a, "b": b,
            "a_name": state.world.meta.countries.get(*a as usize).map(|c| c.name.clone()).unwrap_or_default(),
            "b_name": state.world.meta.countries.get(*b as usize).map(|c| c.name.clone()).unwrap_or_default(),
        })).collect();
        (st.tick, st.finished, g.speed, alive, wars, players,
         json!({"money": money.round(), "oil": oil.round(), "food": food.round(), "manpower": manpower.round(),
                "oil_price": st.oil_price, "food_price": st.food_price, "goods_price": st.goods_price, "world_tension": st.world_tension}),
         st.anomalies.len(), st.season_history.clone())
    };
    let mem = memory_mb();
    let (tick_ms, persist_ms, errors) = {
        let m = state.metrics.lock().unwrap();
        (m.tick_ms_ema, m.persist_ms_ema, m.error_count)
    };
    let conn = state.db.pool.get_conn().ok();
    let (users, admins, active_bans, orders_today) = if let Some(mut c) = conn {
        let users: i64 = c.query_first("SELECT COUNT(*) FROM users").ok().flatten().unwrap_or(0);
        let active_bans: i64 = c.query_first("SELECT COUNT(*) FROM bans WHERE active=1").ok().flatten().unwrap_or(0);
        let orders_today: i64 = c.exec_first("SELECT COUNT(*) FROM orders_log WHERE ts>=?", (now_secs().saturating_sub(86400),)).ok().flatten().unwrap_or(0);
        let admins: Vec<Value> = c.query::<(String, String, String, i8, u64), _>("SELECT id, username, role, active, last_login_at FROM admins ORDER BY username")
            .unwrap_or_default().into_iter().map(|(id, username, role, active, last_login)| json!({"id": id, "username": username, "role": role, "active": active != 0, "last_login_at": last_login})).collect();
        (users, admins, active_bans, orders_today)
    } else { (0, vec![], 0, 0) };
    let recent_errors: Vec<Value> = state.db.pool.get_conn().ok().map(|mut c| {
        c.query::<(i64, u64, String, String, String), _>("SELECT id, ts, level, source, message FROM error_log ORDER BY id DESC LIMIT 8")
            .unwrap_or_default().into_iter().map(|(id, ts, level, source, message)| json!({"id": id, "ts": ts, "level": level, "source": source, "message": message})).collect()
    }).unwrap_or_default();
    let alerts = alerts_of(&state, ok, db_ms, mem);
    Ok(Json(json!({
        "live": true,
        "time": now_secs(),
        "tick": tick, "finished": finished, "speed": speed,
        "players": players, "users": users, "ws_connections": state.ws_connections.load(Ordering::Relaxed),
        "sessions": state.db.active_session_count(), "countries_alive": alive,
        "wars": wars, "war_count": wars.len(), "economy": econ,
        "anomaly_count": anomalies,
        "server": {
            "db_ok": ok, "db_ms": (db_ms * 100.0).round() / 100.0,
            "tick_ms": (tick_ms * 10.0).round() / 10.0,
            "persist_ms": (persist_ms * 10.0).round() / 10.0,
            "memory_mb": (mem * 10.0).round() / 10.0,
            "uptime_sec": state.started.elapsed().as_secs(),
            "error_count": errors,
            "maintenance": state.maintenance.load(Ordering::Relaxed),
            "db_host": format!("{}:{}/{}", state.db.config.host, state.db.config.port, state.db.config.database),
        },
        "active_bans": active_bans,
        "orders_today": orders_today,
        "admins": admins,
        "alerts": alerts,
        "errors": recent_errors,
        "season": state.db.current_season(),
        "season_history": season_history,
        "map": {"countries": state.world.meta.countries.len(), "provinces": state.world.meta.provinces.len()},
    })))
}

#[derive(Deserialize)]
pub struct ListQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub r#type: Option<String>,
    pub ok: Option<String>,
    pub action: Option<String>,
    pub admin: Option<String>,
}

pub async fn players(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let search = format!("%{}%", q.q.unwrap_or_default().trim());
    let limit = q.limit.unwrap_or(80).clamp(1, 200);
    let offset = q.offset.unwrap_or(0).max(0);
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let rows: Vec<(String, String, i8, u64, u64, i64)> = conn.exec(
        "SELECT u.id, u.username, u.guest, u.created_at, u.last_seen_at,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>=?) AS active_sessions
         FROM users u WHERE u.username LIKE ? OR u.id LIKE ? ORDER BY u.last_seen_at DESC, u.created_at DESC LIMIT ? OFFSET ?",
        (now_secs(), &search, &search, limit, offset),
    ).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let mut out = Vec::new();
    for (id, username, guest, created_at, last_seen_at, sessions) in rows {
        let country: Option<(i64, String, i8, f64, i8)> = conn.exec_first(
            "SELECT cid, ai_personality, alive, score, is_ai FROM countries WHERE user_id=? LIMIT 1", (&id,)
        ).ok().flatten();
        let bans: Vec<(String, String, Option<u64>)> = conn.exec(
            "SELECT kind, reason, expires_at FROM bans WHERE user_id=? AND active=1", (&id,)
        ).unwrap_or_default();
        let country_json = country.map(|(cid, personality, alive, score, is_ai)| {
            let name = state.world.meta.countries.get(cid as usize).map(|c| (c.name.clone(), c.fa.clone())).unwrap_or_default();
            json!({"cid": cid, "name": name.0, "fa": name.1, "alive": alive != 0, "is_ai": is_ai != 0, "score": score, "personality": personality})
        });
        out.push(json!({
            "id": id, "username": username, "guest": guest != 0, "created_at": created_at,
            "last_seen_at": last_seen_at, "active_sessions": sessions,
            "country": country_json,
            "bans": bans.into_iter().map(|(k, r, e)| json!({"kind": k, "reason": r, "expires_at": e})).collect::<Vec<_>>(),
        }));
    }
    let total: i64 = conn.exec_first("SELECT COUNT(*) FROM users WHERE username LIKE ? OR id LIKE ?", (&search, &search)).ok().flatten().unwrap_or(0);
    Ok(Json(json!({"players": out, "total": total, "limit": limit, "offset": offset})))
}

pub async fn player_detail(State(state): State<Arc<AppState>>, headers: HeaderMap, Path(id): Path<String>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let user: Option<(String, String, i8, String, u64, u64)> = conn.exec_first(
        "SELECT id, username, guest, pass_hash, created_at, last_seen_at FROM users WHERE id=? OR username=? LIMIT 1",
        (&id, &id),
    ).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let Some((uid, username, guest, _hash, created_at, last_seen_at)) = user else {
        return Err(err(StatusCode::NOT_FOUND, "player_not_found"));
    };
    let session_rows: Vec<(String, u64, u64, String)> = conn.exec(
        "SELECT ip, created_at, expires_at, user_agent FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 10", (&uid,)
    ).unwrap_or_default();
    let sessions: Vec<Value> = session_rows.into_iter().map(|(ip, created_at, expires_at, ua)| json!({"ip": ip, "created_at": created_at, "expires_at": expires_at, "user_agent": ua})).collect();
    let ban_rows: Vec<(i64, String, String, String, u64, Option<u64>, i8)> = conn.exec(
        "SELECT id, kind, reason, created_by, created_at, expires_at, active FROM bans WHERE user_id=? OR username=? ORDER BY id DESC LIMIT 20", (&uid, &username)
    ).unwrap_or_default();
    let bans: Vec<Value> = ban_rows.into_iter().map(|(id, kind, reason, by, created_at, expires_at, active)| json!({"id": id, "kind": kind, "reason": reason, "created_by": by, "created_at": created_at, "expires_at": expires_at, "active": active != 0})).collect();
    let order_rows: Vec<(i64, u64, String, String, i8, Option<String>, u64)> = conn.exec(
        "SELECT id, ts, order_type, order_json, ok, error, tick FROM orders_log WHERE user_id=? ORDER BY id DESC LIMIT 60", (&uid,)
    ).unwrap_or_default();
    let orders: Vec<Value> = order_rows.into_iter().map(|(id, ts, order_type, order_json, ok, error, tick)| json!({"id": id, "ts": ts, "order_type": order_type, "order_json": order_json, "ok": ok != 0, "error": error, "tick": tick})).collect();
    let chat_rows: Vec<(i64, u64, String, String)> = conn.exec(
        "SELECT c.id, c.tick, c.channel, c.text FROM chat c JOIN countries co ON co.cid=c.from_cid WHERE co.user_id=? ORDER BY c.id DESC LIMIT 30", (&uid,)
    ).unwrap_or_default();
    let chats: Vec<Value> = chat_rows.into_iter().map(|(id, tick, channel, text)| json!({"id": id, "tick": tick, "channel": channel, "text": text})).collect();
    let country: Option<(i64, i8, f64, f64, f64, f64, f64)> = conn.exec_first(
        "SELECT cid, alive, money, oil, food, manpower, score FROM countries WHERE user_id=? LIMIT 1", (&uid,)
    ).ok().flatten();
    let country_json = country.map(|(cid, alive, money, oil, food, manpower, score)| {
        let m = state.world.meta.countries.get(cid as usize);
        json!({"cid": cid, "alive": alive != 0, "money": money, "oil": oil, "food": food, "manpower": manpower, "score": score,
            "name": m.map(|c| c.name.clone()), "fa": m.map(|c| c.fa.clone()), "provinces": m.map(|c| c.province_count)})
    });
    Ok(Json(json!({
        "id": uid, "username": username, "guest": guest != 0, "created_at": created_at, "last_seen_at": last_seen_at,
        "country": country_json, "sessions": sessions, "bans": bans, "orders": orders, "chats": chats,
        "notifications": [],
    })))
}

pub async fn orders(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let search = format!("%{}%", q.q.unwrap_or_default().trim());
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let mut sql = String::from("SELECT id, ts, tick, user_id, username, cid, order_type, order_json, ok, error, result_json, ip FROM orders_log WHERE (username LIKE ? OR order_type LIKE ? OR order_json LIKE ? OR ip LIKE ?)");
    let mut params: Vec<mysql::Value> = vec![search.clone().into(), search.clone().into(), search.clone().into(), search.into()];
    if let Some(t) = q.r#type.as_deref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND order_type=?"); params.push(t.to_string().into());
    }
    if let Some(ok) = q.ok.as_deref() {
        if ok == "1" || ok == "0" { sql.push_str(" AND ok=?"); params.push((ok == "1").into()); }
    }
    sql.push_str(" ORDER BY id DESC LIMIT ?"); params.push(limit.into());
    let rows: Vec<(i64, u64, u64, Option<String>, String, Option<i64>, String, Option<String>, i8, Option<String>, Option<String>, String)> = conn
        .exec(sql, mysql::Params::Positional(params)).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let out: Vec<Value> = rows.into_iter().map(|(id, ts, tick, user_id, username, cid, order_type, order_json, ok, error, result_json, ip)| json!({
        "id": id, "ts": ts, "tick": tick, "user_id": user_id, "username": username, "cid": cid,
        "order_type": order_type, "order_json": order_json, "ok": ok != 0, "error": error, "result_json": result_json, "ip": ip,
    })).collect();
    Ok(Json(json!({"orders": out, "count": out.len()})))
}

pub async fn audit_log(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let search = format!("%{}%", q.q.unwrap_or_default().trim());
    let limit = q.limit.unwrap_or(120).clamp(1, 500);
    let mut sql = String::from("SELECT id, ts, admin_username, role, action, target, reason, before_json, after_json, ip, ok, error FROM admin_audit WHERE (admin_username LIKE ? OR action LIKE ? OR target LIKE ? OR reason LIKE ?)");
    let mut params: Vec<mysql::Value> = vec![search.clone().into(), search.clone().into(), search.clone().into(), search.into()];
    if let Some(a) = q.action.as_deref().filter(|s| !s.is_empty()) { sql.push_str(" AND action=?"); params.push(a.to_string().into()); }
    if let Some(a) = q.admin.as_deref().filter(|s| !s.is_empty()) { sql.push_str(" AND admin_username=?"); params.push(a.to_string().into()); }
    sql.push_str(" ORDER BY id DESC LIMIT ?"); params.push(limit.into());
    let rows: Vec<(i64, u64, String, String, String, String, String, Option<String>, Option<String>, String, i8, Option<String>)> = conn
        .exec(sql, mysql::Params::Positional(params)).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let out: Vec<Value> = rows.into_iter().map(|(id, ts, admin_username, role, action, target, reason, before_json, after_json, ip, ok, error)| json!({
        "id": id, "ts": ts, "admin_username": admin_username, "role": role, "action": action, "target": target,
        "reason": reason, "before_json": before_json, "after_json": after_json, "ip": ip, "ok": ok != 0, "error": error,
    })).collect();
    Ok(Json(json!({"audit": out, "count": out.len()})))
}

pub async fn events(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let limit = q.limit.unwrap_or(100).clamp(1, 500);
    let rows: Vec<(i64, u64, u64, String, String, String, Option<i64>, Option<i64>, i8)> = conn.exec(
        "SELECT id, ts, tick, kind, text_fa, text_en, pid, cid, severity FROM events ORDER BY id DESC LIMIT ?", (limit,)
    ).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let out: Vec<Value> = rows.into_iter().map(|(id, ts, tick, kind, text_fa, text_en, pid, cid, severity)| json!({
        "id": id, "ts": ts, "tick": tick, "kind": kind, "text_fa": text_fa, "text_en": text_en, "pid": pid, "cid": cid, "severity": severity
    })).collect();
    Ok(Json(json!({"events": out})))
}

pub async fn metrics(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let point_rows: Vec<(u64, u64, i64, i64, f64, f64, f64, f64, i64)> = conn.exec(
        "SELECT ts, tick, players_online, ws_connections, tick_ms_avg, db_ms_avg, persist_ms, memory_mb, error_count FROM system_metrics ORDER BY id DESC LIMIT 60", ()
    ).unwrap_or_default();
    let points: Vec<Value> = point_rows.into_iter().map(|(ts, tick, players, ws, tick_ms, db_ms, persist_ms, memory_mb, errors)| json!({
        "ts": ts, "tick": tick, "players": players, "ws": ws, "tick_ms": tick_ms, "db_ms": db_ms,
        "persist_ms": persist_ms, "memory_mb": memory_mb, "errors": errors
    })).collect();
    let error_rows: Vec<(i64, u64, String, String, String, Option<String>)> = conn.exec(
        "SELECT id, ts, level, source, message, meta_json FROM error_log ORDER BY id DESC LIMIT 60", ()
    ).unwrap_or_default();
    let errors: Vec<Value> = error_rows.into_iter().map(|(id, ts, level, source, message, meta)| json!({
        "id": id, "ts": ts, "level": level, "source": source, "message": message, "meta": meta
    })).collect();
    let (ok, db_ms) = state.db.ping();
    let mem = memory_mb();
    Ok(Json(json!({"metrics": points, "errors": errors, "db_ok": ok, "db_ms": db_ms, "alerts": alerts_of(&state, ok, db_ms, mem)})))
}

pub async fn world_admin(State(state): State<Arc<AppState>>, headers: HeaderMap, Query(q): Query<ListQuery>) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let g = state.game.lock().unwrap();
    let search = q.q.unwrap_or_default().trim().to_lowercase();
    let mut countries = Vec::new();
    for (cid, c) in g.state.countries.iter().enumerate() {
        let meta = &state.world.meta.countries[cid];
        if !search.is_empty() && !meta.name.to_lowercase().contains(&search) && !meta.fa.contains(&search) && !meta.id.to_lowercase().contains(&search) { continue; }
        let owned = g.state.provinces.iter().filter(|p| p.owner == c.cid).count();
        let controlled = g.state.provinces.iter().filter(|p| p.controller == c.cid).count();
        countries.push(json!({
            "cid": cid, "id": meta.id, "name": meta.name, "fa": meta.fa, "alive": c.alive, "is_ai": c.is_ai,
            "username": c.username, "user_id": c.user_id, "money": c.money, "oil": c.oil, "food": c.food,
            "manpower": c.manpower, "score": c.score, "owned": owned, "controlled": controlled,
            "personality": c.ai_personality, "tech": [c.tech_industry, c.tech_arms, c.tech_logistics],
            "war_weariness": c.war_weariness, "nukes": c.nukes,
        }));
        if countries.len() >= 300 { break; }
    }
    let wars: Vec<Value> = g.state.wars.iter().map(|(a, b)| json!({
        "a": a, "b": b,
        "a_name": state.world.meta.countries.get(*a as usize).map(|c| c.name.clone()).unwrap_or_default(),
        "b_name": state.world.meta.countries.get(*b as usize).map(|c| c.name.clone()).unwrap_or_default(),
        "a_fa": state.world.meta.countries.get(*a as usize).map(|c| c.fa.clone()).unwrap_or_default(),
        "b_fa": state.world.meta.countries.get(*b as usize).map(|c| c.fa.clone()).unwrap_or_default(),
    })).collect();
    let alliances: Vec<Value> = g.state.alliances.iter().map(|(a, b)| json!({"a": a, "b": b})).collect();
    let provinces = if search.is_empty() { Vec::new() } else {
        state.world.meta.provinces.iter().enumerate().filter(|(_, p)| p.name.to_lowercase().contains(&search) || p.fa.contains(&search) || p.c.to_string() == search)
            .take(80).map(|(pid, p)| {
                let ps = &g.state.provinces[pid];
                json!({"pid": pid, "name": p.name, "fa": p.fa, "cid": p.c, "owner": ps.owner, "controller": ps.controller,
                    "control": ps.control, "resistance": ps.resistance, "weather": ps.weather, "supply": ps.supply})
            }).collect()
    };
    let mut multi: Vec<(String, usize)> = state.ip_users.lock().unwrap().iter().filter(|(_, u)| u.len() > 1).map(|(ip, u)| (ip.clone(), u.len())).collect();
    multi.sort_by(|a, b| b.1.cmp(&a.1));
    Ok(Json(json!({
        "countries": countries, "wars": wars, "alliances": alliances, "provinces": provinces,
        "multi_account_ips": multi.iter().take(30).map(|(ip, n)| json!({"ip": ip, "accounts": n})).collect::<Vec<_>>(),
        "tick": g.state.tick, "finished": g.state.finished,
        "economy": {"oil_price": g.state.oil_price, "food_price": g.state.food_price, "goods_price": g.state.goods_price, "world_tension": g.state.world_tension, "speed": g.speed, "tick_ms": g.tick_ms},
        "world_events": g.state.world_events,
    })))
}

pub async fn backups(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    Ok(Json(json!({"backups": backup::list_backups(), "dir": backup::backup_dir().to_string_lossy(), "engine": "mysql"})))
}

pub async fn anticheat(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let _actor = require_actor(&state, &headers)?;
    let (anomalies, anomaly_count, pending_orders) = {
        let g = state.game.lock().unwrap();
        (g.state.anomalies.iter().rev().take(100).cloned().collect::<Vec<_>>(), g.state.anomalies.len(), g.state.pending_orders.len())
    };
    let mut conn = state.db.pool.get_conn().map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let bans = state.db.list_bans(true).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let failed_rows: Vec<(i64, u64, String, String, Option<String>)> = conn.exec(
        "SELECT id, ts, username, order_type, error FROM orders_log WHERE ok=0 ORDER BY id DESC LIMIT 60", ()
    ).unwrap_or_default();
    let failed: Vec<Value> = failed_rows.into_iter().map(|(id, ts, username, order_type, error)| json!({"id": id, "ts": ts, "username": username, "order_type": order_type, "error": error})).collect();
    let ip_map: Vec<Value> = state.ip_users.lock().unwrap().iter().filter(|(_, u)| u.len() > 1).map(|(ip, u)| json!({"ip": ip, "accounts": u.len(), "users": u})).collect();
    let report_rows: Vec<(i64, u64, Option<i64>, Option<String>, String, String)> = conn.exec(
        "SELECT id, ts, message_id, reporter_user_id, reason, status FROM chat_reports ORDER BY id DESC LIMIT 60", ()
    ).unwrap_or_default();
    let reports: Vec<Value> = report_rows.into_iter().map(|(id, ts, message_id, reporter, reason, status)| json!({"id": id, "ts": ts, "message_id": message_id, "reporter": reporter, "reason": reason, "status": status})).collect();
    Ok(Json(json!({
        "anomalies": anomalies, "anomaly_count": anomaly_count, "pending_orders": pending_orders,
        "bans": bans, "failed_orders": failed, "multi_account_ips": ip_map, "reports": reports,
    })))
}

async fn legacy_respond(res: Result<Value, String>) -> ApiResult {
    match res {
        Ok(v) => Ok(Json(v)),
        Err(e) => {
            let code = if e.contains("required") { StatusCode::BAD_REQUEST } else if e.contains("forbidden") { StatusCode::FORBIDDEN } else { StatusCode::BAD_REQUEST };
            Err(err(code, &e))
        }
    }
}

pub async fn legacy_overview(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let actor = require_actor(&state, &headers)?;
    let g = state.game.lock().unwrap();
    let (anomalies, anomaly_count) = {
        let start = g.state.anomalies.len().saturating_sub(30);
        (g.state.anomalies[start..].to_vec(), g.state.anomalies.len())
    };
    let log: Vec<_> = g.state.order_log.iter().rev().take(50).cloned().collect::<Vec<_>>().into_iter().rev().collect();
    let mut multi: Vec<(String, usize)> = state.ip_users.lock().unwrap().iter().filter(|(_, users)| users.len() > 1).map(|(ip, u)| (ip.clone(), u.len())).collect();
    multi.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let bans = state.db.list_bans(true).unwrap_or_default();
    let muted: Vec<Value> = bans.iter().filter(|b| b["kind"] == "mute").map(|b| b["username"].clone()).collect();
    let banned: Vec<Value> = bans.iter().filter(|b| b["kind"] == "ban").map(|b| b["username"].clone()).collect();
    Ok(Json(json!({
        "admin": {"username": actor.username, "role": actor.role},
        "tick": g.state.tick,
        "finished": g.state.finished,
        "players_online": state.db.active_session_count(),
        "countries_alive": g.state.countries.iter().filter(|c| c.alive).count(),
        "wars": g.state.wars.len(),
        "anomaly_count": anomaly_count,
        "anomalies": anomalies,
        "order_log": log,
        "multi_account_ips": multi.iter().take(20).map(|(ip, n)| json!({"ip": ip, "accounts": n})).collect::<Vec<_>>(),
        "muted": muted,
        "banned": banned,
    })))
}

#[derive(Deserialize)]
pub struct ModerateBody {
    pub action: String,
    pub username: Option<String>,
    pub text: Option<String>,
    pub reason: Option<String>,
    pub duration_hours: Option<u64>,
}

pub async fn legacy_moderate(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<ModerateBody>) -> ApiResult {
    let actor = require_actor(&state, &headers)?;
    let name = b.username.unwrap_or_default().trim().to_string();
    let reason = b.reason.unwrap_or_else(|| "legacy admin action".to_string());
    let target = if name.is_empty() { b.action.clone() } else { name.clone() };
    let mut before = None;
    let mut after = None;
    let res: Result<Value, String> = match b.action.as_str() {
        "mute" => {
            if name.is_empty() { Err("username_required".into()) } else {
                let dur = b.duration_hours.unwrap_or(24) * 3600;
                state.db.add_ban(None, &name, "mute", &reason, Some(dur), &actor.username).map(|_| json!({"ok": true, "action": "mute"}))
            }
        }
        "unmute" => state.db.lift_ban(&name, "mute").map(|_| json!({"ok": true, "action": "unmute"})),
        "ban" => {
            if name.is_empty() { Err("username_required".into()) } else {
                let dur = b.duration_hours.map(|h| h * 3600);
                match state.db.add_ban(None, &name, "ban", &reason, dur, &actor.username) {
                    Ok(_) => {
                        if let Ok(Some((uid, _, _))) = state.db.find_user_by_username(&name) {
                            state.db.delete_user_sessions(&uid);
                            state.db.notify(Some(&uid), None, "ban", "حساب شما توسط مدیر مسدود شد.", "Your account was banned by an administrator.");
                        }
                        Ok(json!({"ok": true, "action": "ban"}))
                    }
                    Err(e) => Err(e),
                }
            }
        }
        "unban" => state.db.lift_ban(&name, "ban").map(|_| json!({"ok": true, "action": "unban"})),
        "clear_anomalies" => {
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"anomaly_count": g.state.anomalies.len()}));
            g.state.anomalies.clear();
            after = Some(json!({"anomaly_count": 0}));
            Ok(json!({"ok": true, "action": "clear_anomalies"}))
        }
        "end_season" => {
            let mut g = state.game.lock().unwrap();
            let before_score = g.state.countries.iter().map(|c| c.score).fold(0.0, f64::max);
            before = Some(json!({"finished": g.state.finished, "tick": g.state.tick}));
            g.state.end_game();
            g.last_persist = Instant::now();
            after = Some(json!({"finished": g.state.finished, "top_score": before_score}));
            Ok(json!({"ok": true, "action": "end_season"}))
        }
        "broadcast" => {
            let text = b.text.unwrap_or_default().trim().to_string();
            if text.is_empty() { Err("text_required".into()) } else {
                let mut g = state.game.lock().unwrap();
                g.state.push_event("admin_broadcast", &text, &text, None, None, 2);
                Ok(json!({"ok": true, "action": "broadcast"}))
            }
        }
        "backup" => backup::backup_now(&state.db.config).map(|v| { after = Some(v.clone()); v }),
        _ => Err("invalid_action".into()),
    };
    audit(&state, &actor, &headers, &format!("legacy_{}", b.action), &target, &reason, before, after, &res);
    legacy_respond(res).await
}

#[derive(Deserialize)]
pub struct ActionBody {
    pub action: String,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub confirm: bool,
    #[serde(default)]
    pub params: Value,
}

fn p_str(p: &Value, key: &str) -> Option<String> { p.get(key).and_then(|v| v.as_str()).map(|s| s.to_string()) }
fn p_f64(p: &Value, key: &str) -> Option<f64> { p.get(key).and_then(|v| v.as_f64()) }
fn p_u64(p: &Value, key: &str) -> Option<u64> { p.get(key).and_then(|v| v.as_u64()) }
fn p_bool(p: &Value, key: &str) -> Option<bool> { p.get(key).and_then(|v| v.as_bool()) }

pub async fn admin_action(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<ActionBody>) -> ApiResult {
    let actor = require_actor(&state, &headers)?;
    let sensitive = matches!(b.action.as_str(), "ban" | "compensate" | "country_edit" | "stop_war" | "ceasefire" | "return_province"
        | "economy_edit" | "event_trigger" | "season_end" | "season_start" | "broadcast" | "restore" | "admin_create"
        | "admin_role" | "admin_disable" | "server_speed" | "maintenance" | "release_country" | "reset_anomalies");
    let reason = b.reason.clone().unwrap_or_default().trim().to_string();
    let target = b.target.clone().unwrap_or_default().trim().to_string();
    if sensitive && !b.confirm { return Err(err(StatusCode::BAD_REQUEST, "confirm_required")); }
    if sensitive && reason.is_empty() { return Err(err(StatusCode::BAD_REQUEST, "reason_required")); }
    let role_needed = match b.action.as_str() {
        "ban" | "unban" | "compensate" | "country_edit" | "stop_war" | "ceasefire" | "return_province"
        | "economy_edit" | "event_trigger" | "broadcast" | "release_country" | "reset_anomalies" => "admin",
        "season_end" | "season_start" | "restore" | "admin_create" | "admin_role" | "admin_disable"
        | "server_speed" | "maintenance" => "owner",
        _ => "moderator",
    };
    if let Err(e) = require_role(&actor, role_needed) {
        let res: Result<Value, String> = Err("forbidden_role".into());
        audit(&state, &actor, &headers, &b.action, &target, &reason, None, None, &res);
        return Err(e);
    }
    let params = if b.params.is_object() { b.params.clone() } else { json!({}) };
    let outcome = perform_action(&state, &actor, &b, &params, &target, &reason).await;
    let (res, before, after) = match outcome {
        Ok((v, bf, af)) => (Ok(v), bf, af),
        Err(e) => (Err(e), None, None),
    };
    audit(&state, &actor, &headers, &b.action, &target, &reason, before, after, &res);
    legacy_respond(res).await
}

async fn perform_action(state: &Arc<AppState>, actor: &Actor, b: &ActionBody, params: &Value, target: &str, reason: &str) -> Result<(Value, Option<Value>, Option<Value>), String> {
    let mut before: Option<Value> = None;
    let mut after: Option<Value> = None;
    let value = match b.action.as_str() {
        "ban" | "mute" => {
            let kind = if b.action == "ban" { "ban" } else { "mute" };
            if target.is_empty() { Err("username_required".into()) } else {
                let user = state.db.find_user_by_username(target).map_err(|e| e.to_string())?;
                let uid = user.as_ref().map(|u| u.0.clone());
                let hours = p_f64(params, "duration_hours").or_else(|| params.get("duration_hours").and_then(|v| v.as_f64()));
                let secs = hours.map(|h| (h.max(0.1) * 3600.0) as u64);
                before = Some(json!({"username": target.to_string(), "user_id": uid, "bans": state.db.active_ban(uid.as_deref().unwrap_or(""), &target)}));
                match state.db.add_ban(uid.as_deref(), target, kind, reason, secs, &actor.username) {
                    Ok(id) => {
                        if let Some(u) = &uid {
                            if kind == "ban" { state.db.delete_user_sessions(u); }
                            let (fa, en) = if kind == "ban" {
                                ("حساب شما توسط مدیر مسدود شد.", "Your account was banned by an administrator.")
                            } else {
                                ("چت شما توسط مدیر محدود شد.", "Your chat was muted by an administrator.")
                            };
                            state.db.notify(Some(u), None, kind, fa, en);
                        }
                        after = Some(json!({"ban_id": id, "kind": kind, "username": target.to_string(), "expires_at": secs.map(|s| now_secs() + s)}));
                        Ok(json!({"ok": true, "action": b.action, "id": id}))
                    }
                    Err(e) => Err(e),
                }
            }
        }
        "unban" | "unmute" => {
            let kind = if b.action == "unban" { "ban" } else { "mute" };
            if target.is_empty() { Err("username_required".into()) } else {
                before = Some(json!({"username": target.to_string(), "active_ban": state.db.active_ban("", target)}));
                match state.db.lift_ban(target, kind) {
                    Ok(n) => { after = Some(json!({"lifted": n, "username": target.to_string(), "kind": kind})); Ok(json!({"ok": true, "action": b.action, "lifted": n})) }
                    Err(e) => Err(e),
                }
            }
        }
        "warn" | "dm" => {
            let fa = p_str(params, "text_fa").or_else(|| p_str(params, "text")).unwrap_or_else(|| "پیام از مدیر بازی.".into());
            let en = p_str(params, "text_en").or_else(|| p_str(params, "text")).unwrap_or_else(|| "Message from game admin.".into());
            if target.is_empty() {
                Ok(json!({"ok": true, "queued": false}))
            } else {
                let user = state.db.find_user_by_username(target).map_err(|e| e.to_string())?;
                let Some((uid, _, _)) = user else { return Err("player_not_found".to_string()) };
                state.db.notify(Some(&uid), None, b.action.as_str(), &fa, &en);
                after = Some(json!({"username": target.to_string(), "notification": fa}));
                Ok(json!({"ok": true, "action": b.action}))
            }
        }
        "kick_sessions" => {
            let user = state.db.find_user_by_username(target).map_err(|e| e.to_string())?;
            let Some((uid, _, _)) = user else { return Err("player_not_found".to_string()) };
            state.db.delete_user_sessions(&uid);
            after = Some(json!({"username": target.to_string(), "sessions_revoked": true}));
            Ok(json!({"ok": true, "action": b.action}))
        }
        "release_country" => {
            let mut g = state.game.lock().unwrap();
            let cid = if let Some(cid) = p_u64(params, "cid") { cid as usize } else {
                if target.is_empty() { return Err("target_required".to_string()); }
                let user = state.db.find_user_by_username(target).map_err(|e| e.to_string())?;
                let Some((uid, _, _)) = user else { return Err("player_not_found".to_string()) };
                g.state.countries.iter().position(|c| c.user_id.as_deref() == Some(uid.as_str())).ok_or("country_not_found")?
            };
            let Some(c) = g.state.countries.get_mut(cid) else { return Err("country_not_found".to_string()) };
            before = Some(json!({"cid": cid, "user_id": c.user_id, "username": c.username, "is_ai": c.is_ai}));
            let old_uid = c.user_id.clone();
            let old_uname = c.username.clone().unwrap_or_default();
            c.user_id = None; c.username = None; c.is_ai = true; c.ai_personality = "opportunist".into();
            g.state.record_system_mutation(cid as Cid, json!({"type": "_release", "reason": "admin_release"}));
            g.state.push_event("admin_release", &format!("کشور {old_uname} آزاد شد."), &format!("{old_uname}'s country was released."), None, Some(cid as u16), 2);
            after = Some(json!({"cid": cid, "is_ai": true, "username": null}));
            if let Some(uid) = old_uid { state.db.notify(Some(&uid), None, "release", "کشور شما آزاد شد و می‌توانید کشور تازه‌ای انتخاب کنید.", "Your country was released; you can pick a new one."); }
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action, "cid": cid}))
        }
        "compensate" => {
            let mut g = state.game.lock().unwrap();
            let cid = if let Some(cid) = p_u64(params, "cid") { cid as usize } else {
                let user = state.db.find_user_by_username(target).map_err(|e| e.to_string())?;
                let Some((uid, _, _)) = user else { return Err("player_not_found".to_string()) };
                g.state.countries.iter().position(|c| c.user_id.as_deref() == Some(uid.as_str())).ok_or("country_not_found")?
            };
            let Some(c) = g.state.countries.get_mut(cid) else { return Err("country_not_found".to_string()) };
            before = Some(json!({"cid": cid, "money": c.money, "oil": c.oil, "food": c.food, "manpower": c.manpower}));
            let money = p_f64(params, "money").unwrap_or(0.0);
            let oil = p_f64(params, "oil").unwrap_or(0.0);
            let food = p_f64(params, "food").unwrap_or(0.0);
            let manpower = p_f64(params, "manpower").unwrap_or(0.0);
            c.money = (c.money + money).max(0.0);
            c.oil = (c.oil + oil).max(0.0);
            c.food = (c.food + food).max(0.0);
            c.manpower = (c.manpower + manpower).max(0.0);
            after = Some(json!({"cid": cid, "money": c.money, "oil": c.oil, "food": c.food, "manpower": c.manpower}));
            let uid = c.user_id.clone();
            let msg_en = format!("Compensation applied: money {money:+.0}, oil {oil:+.0}, food {food:+.0}, manpower {manpower:+.0}.");
            g.state.push_event("admin_compensation", &format!("جبران خسارت برای کشور #{cid} ثبت شد."), &msg_en, None, Some(cid as u16), 2);
            if let Some(uid) = uid { state.db.notify(Some(&uid), Some(cid as i64), "compensation", "جبران خسارت از طرف مدیر اعمال شد.", &msg_en); }
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action, "cid": cid}))
        }
        "country_edit" => {
            let mut g = state.game.lock().unwrap();
            let cid = p_u64(params, "cid").or_else(|| target.parse::<u64>().ok()).ok_or("cid_required")? as usize;
            let Some(c) = g.state.countries.get_mut(cid) else { return Err("country_not_found".to_string()) };
            before = Some(json!({"cid": cid, "money": c.money, "oil": c.oil, "food": c.food, "manpower": c.manpower, "score": c.score, "alive": c.alive, "is_ai": c.is_ai}));
            if let Some(v) = p_f64(params, "money") { c.money = v.max(0.0); }
            if let Some(v) = p_f64(params, "oil") { c.oil = v.max(0.0); }
            if let Some(v) = p_f64(params, "food") { c.food = v.max(0.0); }
            if let Some(v) = p_f64(params, "manpower") { c.manpower = v.max(0.0); }
            if let Some(v) = p_f64(params, "score") { c.score = v.max(0.0); }
            if let Some(v) = p_u64(params, "tech_industry") { c.tech_industry = v.min(255) as u8; }
            if let Some(v) = p_u64(params, "tech_arms") { c.tech_arms = v.min(255) as u8; }
            if let Some(v) = p_u64(params, "tech_logistics") { c.tech_logistics = v.min(255) as u8; }
            if let Some(v) = p_bool(params, "alive") { c.alive = v; }
            after = Some(json!({"cid": cid, "money": c.money, "oil": c.oil, "food": c.food, "manpower": c.manpower, "score": c.score, "alive": c.alive, "is_ai": c.is_ai}));
            g.state.push_event("admin_country_edit", &format!("کشور #{cid} توسط مدیر ویرایش شد."), &format!("Country #{cid} edited by admin."), None, Some(cid as u16), 1);
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action, "cid": cid}))
        }
        "stop_war" | "ceasefire" => {
            let mut g = state.game.lock().unwrap();
            let a = p_u64(params, "a").or_else(|| target.split(':').next().and_then(|s| s.parse().ok())).ok_or("a_required")? as u16;
            let bb = p_u64(params, "b").or_else(|| target.split(':').nth(1).and_then(|s| s.parse().ok())).ok_or("b_required")? as u16;
            let pair = if a <= bb { (a, bb) } else { (bb, a) };
            before = Some(json!({"war": [pair.0, pair.1], "present": g.state.wars.contains(&pair)}));
            let removed = g.state.wars.remove(&pair);
            after = Some(json!({"war": [pair.0, pair.1], "removed": removed}));
            if removed {
                g.state.push_event("admin_ceasefire", &format!("آتش‌بس اجباری بین کشورهای #{a} و #{bb}."), &format!("Enforced ceasefire between #{a} and #{bb}."), None, None, 3);
            }
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action, "removed": removed}))
        }
        "return_province" => {
            let mut g = state.game.lock().unwrap();
            let pid = p_u64(params, "pid").or_else(|| target.parse::<u64>().ok()).ok_or("pid_required")? as usize;
            if pid >= g.state.provinces.len() { return Err("province_not_found".to_string()) }
            let meta = &state.world.meta.provinces[pid];
            let to_controller = p_u64(params, "controller").map(|v| v as u16).unwrap_or(meta.c as u16);
            let to_owner = p_u64(params, "owner").map(|v| v as u16).unwrap_or(meta.c as u16);
            before = Some(json!({"pid": pid, "owner": g.state.provinces[pid].owner, "controller": g.state.provinces[pid].controller}));
            let p = &mut g.state.provinces[pid];
            p.controller = to_controller; p.owner = to_owner; p.control = 100.0; p.resistance = 0.0;
            after = Some(json!({"pid": pid, "owner": p.owner, "controller": p.controller}));
            g.state.push_event("admin_province_returned", &format!("استان {} به وضعیت اصلی برگشت.", meta.fa), &format!("Province {} returned by admin.", meta.name), Some(pid as u32), Some(to_controller), 2);
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action, "pid": pid}))
        }
        "economy_edit" => {
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"oil_price": g.state.oil_price, "food_price": g.state.food_price, "goods_price": g.state.goods_price, "world_tension": g.state.world_tension}));
            if let Some(v) = p_f64(params, "oil_price") { g.state.oil_price = v.clamp(1.0, 500.0); }
            if let Some(v) = p_f64(params, "food_price") { g.state.food_price = v.clamp(1.0, 500.0); }
            if let Some(v) = p_f64(params, "goods_price") { g.state.goods_price = v.clamp(1.0, 500.0); }
            if let Some(v) = p_f64(params, "world_tension") { g.state.world_tension = v.clamp(0.0, 100.0) as f32; }
            after = Some(json!({"oil_price": g.state.oil_price, "food_price": g.state.food_price, "goods_price": g.state.goods_price, "world_tension": g.state.world_tension}));
            g.state.push_event("admin_economy", "تنظیم اقتصاد جهانی توسط مدیر.", "Global economy tuned by admin.", None, None, 1);
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action}))
        }
        "event_trigger" => {
            let mut g = state.game.lock().unwrap();
            let kind = p_str(params, "kind").unwrap_or_else(|| "admin_event".into());
            let fa = p_str(params, "title_fa").or_else(|| p_str(params, "text_fa")).unwrap_or_else(|| "رویداد جهانی از طرف مدیر.".into());
            let en = p_str(params, "title_en").or_else(|| p_str(params, "text_en")).unwrap_or_else(|| "World event from admin.".into());
            let pid = p_u64(params, "pid").map(|v| v as u32);
            let severity = p_u64(params, "severity").unwrap_or(2).min(5) as u8;
            g.state.push_event(&kind, &fa, &en, pid, None, severity);
            after = Some(json!({"kind": kind, "pid": pid, "severity": severity}));
            g.last_persist = Instant::now();
            Ok(json!({"ok": true, "action": b.action}))
        }
        "season_end" => {
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"season": state.db.current_season(), "finished": g.state.finished, "tick": g.state.tick}));
            let top = g.state.ranking().into_iter().next();
            g.state.end_game();
            g.last_persist = Instant::now();
            drop(g);
            if let Ok(mut c) = state.db.pool.get_conn() {
                let _ = c.exec_drop("UPDATE seasons SET state='ended', ended_at=?, winner_cid=?, winner_name=?, top_score=? WHERE state='active'",
                    (now_secs(), top.as_ref().map(|r| r.cid as i64), top.as_ref().and_then(|r| r.username.clone()).unwrap_or_default(), top.as_ref().map(|r| r.score).unwrap_or(0.0)));
            }
            after = Some(json!({"finished": true, "winner": top}));
            Ok(json!({"ok": true, "action": b.action, "winner": top}))
        }
        "season_start" => {
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"season": state.db.current_season(), "tick": g.state.tick}));
            let picks: Vec<(Cid, String, String)> = g.state.countries.iter().filter(|c| !c.is_ai && c.user_id.is_some()).filter_map(|c| {
                Some((c.cid, c.user_id.clone()?, c.username.clone().unwrap_or_default()))
            }).collect();
            let new_seed = g.state.seed.wrapping_add(1);
            let new_state = initialize_game(&state.world, "world", g.speed, new_seed, &picks);
            g.state = new_state;
            g.last_persist = Instant::now();
            drop(g);
            if let Ok(mut c) = state.db.pool.get_conn() {
                let _ = c.exec_drop("UPDATE seasons SET state='ended', ended_at=? WHERE state='active'", (now_secs(),));
                let next: i32 = c.query_first("SELECT COALESCE(MAX(id),0)+1 FROM seasons").ok().flatten().unwrap_or(1);
                let _ = c.exec_drop("INSERT INTO seasons (id,name,started_at,ends_at,state) VALUES (?,?,?,?, 'active')",
                    (next, format!("فصل {}", next), now_secs(), now_secs() + 30 * 86400));
            }
            after = Some(json!({"tick": 0, "season_id": state.db.current_season()}));
            Ok(json!({"ok": true, "action": b.action, "picks_kept": picks.len()}))
        }
        "broadcast" => {
            let text = p_str(params, "text").or_else(|| p_str(params, "text_fa")).unwrap_or_default();
            if text.trim().is_empty() { Err("text_required".into()) } else {
                let text_en = p_str(params, "text_en").unwrap_or_else(|| text.clone());
                let mut g = state.game.lock().unwrap();
                g.state.push_event("admin_broadcast", &text, &text_en, None, None, 2);
                after = Some(json!({"broadcast": text}));
                g.last_persist = Instant::now();
                drop(g);
                if let Ok(mut c) = state.db.pool.get_conn() {
                    if let Ok(users) = c.query::<(String,), _>("SELECT id FROM users ORDER BY created_at DESC LIMIT 500") {
                        for (uid,) in users { state.db.notify(Some(&uid), None, "broadcast", &text, &text_en); }
                    }
                }
                Ok(json!({"ok": true, "action": b.action}))
            }
        }
        "server_speed" => {
            let speed = p_f64(params, "speed").ok_or("speed_required")?.clamp(0.25, 8.0);
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"speed": g.speed, "tick_ms": g.tick_ms}));
            g.speed = speed as f32;
            g.tick_ms = ((2400.0 / speed as f64) as u64).max(60);
            after = Some(json!({"speed": g.speed, "tick_ms": g.tick_ms}));
            Ok(json!({"ok": true, "action": b.action, "speed": speed}))
        }
        "maintenance" => {
            let on = p_bool(params, "on").unwrap_or(false);
            let prev = state.maintenance.swap(on, Ordering::Relaxed);
            before = Some(json!({"maintenance": prev}));
            after = Some(json!({"maintenance": on}));
            Ok(json!({"ok": true, "action": b.action, "maintenance": on}))
        }
        "reset_anomalies" => {
            let mut g = state.game.lock().unwrap();
            before = Some(json!({"anomaly_count": g.state.anomalies.len()}));
            g.state.anomalies.clear();
            after = Some(json!({"anomaly_count": 0}));
            Ok(json!({"ok": true, "action": b.action}))
        }
        "backup" => {
            let r = backup::backup_now(&state.db.config);
            if let Ok(v) = &r { after = Some(v.clone()); }
            r
        }
        "restore" => {
            let file = p_str(params, "file").ok_or("file_required")?;
            if file.contains('/') || file.contains("..") { return Err("invalid_file".to_string()) }
            let dir = backup::backup_dir();
            let path = dir.join(&file);
            if !path.exists() { return Err("backup_not_found".to_string()) }
            before = Some(json!({"current_backup": backup::backup_now(&state.db.config).ok()}));
            let cfg: DbConfig = state.db.config.clone();
            let p2 = path.clone();
            let restore_res = tokio::task::spawn_blocking(move || backup::restore_database(&cfg, &p2)).await.map_err(|e| e.to_string())?;
            restore_res?;
            let loaded = state.db.load_world(&state.world);
            if let Some(st) = loaded {
                let mut g = state.game.lock().unwrap();
                g.state = st;
                g.last_persist = Instant::now();
            }
            after = Some(json!({"restored": file, "loaded": true}));
            Ok(json!({"ok": true, "action": b.action, "file": file}))
        }
        "admin_create" => {
            let username = p_str(params, "username").ok_or("username_required")?;
            let password = p_str(params, "password").ok_or("password_required")?;
            let role = p_str(params, "role").unwrap_or_else(|| "moderator".into());
            if !["owner", "admin", "moderator"].contains(&role.as_str()) { return Err("invalid_role".to_string()) }
            if password.chars().count() < 8 { return Err("weak_password".to_string()) }
            let hash = hash_password(&password).map_err(|e| e.to_string())?;
            let id = format!("a_{}", rand_hex(8));
            let mut c = state.db.pool.get_conn().map_err(|e| e.to_string())?;
            c.exec_drop("INSERT INTO admins (id, username, pass_hash, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
                (&id, &username, &hash, &role, now_secs())).map_err(|e| if e.to_string().contains("Duplicate") { "admin_exists".to_string() } else { e.to_string() })?;
            after = Some(json!({"id": id, "username": username, "role": role}));
            Ok(json!({"ok": true, "action": b.action, "id": id}))
        }
        "admin_role" => {
            let username = target.clone();
            let role = p_str(params, "role").ok_or("role_required")?;
            if !["owner", "admin", "moderator"].contains(&role.as_str()) { return Err("invalid_role".to_string()) }
            let mut c = state.db.pool.get_conn().map_err(|e| e.to_string())?;
            let old: Option<String> = c.exec_first("SELECT role FROM admins WHERE username=?", (&username,)).ok().flatten();
            before = Some(json!({"username": username, "role": old}));
            c.exec_drop("UPDATE admins SET role=? WHERE username=?", (&role, &username)).map_err(|e| e.to_string())?;
            after = Some(json!({"username": username, "role": role}));
            Ok(json!({"ok": true, "action": b.action}))
        }
        "admin_disable" => {
            let username = target.clone();
            if username == actor.username { return Err("cannot_disable_self".to_string()) }
            let mut c = state.db.pool.get_conn().map_err(|e| e.to_string())?;
            let old: Option<i8> = c.exec_first("SELECT active FROM admins WHERE username=?", (&username,)).ok().flatten();
            before = Some(json!({"username": username, "active": old}));
            c.exec_drop("UPDATE admins SET active=0 WHERE username=?", (&username,)).map_err(|e| e.to_string())?;
            c.exec_drop("DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username=?)", (&username,)).map_err(|e| e.to_string())?;
            after = Some(json!({"username": username, "active": 0}));
            Ok(json!({"ok": true, "action": b.action}))
        }
        _ => Err("invalid_action".into()),
    }?;
    Ok((value, before, after))
}
