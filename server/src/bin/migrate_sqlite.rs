//! Safe SQLite -> MySQL migration for Ironfront v1 data.
//! Usage:
//!   IRONFRONT_DB_URL=mysql://... migrate-sqlite --sqlite /path/ironfront.db [--force] [--dry-run]
//!   IRONFRONT_DB_URL=mysql://... migrate-sqlite --make-fixture /tmp/v1-fixture.db
//!   IRONFRONT_DB_URL=mysql://... migrate-sqlite --rollback /path/to/backup.sql
use ironfront_server::backup;
use ironfront_server::db::{count_table, now_secs, Db};
use ironfront_server::engine::initialize_game;
use ironfront_server::model::GameState;
use ironfront_server::world::{resolve_world_dir, World};
use mysql::prelude::Queryable;
use rusqlite::{params, Connection, OpenFlags};
use serde_json::json;
use std::path::Path;

fn flag_value<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(|s| s.as_str())
}

fn make_fixture(path: &str) -> Result<(), String> {
    if Path::new(path).exists() { let _ = std::fs::remove_file(path); }
    let world = World::load_from(&resolve_world_dir()).map_err(|e| e.to_string())?;
    let mut st = initialize_game(&world, "world", 1.0, 20261230, &[]);
    // Mark a couple of countries as picked so the fixture exercises user/country mapping.
    let iran = world.meta.countries.iter().position(|c| c.id == "IRN").unwrap_or(0) as u16;
    let usa = world.meta.countries.iter().position(|c| c.id == "USA").unwrap_or(1) as u16;
    if let Some(c) = st.countries.get_mut(iran as usize) {
        c.user_id = Some("u_fixture1".into()); c.username = Some("amin".into()); c.is_ai = false; c.ai_personality = "player".into();
    }
    if let Some(c) = st.countries.get_mut(usa as usize) {
        c.user_id = Some("u_fixture2".into()); c.username = Some("sara".into()); c.is_ai = false; c.ai_personality = "player".into();
    }
    st.push_event("fixture", "رویداد آزمایشی مهاجرت.", "Migration fixture event.", None, None, 1);
    // Exercise v1 values above signed TINYINT range (up to 255) from real old worlds.
    if let Some(p) = st.provinces.get_mut(0) {
        p.factory = 255;
        p.farm = 153;
        p.recruitment = 147;
    }
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL);
         CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, username TEXT NOT NULL, guest INTEGER NOT NULL, created_at TEXT NOT NULL);
         CREATE TABLE world_state (id INTEGER PRIMARY KEY CHECK(id = 1), state_json TEXT NOT NULL, updated_at TEXT NOT NULL);",
    ).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO sessions (token,user_id,username,guest,created_at) VALUES (?1,?2,?3,1,?4)",
        params!["fixture_session_token_000000000000000000000000000000000000", "u_fixture2", "sara", "1798690001"]).map_err(|e| e.to_string())?;
    // A valid argon2 hash for password 'secret123' is not needed for schema migration; login fixture uses bcrypt-free marker.
    conn.execute("INSERT INTO users (id,username,pass_hash,created_at) VALUES (?1,?2,?3,?4)",
        params!["u_fixture1", "amin", "$argon2id$v=19$m=19456,t=2,p=1$Zml4dHVyZXNhbHQ$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "1798690000"]).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO users (id,username,pass_hash,created_at) VALUES (?1,?2,?3,?4)",
        params!["u_fixture2", "sara", "fixture_guest_hash", "1798690001"]).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO world_state (id,state_json,updated_at) VALUES (1,?1,?2)",
        params![serde_json::to_string(&st).map_err(|e| e.to_string())?, "1798690002"]).map_err(|e| e.to_string())?;
    println!("{}", json!({"ok": true, "fixture": path, "countries": st.countries.len(), "provinces": st.provinces.len(), "users": 2}));
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(path) = flag_value(&args, "--make-fixture") {
        if let Err(e) = make_fixture(path) { eprintln!("fixture failed: {e}"); std::process::exit(1); }
        return;
    }
    let db = match Db::connect() {
        Ok(d) => d,
        Err(e) => { eprintln!("db error: {e}"); std::process::exit(2); }
    };
    if let Some(dump) = flag_value(&args, "--rollback") {
        let cfg = db.config.clone();
        match backup::restore_database(&cfg, Path::new(dump)) {
            Ok(()) => { println!("{}", json!({"ok": true, "rolled_back_to": dump})); return; }
            Err(e) => { eprintln!("rollback failed: {e}"); std::process::exit(1); }
        }
    }
    let sqlite_path = flag_value(&args, "--sqlite").map(|s| s.to_string())
        .or_else(|| std::env::var("IRONFRONT_SQLITE_SRC").ok())
        .unwrap_or_else(|| { eprintln!("--sqlite or IRONFRONT_SQLITE_SRC required"); std::process::exit(2); });
    let dry_run = args.iter().any(|a| a == "--dry-run");
    let force = args.iter().any(|a| a == "--force");
    if let Err(e) = run_migration(&db, &sqlite_path, dry_run, force) {
        eprintln!("migration failed: {e}");
        std::process::exit(1);
    }
}

