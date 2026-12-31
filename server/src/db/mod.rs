//! MySQL/MariaDB data layer for Ironfront v2.
//! Connection comes only from the environment (`IRONFRONT_DB_URL`), schema is
//! versioned in `server/migrations`, and all statements are standard MySQL SQL.
use crate::model::{CountryState, GameState, OrderRecord, ProvinceState, Unit};
use crate::world::World;
use mysql::prelude::*;
use mysql::{Opts, Params, Pool, Value};
use serde::{Deserialize, Serialize};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

pub fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DbConfig {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
    pub database: String,
    pub url: String,
}

impl DbConfig {
    pub fn from_env() -> Result<Self, String> {
        let url = std::env::var("IRONFRONT_DB_URL")
            .map_err(|_| "IRONFRONT_DB_URL is required (mysql://user:pass@host:port/database)".to_string())?;
        Self::parse_url(&url)
    }

    pub fn parse_url(url: &str) -> Result<Self, String> {
        let rest = url.strip_prefix("mysql://").ok_or("IRONFRONT_DB_URL must start with mysql://")?;
        let (auth, hostdb) = rest.rsplit_once('@').ok_or("IRONFRONT_DB_URL missing user@host")?;
        let (user, password) = auth.split_once(':').unwrap_or((auth, ""));
        let (hostport, database) = hostdb.split_once('/').ok_or("IRONFRONT_DB_URL missing /database")?;
        let database = database.split('?').next().unwrap_or(database).to_string();
        let (host, port) = hostport.split_once(':').unwrap_or((hostport, "3306"));
        let port = port.parse::<u16>().unwrap_or(3306);
        if database.is_empty() || host.is_empty() { return Err("IRONFRONT_DB_URL invalid host/database".into()); }
        Ok(Self {
            host: host.to_string(), port, user: percent_decode(user),
            password: percent_decode(password), database, url: url.to_string(),
        })
    }
}

