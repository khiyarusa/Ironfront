//! Account and session API. Sessions and guest accounts live in MySQL, so a
//! server restart never logs players out.
use crate::app::{client_ip, err, hash_password, rand_hex, release_owned_country, unauthorized, verify_password, ApiError, ApiResult, AppState, User};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct RegisterBody {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub email: Option<String>,
}

#[derive(Deserialize)]
pub struct GuestBody {
    pub name: Option<String>,
}

fn user_json(u: &User) -> Value {
    json!({"id": u.id, "username": u.username, "guest": u.guest})
}

fn issue_session(state: &AppState, headers: &HeaderMap, user: &User) -> Result<String, ApiError> {
    let token = rand_hex(32);
    let ip = client_ip(headers);
    let ua = headers.get("user-agent").and_then(|v| v.to_str().ok()).unwrap_or("");
    state.db.create_session(&token, &user.id, state.session_ttl_secs, &ip, ua)
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "session_store_failed"))?;
    state.note_ip(headers, &user.id);
    Ok(token)
}

pub async fn register(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<RegisterBody>) -> ApiResult {
    if !state.allow_auth(&headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let username = b.username.trim().to_string();
    if username.chars().count() < 2 || username.chars().count() > 24 {
        return Err(err(StatusCode::BAD_REQUEST, "invalid_username"));
    }
    if b.password.chars().count() < 4 {
        return Err(err(StatusCode::BAD_REQUEST, "weak_password"));
    }
    let existing = state.db.find_user_by_username(&username).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    if existing.is_some() {
        return Err(err(StatusCode::CONFLICT, "username_taken"));
    }
    let id = format!("u_{}", rand_hex(8));
    let hash = hash_password(&b.password).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "hash"))?;
    state.db.create_user(&id, &username, &hash, false).map_err(|e| {
        if e == "username_taken" { err(StatusCode::CONFLICT, "username_taken") }
        else { state.log_error("register", &e, None); err(StatusCode::INTERNAL_SERVER_ERROR, "db") }
    })?;
    if let Some(email) = b.email.as_deref().map(|s| s.trim()).filter(|s| s.contains('@') && s.len() < 200) {
        let _ = email; // optional field is accepted for future recovery; not exposed publicly
    }
    let user = User { id, username, guest: false };
    let token = issue_session(&state, &headers, &user)?;
    Ok(Json(json!({"token": token, "user": user_json(&user)})))
}

pub async fn login(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<RegisterBody>) -> ApiResult {
    if !state.allow_auth(&headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let username = b.username.trim().to_string();
    let key = format!("{}|{}", client_ip(&headers), username.to_lowercase());
    if state.auth_locked(&key) {
        return Err(err(StatusCode::TOO_MANY_REQUESTS, "login_locked"));
    }
    let row = state.db.find_user_by_username(&username).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?;
    let Some((id, hash, guest)) = row else {
        state.note_auth_failure(&key);
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    };
    if !verify_password(&b.password, &hash) {
        state.note_auth_failure(&key);
        return Err(err(StatusCode::UNAUTHORIZED, "bad_credentials"));
    }
    state.clear_auth_failures(&key);
    if let Some(ban) = state.db.active_ban(&id, &username) {
        if ban.kind == "ban" {
            return Err(err(StatusCode::FORBIDDEN, "banned"));
        }
    }
    let user = User { id, username, guest };
    let token = issue_session(&state, &headers, &user)?;
    Ok(Json(json!({"token": token, "user": user_json(&user)})))
}

pub async fn guest(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<GuestBody>) -> ApiResult {
    if !state.allow_auth(&headers) { return Err(err(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")); }
    let name = b.name.unwrap_or_default().trim().to_string();
    let username = if name.chars().count() >= 2 && name.chars().count() <= 24 {
        if state.db.find_user_by_username(&name).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "db"))?.is_some() {
            format!("{name} {}", rand_hex(2))
        } else { name }
    } else {
        format!("مهمان {}", rand_hex(2))
    };
    let id = format!("g_{}", rand_hex(8));
    state.db.create_user(&id, &username, "", true).map_err(|e| {
        state.log_error("guest", &e, None);
        err(StatusCode::INTERNAL_SERVER_ERROR, "db")
    })?;
    let user = User { id, username, guest: true };
    let token = issue_session(&state, &headers, &user)?;
    Ok(Json(json!({"token": token, "user": user_json(&user)})))
}

pub async fn me(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = state.get_user(&headers, None).ok_or_else(unauthorized)?;
    Ok(Json(json!({"user": user_json(&user)})))
}

#[derive(Deserialize)]
pub struct LogoutBody {
    #[serde(default)]
    pub all_devices: bool,
}

pub async fn logout(State(state): State<Arc<AppState>>, headers: HeaderMap, body: Option<Json<LogoutBody>>) -> ApiResult {
    let token = AppState::bearer(&headers, None).ok_or_else(unauthorized)?;
    let user = state.db.get_session(&token).ok().flatten();
    if let Some(u) = &user {
        if body.as_ref().map(|b| b.all_devices).unwrap_or(false) {
            state.db.delete_user_sessions(&u.id);
            if u.guest {
                release_owned_country(&state, &u.id, &u.username, "guest_logout");
            }
        } else {
            state.db.delete_session(&token);
            if u.guest && !state.db.user_has_active_session(&u.id) {
                release_owned_country(&state, &u.id, &u.username, "guest_logout");
            }
        }
    } else {
        state.db.delete_session(&token);
    }
    Ok(Json(json!({"ok": true})))
}
