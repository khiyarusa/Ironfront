//! WebSocket realtime loop: authoritative orders, deltas, and full order audit log.
use crate::app::{client_ip, country_of_user, rand_hex, AppState, SharedWorld, User};
use crate::model::*;
use crate::view::diff_views;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::response::Response;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
pub struct WsQuery {
    pub token: Option<String>,
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    Query(q): Query<WsQuery>,
    headers: HeaderMap,
) -> Response {
    let user = state.get_user(&headers, q.token.as_deref());
    ws.on_upgrade(move |socket| ws_loop(socket, state, user, client_ip(&headers)))
}

async fn ws_send(socket: &mut WebSocket, v: &Value) -> bool {
    socket.send(Message::Text(v.to_string())).await.is_ok()
}

struct WsGuard(Arc<AppState>);
impl Drop for WsGuard {
    fn drop(&mut self) { self.0.ws_connections.fetch_sub(1, Ordering::Relaxed); }
}

async fn ws_loop(mut socket: WebSocket, state: Arc<AppState>, user: Option<User>, ip: String) {
    state.ws_connections.fetch_add(1, Ordering::Relaxed);
    let _guard = WsGuard(state.clone());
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
                                let order: Result<Order, _> = serde_json::from_value(order_val.clone());
                                let moderation_err = user.as_ref().and_then(|u| {
                                    state.db.active_ban(&u.id, &u.username).and_then(|b| {
                                        if b.kind == "ban" { Some("banned") }
                                        else if b.kind == "mute" && order_type == "chat" { Some("muted") }
                                        else { None }
                                    })
                                });
                                let mut log_ctx: Option<(Option<String>, String, Option<i64>, u64)> = None;
                                let mut ack_ok = false;
                                let mut ack_err: Option<String> = None;
                                let mut ack_result: Option<String> = None;
                                let resp = match (&user, moderation_err, order) {
                                    (None, _, _) => { ack_err = Some("login_first".into()); json!({"type":"ack","ok":false,"error":"login_first"}) }
                                    (Some(u), Some(e), _) => {
                                        ack_err = Some(e.to_string());
                                        log_ctx = Some((Some(u.id.clone()), u.username.clone(), None, 0));
                                        json!({"type":"ack","ok":false,"error":e})
                                    }
                                    (Some(u), None, Ok(o)) => {
                                        let order_type_clone = order_type.clone();
                                        let outcome = {
                                            let mut g = state.game.lock().unwrap();
                                            let tick = g.state.tick;
                                            match country_of_user(&g.state, u) {
                                                None => { log_ctx = Some((Some(u.id.clone()), u.username.clone(), None, tick)); None }
                                                Some(cid) => {
                                                    let res = g.state.apply_order(&state.world, cid, o);
                                                    g.last_persist = Instant::now();
                                                    log_ctx = Some((Some(u.id.clone()), u.username.clone(), Some(cid as i64), tick));
                                                    Some((cid, res))
                                                }
                                            }
                                        };
                                        match outcome {
                                            None => { ack_err = Some("pick_country_first".into()); json!({"type":"ack","ok":false,"error":"pick_country_first"}) }
                                            Some((_cid, Ok(v))) => {
                                                ack_ok = true;
                                                ack_result = Some(v.clone());
                                                json!({"type":"ack","ok":true,"result":v})
                                            }
                                            Some((_cid, Err(e))) => {
                                                ack_err = Some(e.clone());
                                                json!({"type":"ack","ok":false,"error":e})
                                            }
                                        }
                                    }
                                    (Some(u), None, Err(_e)) => {
                                        ack_err = Some("bad_order".into());
                                        log_ctx = Some((Some(u.id.clone()), u.username.clone(), None, 0));
                                        json!({"type":"ack","ok":false,"error":"bad_order"})
                                    }
                                };
                                let tick = log_ctx.as_ref().map(|x| x.3).unwrap_or(0);
                                state.db.log_order_direct(
                                    log_ctx.as_ref().and_then(|x| x.0.as_deref()),
                                    log_ctx.as_ref().map(|x| x.1.as_str()).unwrap_or(""),
                                    log_ctx.as_ref().and_then(|x| x.2),
                                    &order_type, &order_val.to_string(), ack_ok,
                                    ack_err.as_deref(), ack_result.as_deref(), &ip, tick,
                                );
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