fn percent_decode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(v as char); i += 3; continue; }
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionUser {
    pub id: String,
    pub username: String,
    pub guest: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AdminUser {
    pub id: String,
    pub username: String,
    pub role: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BanInfo {
    pub kind: String,
    pub reason: String,
    pub expires_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditEntry {
    pub admin_id: String,
    pub admin_username: String,
    pub role: String,
    pub action: String,
    pub target: String,
    pub reason: String,
    pub before_json: Option<String>,
    pub after_json: Option<String>,
    pub ip: String,
    pub ok: bool,
    pub error: Option<String>,
}

pub struct Db {
    pub pool: Pool,
    pub config: DbConfig,
}

#[derive(Clone, Debug, Serialize)]
pub struct PersistStats {
    pub ms: f64,
    pub provinces: usize,
    pub countries: usize,
    pub units: usize,
}

impl Db {
    pub fn connect() -> Result<Self, String> {
        let config = DbConfig::from_env()?;
        let opts = Opts::from_url(&config.url).map_err(|e| format!("db url: {e}"))?;
        let pool = Pool::new(opts).map_err(|e| format!("db connect: {e}"))?;
        let db = Self { pool, config };
        db.migrate()?;
        Ok(db)
    }

    pub fn migrate(&self) -> Result<(), String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        conn.query_drop(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
               version INT NOT NULL PRIMARY KEY,
               name VARCHAR(120) NOT NULL,
               applied_at BIGINT NOT NULL
             ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ).map_err(|e| format!("migration table: {e}"))?;
        let migrations: [(i32, &str, &str); 3] = [
            (1, "001_core", include_str!("../../migrations/001_core.sql")),
            (2, "002_monitoring", include_str!("../../migrations/002_monitoring.sql")),
            (3, "003_widen_building_counts", include_str!("../../migrations/003_widen_building_counts.sql")),
        ];
        for (version, name, sql) in migrations {
            let applied: Option<i32> = conn
                .exec_first("SELECT version FROM schema_migrations WHERE version=?", (version,))
                .map_err(|e| e.to_string())?;
            if applied.is_some() { continue; }
            for stmt in split_sql(sql) {
                conn.query_drop(&stmt).map_err(|e| format!("migration {name} failed: {e}"))?;
            }
            conn.exec_drop(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (version, name, now_secs()),
            ).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn ping(&self) -> (bool, f64) {
        let t = Instant::now();
        match self.pool.get_conn() {
            Ok(mut c) => match c.query_drop("SELECT 1") {
                Ok(_) => (true, t.elapsed().as_secs_f64() * 1000.0),
                Err(_) => (false, t.elapsed().as_secs_f64() * 1000.0),
            },
            Err(_) => (false, t.elapsed().as_secs_f64() * 1000.0),
        }
    }

    // ---------- Users & sessions ----------
    pub fn find_user_by_username(&self, username: &str) -> Result<Option<(String, String, bool)>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        conn.exec_first("SELECT id, pass_hash, guest FROM users WHERE username=? LIMIT 1", (username,))
            .map(|r| r.map(|(id, hash, guest): (String, String, i8)| (id, hash, guest != 0)))
            .map_err(|e| e.to_string())
    }

    pub fn get_user(&self, id: &str) -> Result<Option<SessionUser>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        conn.exec_first("SELECT id, username, guest FROM users WHERE id=? LIMIT 1", (id,))
            .map(|r| r.map(|(id, username, guest): (String, String, i8)| SessionUser { id, username, guest: guest != 0 }))
            .map_err(|e| e.to_string())
    }

    pub fn create_user(&self, id: &str, username: &str, pass_hash: &str, guest: bool) -> Result<(), String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        conn.exec_drop(
            "INSERT INTO users (id, username, pass_hash, guest, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
            (id, username, pass_hash, if guest { 1 } else { 0 }, now, now),
        ).map_err(|e| {
            if e.to_string().contains("Duplicate") { "username_taken".to_string() } else { e.to_string() }
        })
    }

    pub fn touch_user(&self, id: &str) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop("UPDATE users SET last_seen_at=? WHERE id=?", (now_secs(), id));
        }
    }

    pub fn create_session(&self, token: &str, user_id: &str, ttl_secs: u64, ip: &str, ua: &str) -> Result<(), String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        conn.exec_drop(
            "INSERT INTO sessions (token, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)",
            (token, user_id, now, now + ttl_secs, ip, ua.chars().take(255).collect::<String>()),
        ).map_err(|e| e.to_string())
    }

    pub fn get_session(&self, token: &str) -> Result<Option<SessionUser>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        let row: Option<(String, String, i8, u64)> = conn.exec_first(
            "SELECT u.id, u.username, u.guest, s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? LIMIT 1",
            (token,),
        ).map_err(|e| e.to_string())?;
        let Some((id, username, guest, expires_at)) = row else { return Ok(None); };
        if expires_at < now {
            let _ = conn.exec_drop("DELETE FROM sessions WHERE token=?", (token,));
            return Ok(None);
        }
        // Sliding renewal: active sessions stay alive for 30 days.
        if expires_at < now + 15 * 86400 {
            let _ = conn.exec_drop("UPDATE sessions SET expires_at=? WHERE token=?", (now + 30 * 86400, token));
        }
        let _ = conn.exec_drop("UPDATE users SET last_seen_at=? WHERE id=?", (now, id.clone()));
        Ok(Some(SessionUser { id, username, guest: guest != 0 }))
    }

    pub fn delete_session(&self, token: &str) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop("DELETE FROM sessions WHERE token=?", (token,));
        }
    }

    pub fn delete_user_sessions(&self, user_id: &str) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop("DELETE FROM sessions WHERE user_id=?", (user_id,));
        }
    }

    pub fn active_session_count(&self) -> i64 {
        let mut conn = match self.pool.get_conn() { Ok(c) => c, Err(_) => return 0 };
        conn.exec_first::<i64, _, _>("SELECT COUNT(*) FROM sessions WHERE expires_at>=?", (now_secs(),)).ok().flatten().unwrap_or(0)
    }

    /// Whether a user record exists and is a guest account.
    pub fn user_is_guest(&self, user_id: &str) -> Option<bool> {
        let mut conn = self.pool.get_conn().ok()?;
        conn.exec_first::<i8, _, _>("SELECT guest FROM users WHERE id=? LIMIT 1", (user_id,))
            .ok().flatten().map(|g| g != 0)
    }

    pub fn user_has_active_session(&self, user_id: &str) -> bool {
        let Ok(mut conn) = self.pool.get_conn() else { return false };
        conn.exec_first::<i64, _, _>(
            "SELECT COUNT(*) FROM sessions WHERE user_id=? AND expires_at>=?", (user_id, now_secs()),
        ).ok().flatten().unwrap_or(0) > 0
    }

    /// Guest-owned countries whose guest account has not been seen for a while are
    /// returned to AI so a shared world never keeps a country locked forever by an
    /// abandoned guest session.
    pub fn stale_guest_countries(&self, older_than_secs: u64) -> Vec<i64> {
        let Ok(mut conn) = self.pool.get_conn() else { return vec![] };
        let cutoff = now_secs().saturating_sub(older_than_secs);
        conn.exec::<i64, _, _>(
            "SELECT c.cid FROM countries c JOIN users u ON u.id=c.user_id WHERE u.guest=1 AND c.user_id IS NOT NULL AND u.last_seen_at < ?",
            (cutoff,),
        ).unwrap_or_default()
    }

    // ---------- Bans / mutes (persistent) ----------
    pub fn active_ban(&self, user_id: &str, username: &str) -> Option<BanInfo> {
        let mut conn = self.pool.get_conn().ok()?;
        let now = now_secs();
        let row: Option<(String, String, Option<u64>)> = conn.exec_first(
            "SELECT kind, reason, expires_at FROM bans WHERE active=1 AND (user_id=? OR username=?) AND (expires_at IS NULL OR expires_at>?) ORDER BY FIELD(kind,'ban','mute') LIMIT 1",
            (user_id, username, now),
        ).ok().flatten();
        row.map(|(kind, reason, expires_at)| BanInfo { kind, reason, expires_at })
    }

    pub fn add_ban(&self, user_id: Option<&str>, username: &str, kind: &str, reason: &str, duration_secs: Option<u64>, created_by: &str) -> Result<i64, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        let expires = duration_secs.map(|d| now + d);
        conn.exec_drop(
            "UPDATE bans SET active=0 WHERE active=1 AND (username=? OR user_id=?) AND kind=?",
            (username, user_id, kind),
        ).map_err(|e| e.to_string())?;
        conn.exec_drop(
            "INSERT INTO bans (user_id, username, kind, reason, created_at, expires_at, active, created_by) VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
            (user_id, username, kind, reason, now, expires, created_by),
        ).map_err(|e| e.to_string())?;
        Ok(conn.last_insert_id() as i64)
    }

    pub fn lift_ban(&self, username: &str, kind: &str) -> Result<u64, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        conn.exec_drop("UPDATE bans SET active=0 WHERE username=? AND kind=? AND active=1", (username, kind))
            .map_err(|e| e.to_string())?;
        Ok(conn.affected_rows())
    }

    pub fn list_bans(&self, active_only: bool) -> Result<Vec<serde_json::Value>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let sql = if active_only {
            "SELECT id, user_id, username, kind, reason, created_at, expires_at, active, created_by FROM bans WHERE active=1 ORDER BY id DESC LIMIT 200"
        } else {
            "SELECT id, user_id, username, kind, reason, created_at, expires_at, active, created_by FROM bans ORDER BY id DESC LIMIT 200"
        };
        let rows: Vec<(i64, Option<String>, String, String, String, u64, Option<u64>, i8, String)> = conn.query(sql).map_err(|e| e.to_string())?;
        Ok(rows.into_iter().map(|(id, user_id, username, kind, reason, created_at, expires_at, active, created_by)| {
            serde_json::json!({"id": id, "user_id": user_id, "username": username, "kind": kind, "reason": reason,
                "created_at": created_at, "expires_at": expires_at, "active": active != 0, "created_by": created_by})
        }).collect())
    }

    // ---------- Logs ----------
    pub fn log_order(&self, rec: &OrderRecord, user_id: Option<&str>, username: &str, ip: &str) {
        let Ok(mut conn) = self.pool.get_conn() else { return };
        let order_type = rec.order.get("type").and_then(|v| v.as_str()).unwrap_or("unknown");
        let _ = conn.exec_drop(
            "INSERT INTO orders_log (ts, tick, user_id, username, cid, order_type, order_json, ok, error, result_json, ip, seq)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                now_secs(), rec.tick, user_id, username, rec.actor as i64, order_type,
                rec.order.to_string(), if rec.ok { 1 } else { 0 }, rec.reason.clone(), None::<String>, ip, rec.seq,
            ),
        );
    }

    pub fn log_order_direct(&self, user_id: Option<&str>, username: &str, cid: Option<i64>, order_type: &str, order_json: &str, ok: bool, error: Option<&str>, result_json: Option<&str>, ip: &str, tick: u64) {
        let Ok(mut conn) = self.pool.get_conn() else { return };
        let _ = conn.exec_drop(
            "INSERT INTO orders_log (ts, tick, user_id, username, cid, order_type, order_json, ok, error, result_json, ip)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (now_secs(), tick, user_id, username, cid, order_type, order_json, if ok { 1 } else { 0 }, error, result_json, ip),
        );
    }

    pub fn audit(&self, e: &AuditEntry) {
        let Ok(mut conn) = self.pool.get_conn() else { return };
        let _ = conn.exec_drop(
            "INSERT INTO admin_audit (ts, admin_id, admin_username, role, action, target, reason, before_json, after_json, ip, ok, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (now_secs(), &e.admin_id, &e.admin_username, &e.role, &e.action, &e.target, &e.reason,
             e.before_json.clone(), e.after_json.clone(), &e.ip, if e.ok { 1 } else { 0 }, e.error.clone()),
        );
    }

    pub fn record_error(&self, level: &str, source: &str, message: &str, meta: Option<&str>) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop(
                "INSERT INTO error_log (ts, level, source, message, meta_json) VALUES (?, ?, ?, ?, ?)",
                (now_secs(), level, source, message.chars().take(1000).collect::<String>(), meta),
            );
        }
    }

    pub fn record_metrics(&self, tick: u64, players_online: i64, ws_connections: i64, tick_ms: f64, db_ms: f64, persist_ms: f64, memory_mb: f64, errors: i64) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop(
                "INSERT INTO system_metrics (ts, tick, players_online, ws_connections, tick_ms_avg, db_ms_avg, persist_ms, memory_mb, error_count)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (now_secs(), tick, players_online, ws_connections, tick_ms, db_ms, persist_ms, memory_mb, errors),
            );
        }
    }

    pub fn notify(&self, user_id: Option<&str>, cid: Option<i64>, kind: &str, fa: &str, en: &str) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop(
                "INSERT INTO notifications (ts, user_id, cid, kind, text_fa, text_en) VALUES (?, ?, ?, ?, ?, ?)",
                (now_secs(), user_id, cid, kind, fa, en),
            );
        }
    }

    // ---------- Admin auth ----------
    pub fn bootstrap_admin(&self, username: &str, pass_hash: &str) -> Result<(), String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let count: i64 = conn.query_first("SELECT COUNT(*) FROM admins").ok().flatten().unwrap_or(0);
        if count == 0 {
            conn.exec_drop(
                "INSERT INTO admins (id, username, pass_hash, role, active, created_at) VALUES (?, ?, ?, 'owner', 1, ?)",
                (format!("a_{}", &sha_hex(username)[..12]), username, pass_hash, now_secs()),
            ).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn find_admin(&self, username: &str) -> Result<Option<(String, String, String, bool)>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        conn.exec_first("SELECT id, pass_hash, role, active FROM admins WHERE username=? LIMIT 1", (username,))
            .map(|r| r.map(|(id, hash, role, active): (String, String, String, i8)| (id, hash, role, active != 0)))
            .map_err(|e| e.to_string())
    }

    pub fn create_admin_session(&self, token: &str, admin_id: &str, ttl_secs: u64, ip: &str) -> Result<(), String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        conn.exec_drop(
            "INSERT INTO admin_sessions (token, admin_id, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)",
            (token, admin_id, now, now + ttl_secs, ip),
        ).map_err(|e| e.to_string())?;
        let _ = conn.exec_drop("UPDATE admins SET last_login_at=? WHERE id=?", (now, admin_id));
        Ok(())
    }

    pub fn get_admin_session(&self, token: &str) -> Result<Option<AdminUser>, String> {
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        let row: Option<(String, String, String, i8, u64)> = conn.exec_first(
            "SELECT a.id, a.username, a.role, a.active, s.expires_at FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token=? LIMIT 1",
            (token,),
        ).map_err(|e| e.to_string())?;
        let Some((id, username, role, active, expires)) = row else { return Ok(None); };
        if expires < now || active == 0 {
            let _ = conn.exec_drop("DELETE FROM admin_sessions WHERE token=?", (token,));
            return Ok(None);
        }
        Ok(Some(AdminUser { id, username, role, active: active != 0 }))
    }

    pub fn delete_admin_session(&self, token: &str) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let _ = conn.exec_drop("DELETE FROM admin_sessions WHERE token=?", (token,));
        }
    }


    pub fn ensure_active_season(&self, name: &str, now: u64) {
        if let Ok(mut conn) = self.pool.get_conn() {
            let active: Option<i32> = conn.query_first("SELECT id FROM seasons WHERE state='active' ORDER BY id DESC LIMIT 1").ok().flatten();
            if active.is_none() {
                let next: i32 = conn.query_first("SELECT COALESCE(MAX(id),0)+1 FROM seasons").ok().flatten().unwrap_or(1);
                let _ = conn.exec_drop(
                    "INSERT INTO seasons (id, name, started_at, ends_at, state) VALUES (?, ?, ?, ?, 'active')",
                    (next, name, now, now + 30 * 86400),
                );
            }
        }
    }

    pub fn current_season(&self) -> Option<serde_json::Value> {
        let mut conn = self.pool.get_conn().ok()?;
        let row: Option<(i32, String, u64, Option<u64>, Option<u64>, String, Option<i64>, String, f64)> = conn.exec_first(
            "SELECT id,name,started_at,ends_at,ended_at,state,winner_cid,winner_name,top_score FROM seasons WHERE state='active' ORDER BY id DESC LIMIT 1",
            (),
        ).ok().flatten();
        row.map(|(id, name, started_at, ends_at, ended_at, state, winner_cid, winner_name, top_score)| serde_json::json!({
            "id": id, "name": name, "started_at": started_at, "ends_at": ends_at, "ended_at": ended_at,
            "state": state, "winner_cid": winner_cid, "winner_name": winner_name, "top_score": top_score
        }))
    }

    pub fn season_history(&self) -> Vec<serde_json::Value> {
        let Ok(mut conn) = self.pool.get_conn() else { return vec![] };
        let rows: Vec<(i32, String, u64, Option<u64>, String, String, f64)> = conn.query(
            "SELECT id,name,started_at,ended_at,state,winner_name,top_score FROM seasons ORDER BY id DESC LIMIT 20"
        ).unwrap_or_default();
        rows.into_iter().map(|(id, name, started_at, ended_at, state, winner_name, top_score)| serde_json::json!({
            "id": id, "name": name, "started_at": started_at, "ended_at": ended_at, "state": state,
            "winner_name": winner_name, "top_score": top_score
        })).collect()
    }

    // ---------- World snapshot + normalized tables ----------
    pub fn load_world(&self, world: &World) -> Option<GameState> {
        let mut conn = self.pool.get_conn().ok()?;
        let raw: String = conn.query_first("SELECT state_json FROM world_state WHERE id=1").ok()??;
        let st: GameState = serde_json::from_str(&raw).ok()?;
        if st.provinces.len() != world.meta.provinces.len() || st.countries.len() != world.meta.countries.len() {
            return None;
        }
        Some(st)
    }

    pub fn persist_world(&self, st: &GameState, now_tick: u64, seed_tick: Option<u64>) -> Result<PersistStats, String> {
        let t0 = Instant::now();
        let json = serde_json::to_string(st).map_err(|e| e.to_string())?;
        let mut conn = self.pool.get_conn().map_err(|e| e.to_string())?;
        let now = now_secs();
        // One transaction keeps the snapshot and normalized tables consistent even if a write fails midway.
        conn.query_drop("START TRANSACTION").map_err(|e| format!("begin: {e}"))?;
        let result = (|| -> Result<(), String> {
            conn.exec_drop(
                "INSERT INTO world_state (id, state_json, updated_at, tick) VALUES (1, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE state_json=VALUES(state_json), updated_at=VALUES(updated_at), tick=VALUES(tick)",
                (&json, now, now_tick),
            ).map_err(|e| format!("world_state: {e}"))?;

            // Countries: bulk upsert in one multi-row statement (258 rows).
            persist_countries(&mut conn, &st.countries, now)?;
            persist_provinces(&mut conn, &st.provinces, now)?;
            persist_units(&mut conn, st, now)?;
            persist_diplomacy(&mut conn, st, now_tick)?;
            persist_events_chat(&mut conn, st, now, seed_tick.unwrap_or(0))?;
            Ok(())
        })();
        match result {
            Ok(()) => { conn.query_drop("COMMIT").map_err(|e| format!("commit: {e}"))?; }
            Err(e) => { let _ = conn.query_drop("ROLLBACK"); return Err(e); }
        }

        Ok(PersistStats {
            ms: t0.elapsed().as_secs_f64() * 1000.0,
            provinces: st.provinces.len(),
            countries: st.countries.len(),
            units: st.units.len(),
        })
    }
}