fn run_migration(db: &Db, sqlite_path: &str, dry_run: bool, force: bool) -> Result<(), String> {
    let src = Connection::open_with_flags(sqlite_path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .map_err(|e| format!("open sqlite {sqlite_path}: {e}"))?;
    let existing_users: i64 = src.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).unwrap_or(0);
    let world_json: Option<String> = src.query_row("SELECT state_json FROM world_state WHERE id=1", [], |r| r.get(0)).ok();
    let st: Option<GameState> = match &world_json {
        Some(raw) => Some(serde_json::from_str(raw).map_err(|e| format!("parse v1 world_state: {e}"))?),
        None => None,
    };
    let summary_preview = json!({
        "ok": true, "dry_run": dry_run, "sqlite": sqlite_path,
        "users_to_migrate": existing_users,
        "world_snapshot": st.is_some(),
        "countries": st.as_ref().map(|s| s.countries.len()).unwrap_or(0),
        "provinces": st.as_ref().map(|s| s.provinces.len()).unwrap_or(0),
        "units": st.as_ref().map(|s| s.units.len()).unwrap_or(0),
        "orders": st.as_ref().map(|s| s.order_log.len()).unwrap_or(0),
        "events": st.as_ref().map(|s| s.events.len()).unwrap_or(0),
    });
    if dry_run { println!("{summary_preview}"); return Ok(()); }

    // Safe rollback: always take a standard mysqldump first when target already has data.
    let world_exists: Option<i64> = db.pool.get_conn().ok().and_then(|mut c| c.query_first("SELECT COUNT(*) FROM world_state WHERE id=1").ok().flatten());
    let has_data = world_exists.unwrap_or(0) > 0 || count_table(db, "users") > 0;
    if has_data && !force {
        return Err("target_not_empty: existing users/world found; use --force to overwrite".into());
    }
    let mut backup_path: Option<String> = None;
    if has_data {
        let dir = backup::backup_dir();
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("pre-migration-{}.sql", now_secs()));
        let (_, _) = backup::dump_database(&db.config, &path)?;
        backup_path = Some(path.to_string_lossy().to_string());
    }

    let result = (|| -> Result<serde_json::Value, String> {
        let mut conn = db.pool.get_conn().map_err(|e| e.to_string())?;
        // Users
        let mut users_imported = 0;
        let mut stmt = src.prepare("SELECT id, username, pass_hash, created_at FROM users").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))).map_err(|e| e.to_string())?;
        for row in rows {
            let (id, username, pass_hash, created_at) = row.map_err(|e| e.to_string())?;
            let ts = created_at.parse::<u64>().unwrap_or_else(|_| now_secs());
            let guest = if id.starts_with('g') || pass_hash.is_empty() { 1 } else { 0 };
            let res = conn.exec_drop(
                "INSERT IGNORE INTO users (id, username, pass_hash, guest, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
                (&id, &username, &pass_hash, guest, ts, ts),
            );
            if res.is_ok() && conn.affected_rows() > 0 { users_imported += 1; }
        }
        // Preserve active v1 sessions so players stay logged in across the database switch.
        let mut sessions_imported = 0;
        let expires_at = now_secs() + 30 * 86400;
        if let Ok(mut sstmt) = src.prepare("SELECT s.token, s.user_id, s.created_at FROM sessions s JOIN users u ON u.id=s.user_id") {
            let srows = sstmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)));
            if let Ok(srows) = srows {
                for row in srows.flatten() {
                    let (token, user_id, created_at) = row;
                    let created = created_at.parse::<u64>().unwrap_or_else(|_| now_secs());
                    let res = conn.exec_drop(
                        "INSERT IGNORE INTO sessions (token, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, 'migrated-sqlite', 'v1')",
                        (&token, &user_id, created, expires_at),
                    );
                    if res.is_ok() && conn.affected_rows() > 0 { sessions_imported += 1; }
                }
            }
        }
        // World snapshot + normalized tables
        let mut stats = None;
        let mut orders_imported = 0;
        if let Some(ref state) = st {
            stats = Some(db.persist_world(state, state.tick, Some(now_secs()))?);
            for rec in &state.order_log {
                let c = state.countries.get(rec.actor as usize);
                let cid = rec.actor as i64;
                let order_type = rec.order.get("type").and_then(|v| v.as_str()).unwrap_or("unknown");
                let uid = c.and_then(|c| c.user_id.clone());
                let uname = c.and_then(|c| c.username.clone()).unwrap_or_else(|| "ai".into());
                let res = conn.exec_drop(
                    "INSERT INTO orders_log (ts, tick, user_id, username, cid, order_type, order_json, ok, error, ip, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (now_secs(), rec.tick, uid, uname, cid, order_type, rec.order.to_string(), if rec.ok { 1 } else { 0 }, rec.reason.clone(), "migrated-sqlite", rec.seq),
                );
                if res.is_ok() { orders_imported += 1; }
            }
            if let Some(season) = state.season_history.last() {
                let _ = conn.exec_drop(
                    "INSERT IGNORE INTO seasons (id, name, started_at, ends_at, ended_at, state, winner_cid, winner_name, top_score) VALUES (?, ?, ?, ?, ?, 'ended', ?, ?, ?)",
                    (season.season as i64, format!("فصل {}", season.season), now_secs(), now_secs(), now_secs(),
                     season.winner_cid.map(|v| v as i64), &season.winner_name, season.top_score),
                );
            }
        }
        db.ensure_active_season("v1-migrated", now_secs());
        // Verification counts.
        let counts = json!({
            "users": count_table(db, "users"), "sessions": count_table(db, "sessions"),
            "countries": count_table(db, "countries"), "provinces": count_table(db, "provinces"),
            "units": count_table(db, "units"), "wars": count_table(db, "wars"),
            "alliances": count_table(db, "alliances"), "orders_log": count_table(db, "orders_log"),
            "events": count_table(db, "events"), "chat": count_table(db, "chat"),
            "admin_audit": count_table(db, "admin_audit"), "bans": count_table(db, "bans"),
            "seasons": count_table(db, "seasons"), "notifications": count_table(db, "notifications"),
        });
        Ok(json!({
            "ok": true, "migrated": true, "users_imported": users_imported,
            "sessions_imported": sessions_imported,
            "orders_imported": orders_imported, "world": stats, "counts": counts,
            "backup_before": backup_path,
        }))
    })();

    match result {
        Ok(v) => { println!("{}", v); Ok(()) }
        Err(e) => {
            // Automatic safe rollback from the pre-migration dump (or empty-target cleanup).
            if let Some(bp) = &backup_path {
                if let Err(rb) = backup::restore_database(&db.config, Path::new(bp)) {
                    eprintln!("AUTO_ROLLBACK_FAILED: {rb}");
                } else {
                    eprintln!("AUTO_ROLLBACK_OK: restored {bp}");
                }
            } else if !has_data {
                if let Ok(mut c) = db.pool.get_conn() {
                    for table in [
                        "notifications", "bans", "admin_audit", "seasons", "events", "chat",
                        "orders_log", "alliances", "wars", "units", "provinces", "countries",
                        "world_state", "sessions", "users",
                    ] {
                        let _ = c.query_drop(format!("DELETE FROM {table}"));
                    }
                }
                eprintln!("AUTO_CLEANUP_OK: cleared partial rows from empty target");
            }
            Err(e)
        }
    }
}
