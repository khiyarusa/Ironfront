//! Shared-world read and pickup API.
use crate::app::{client_ip, country_of_user, err, unauthorized, ApiError, ApiResult, AppState};
use crate::model::*;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Instant;

pub async fn world_stats(State(state): State<Arc<AppState>>) -> Json<Value> {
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

pub async fn world_snapshot(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = state.get_user(&headers, None);
    let g = state.game.lock().unwrap();
    let viewer = user.as_ref().and_then(|u| country_of_user(&g.state, u));
    let view = g.state.snapshot(&state.world, viewer, viewer.is_none());
    Ok(Json(json!({"view": view})))
}

#[derive(Deserialize)]
pub struct PickBody {
    pub cid: Option<Cid>,
}

pub async fn pick_country(State(state): State<Arc<AppState>>, headers: HeaderMap, Json(b): Json<PickBody>) -> ApiResult {
    let user = state.get_user(&headers, None).ok_or_else(unauthorized)?;
    if let Some(ban) = state.db.active_ban(&user.id, &user.username) {
        if ban.kind == "ban" { return Err(err(StatusCode::FORBIDDEN, "banned")); }
    }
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
            None, Some(cid), 2,
        );
    }
    let log_seq = g.state.order_log.len() as u64 + 1;
    let log_tick = g.state.tick;
    let rec = OrderRecord {
        seq: log_seq, tick: log_tick, actor: cid,
        order: json!({"type":"_pick","user_id": user.id, "username": user.username}),
        ok: true, reason: None,
    };
    g.state.order_log.push(rec.clone());
    g.last_persist = Instant::now();
    let snap = g.state.clone();
    drop(g);
    state.db.log_order(&rec, Some(&user.id), &user.username, &client_ip(&headers));
    let tick = snap.tick;
    let _ = state.db.persist_world(&snap, tick, None);
    Ok(Json(json!({"ok": true, "cid": cid})))
}

pub async fn world_ranking(State(state): State<Arc<AppState>>) -> Json<Value> {
    let g = state.game.lock().unwrap();
    Json(json!({"tick": g.state.tick, "ranking": g.state.ranking()}))
}

pub async fn world_share(State(state): State<Arc<AppState>>) -> Json<Value> {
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

pub async fn world_audit(State(state): State<Arc<AppState>>) -> Json<Value> {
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

pub async fn world_profile(State(state): State<Arc<AppState>>, headers: HeaderMap) -> ApiResult {
    let user = state.get_user(&headers, None).ok_or_else(unauthorized)?;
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
pub struct ReplayQuery { pub verify: Option<u8> }

pub async fn world_replay(State(state): State<Arc<AppState>>, Query(q): Query<ReplayQuery>) -> Json<Value> {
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
            }
            Err(e) => { out["replay_error"] = json!(e); }
        }
    }
    Json(out)
}

/// Lazy tile endpoint for the world map: `/api/world/tiles/{meta|lod0|lod1|lod2|graph|seas|points|roads|rails}`.
/// Serves pre-cut regional tiles from `/world/tiles/` when present, with an ETag-friendly
/// response so weak phones only cache regions they have actually seen.
pub async fn world_tiles(State(state): State<Arc<AppState>>, Path(layer): Path<String>, Query(q): Query<std::collections::HashMap<String, String>>) -> ApiResult {
    let dir = crate::world::resolve_world_dir();
    let tile = q.get("tile").map(|v| v.as_str()).unwrap_or("");
    if !tile.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') || tile.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "tile_required"));
    }
    let file = dir.join("tiles").join(format!("{layer}_{tile}.json"));
    if !file.exists() {
        return Err(err(StatusCode::NOT_FOUND, "tile_not_found"));
    }
    let bytes = std::fs::read(&file).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "tile_read"))?;
    let name = state.world.meta.version.clone();
    let _ = name;
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "tile_parse"))?;
    Ok(Json(value))
}