fn placeholders(rows: usize, cols: usize) -> String {
    let mut s = String::new();
    for r in 0..rows {
        if r > 0 { s.push(','); }
        s.push('(');
        for c in 0..cols {
            if c > 0 { s.push(','); }
            s.push('?');
        }
        s.push(')');
    }
    s
}

fn persist_countries(conn: &mut mysql::PooledConn, countries: &[CountryState], now: u64) -> Result<(), String> {
    const CHUNK: usize = 100;
    for chunk in countries.chunks(CHUNK) {
        let sql = format!(
            "INSERT INTO countries (cid,alive,is_ai,user_id,username,money,oil,food,manpower,score,ai_personality,tech_industry,tech_arms,tech_logistics,war_weariness,refugees,last_active_tick,nukes,war_economy,capitals_taken,battles_won,updated_at) VALUES {} ON DUPLICATE KEY UPDATE alive=VALUES(alive),is_ai=VALUES(is_ai),user_id=VALUES(user_id),username=VALUES(username),money=VALUES(money),oil=VALUES(oil),food=VALUES(food),manpower=VALUES(manpower),score=VALUES(score),ai_personality=VALUES(ai_personality),tech_industry=VALUES(tech_industry),tech_arms=VALUES(tech_arms),tech_logistics=VALUES(tech_logistics),war_weariness=VALUES(war_weariness),refugees=VALUES(refugees),last_active_tick=VALUES(last_active_tick),nukes=VALUES(nukes),war_economy=VALUES(war_economy),capitals_taken=VALUES(capitals_taken),battles_won=VALUES(battles_won),updated_at=VALUES(updated_at)",
            placeholders(chunk.len(), 22)
        );
        let mut params: Vec<Value> = Vec::with_capacity(chunk.len() * 22);
        for c in chunk {
            params.push((c.cid as i64).into());
            params.push((c.alive as i8).into());
            params.push((c.is_ai as i8).into());
            params.push(opt_str(&c.user_id));
            params.push(opt_str(&c.username));
            params.push(c.money.into());
            params.push(c.oil.into());
            params.push(c.food.into());
            params.push(c.manpower.into());
            params.push(c.score.into());
            params.push(c.ai_personality.clone().into());
            params.push((c.tech_industry as i64).into());
            params.push((c.tech_arms as i64).into());
            params.push((c.tech_logistics as i64).into());
            params.push(c.war_weariness.into());
            params.push(c.refugees.into());
            params.push((c.last_active_tick as i64).into());
            params.push((c.nukes as i64).into());
            params.push((c.war_economy as i8).into());
            params.push((c.capitals_taken as i64).into());
            params.push((c.battles_won as i64).into());
            params.push((now as i64).into());
        }
        conn.exec_drop(sql, Params::Positional(params)).map_err(|e| format!("countries: {e}"))?;
    }
    Ok(())
}

fn opt_str(s: &Option<String>) -> Value {
    match s { Some(v) => v.clone().into(), None => Value::NULL }
}

fn persist_provinces(conn: &mut mysql::PooledConn, provinces: &[ProvinceState], now: u64) -> Result<(), String> {
    const CHUNK: usize = 150;
    for (base, chunk) in provinces.chunks(CHUNK).enumerate() {
        let base_idx = base * CHUNK;
        let sql = format!(
            "INSERT INTO provinces (pid,owner,controller,control,resistance,infra,defense,industry,fort,factory,farm,refinery,port,airbase,airdefense,recruitment,supply,collaboration,weather,demilitarized,devastated,highway,railway,bridge,canal,shipyard,updated_at) VALUES {} ON DUPLICATE KEY UPDATE owner=VALUES(owner),controller=VALUES(controller),control=VALUES(control),resistance=VALUES(resistance),infra=VALUES(infra),defense=VALUES(defense),industry=VALUES(industry),fort=VALUES(fort),factory=VALUES(factory),farm=VALUES(farm),refinery=VALUES(refinery),port=VALUES(port),airbase=VALUES(airbase),airdefense=VALUES(airdefense),recruitment=VALUES(recruitment),supply=VALUES(supply),collaboration=VALUES(collaboration),weather=VALUES(weather),demilitarized=VALUES(demilitarized),devastated=VALUES(devastated),highway=VALUES(highway),railway=VALUES(railway),bridge=VALUES(bridge),canal=VALUES(canal),shipyard=VALUES(shipyard),updated_at=VALUES(updated_at)",
            placeholders(chunk.len(), 27)
        );
        let mut params: Vec<Value> = Vec::with_capacity(chunk.len() * 27);
        for (i, p) in chunk.iter().enumerate() {
            let pid = (base_idx + i) as i64;
            params.push(pid.into());
            params.push((p.owner as i64).into());
            params.push((p.controller as i64).into());
            params.push(p.control.into());
            params.push(p.resistance.into());
            params.push(p.infra.into());
            params.push(p.defense.into());
            params.push(p.industry.into());
            params.push((p.fort as i64).into());
            params.push((p.factory as i64).into());
            params.push((p.farm as i64).into());
            params.push((p.refinery as i64).into());
            params.push((p.port as i64).into());
            params.push((p.airbase as i64).into());
            params.push((p.airdefense as i64).into());
            params.push((p.recruitment as i64).into());
            params.push(p.supply.into());
            params.push(p.collaboration.into());
            params.push(p.weather.clone().into());
            params.push((p.demilitarized as i8).into());
            params.push((p.devastated as i8).into());
            params.push((p.highway as i64).into());
            params.push((p.railway as i64).into());
            params.push((p.bridge as i64).into());
            params.push((p.canal as i64).into());
            params.push((p.shipyard as i64).into());
            params.push((now as i64).into());
        }
        conn.exec_drop(sql, Params::Positional(params)).map_err(|e| format!("provinces: {e}"))?;
    }
    Ok(())
}

fn persist_units(conn: &mut mysql::PooledConn, st: &GameState, now: u64) -> Result<(), String> {
    conn.query_drop("DELETE FROM units").map_err(|e| e.to_string())?;
    let units: Vec<&Unit> = st.units.values().collect();
    const CHUNK: usize = 100;
    for chunk in units.chunks(CHUNK) {
        let sql = format!(
            "INSERT INTO units (id,owner,kind,strength,morale,supply,location,route_json,route_idx,progress,state,target,stance,mission,xp,general,created_tick,updated_at) VALUES {}",
            placeholders(chunk.len(), 18)
        );
        let mut params: Vec<Value> = Vec::with_capacity(chunk.len() * 18);
        for u in chunk {
            params.push((u.id as i64).into());
            params.push((u.owner as i64).into());
            params.push(format!("{:?}", u.kind).to_lowercase().into());
            params.push(u.strength.into());
            params.push(u.morale.into());
            params.push(u.supply.into());
            params.push((u.location as i64).into());
            params.push(serde_json::to_string(&u.route).unwrap_or_else(|_| "[]".into()).into());
            params.push((u.route_idx as i64).into());
            params.push(u.progress.into());
            params.push(format!("{:?}", u.state).to_lowercase().into());
            params.push(match u.target { Some(t) => (t as i64).into(), None => Value::NULL });
            params.push(u.stance.clone().into());
            params.push(match &u.mission { Some(m) => m.clone().into(), None => Value::NULL });
            params.push(u.xp.into());
            params.push(u.general.clone().into());
            params.push((u.created_tick as i64).into());
            params.push((now as i64).into());
        }
        conn.exec_drop(sql, Params::Positional(params)).map_err(|e| format!("units: {e}"))?;
    }
    Ok(())
}

fn persist_diplomacy(conn: &mut mysql::PooledConn, st: &GameState, now_tick: u64) -> Result<(), String> {
    conn.query_drop("DELETE FROM wars").map_err(|e| e.to_string())?;
    conn.query_drop("DELETE FROM alliances").map_err(|e| e.to_string())?;
    if !st.wars.is_empty() {
        let pairs: Vec<(i64, i64, i64)> = st.wars.iter().map(|(a, b)| (*a as i64, *b as i64, now_tick as i64)).collect();
        conn.exec_batch("INSERT INTO wars (a,b,started_tick,active) VALUES (?,?,?,1)", pairs).map_err(|e| e.to_string())?;
    }
    if !st.alliances.is_empty() {
        let pairs: Vec<(i64, i64, i64)> = st.alliances.iter().map(|(a, b)| (*a as i64, *b as i64, now_tick as i64)).collect();
        conn.exec_batch("INSERT INTO alliances (a,b,since_tick,active) VALUES (?,?,?,1)", pairs).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn persist_events_chat(conn: &mut mysql::PooledConn, st: &GameState, now: u64, _seed_tick: u64) -> Result<(), String> {
    if !st.events.is_empty() {
        for e in &st.events {
            let _ = conn.exec_drop(
                "INSERT IGNORE INTO events (id, ts, tick, kind, text_fa, text_en, pid, cid, severity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (e.id as i64, now, e.tick as i64, &e.kind, &e.text_fa, &e.text_en,
                 e.pid.map(|v| v as i64), e.cid.map(|v| v as i64), e.severity as i64),
            );
        }
    }
    if !st.chat.is_empty() {
        let recent = if st.chat.len() > 200 { &st.chat[st.chat.len() - 200..] } else { &st.chat[..] };
        for m in recent {
            let _ = conn.exec_drop(
                "INSERT IGNORE INTO chat (id, ts, tick, from_cid, channel, to_cid, text, flagged) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
                (m.id as i64, now, m.tick as i64, m.from as i64, &m.channel, m.to.map(|v| v as i64), &m.text),
            );
        }
    }
    Ok(())
}

pub fn split_sql(sql: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for line in sql.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("--") || trimmed.is_empty() { continue; }
        cur.push_str(line);
        cur.push('\n');
        if trimmed.ends_with(';') {
            let stmt = cur.trim().trim_end_matches(';').trim().to_string();
            if !stmt.is_empty() { out.push(stmt); }
            cur.clear();
        }
    }
    if !cur.trim().is_empty() { out.push(cur.trim().to_string()); }
    out
}

pub fn sha_hex(s: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    hex::encode(h.finalize())
}

// Test-only helper exposed to migration integration tests.
pub fn count_table(db: &Db, table: &str) -> i64 {
    let allowed = ["users", "sessions", "countries", "provinces", "units", "wars", "orders_log", "chat", "events", "alliances", "seasons", "admin_audit", "bans", "notifications"];
    if !allowed.contains(&table) { return 0; }
    let Ok(mut conn) = db.pool.get_conn() else { return 0 };
    conn.query_first(format!("SELECT COUNT(*) FROM {table}")).ok().flatten().unwrap_or(0)
}
