//! Standard MySQL dump/restore helpers. Uses the official `mysqldump`/`mysql`
//! clients so backups are portable to ordinary shared hosting.
use crate::db::{now_secs, DbConfig};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub fn backup_dir() -> PathBuf {
    PathBuf::from(std::env::var("IRONFRONT_BACKUP_DIR").unwrap_or_else(|_| "/tmp/ironfront-backups".to_string()))
}

pub fn sha256_file(path: &Path) -> String {
    let Ok(bytes) = std::fs::read(path) else { return String::new() };
    let mut h = Sha256::new();
    h.update(&bytes);
    hex::encode(h.finalize())
}

pub fn dump_database(cfg: &DbConfig, out_path: &Path) -> Result<(u64, String), String> {
    if let Some(parent) = out_path.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let file = std::fs::File::create(out_path).map_err(|e| format!("create dump: {e}"))?;
    let status = Command::new("mysqldump")
        .args([
            "--single-transaction", "--quick", "--skip-lock-tables", "--no-tablespaces",
            "--default-character-set=utf8mb4", "--routines", "--triggers",
            &format!("--host={}", cfg.host), &format!("--port={}", cfg.port),
            &format!("--user={}", cfg.user), "--result-file", out_path.to_str().ok_or("bad path")?,
            &cfg.database,
        ])
        .env("MYSQL_PWD", &cfg.password)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .status()
        .map_err(|e| format!("run mysqldump: {e}"))?;
    drop(file);
    if !status.success() {
        let _ = std::fs::remove_file(out_path);
        return Err(format!("mysqldump failed: {status}"));
    }
    let bytes = std::fs::metadata(out_path).map(|m| m.len()).unwrap_or(0);
    let sha = sha256_file(out_path);
    Ok((bytes, sha))
}

pub fn backup_now(cfg: &DbConfig) -> Result<serde_json::Value, String> {
    let dir = backup_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = now_secs();
    let name = format!("ironfront-{ts}.sql");
    let path = dir.join(&name);
    let (bytes, sha256) = dump_database(cfg, &path)?;
    let _ = std::fs::write(dir.join(format!("ironfront-{ts}.sha256")), format!("{sha256}  {name}\n"));
    // Keep the newest 14 backups.
    prune_backups(&dir, 14);
    Ok(serde_json::json!({
        "ok": true, "path": path.to_string_lossy(), "file": name,
        "bytes": bytes, "sha256": sha256, "format": "mysqldump-sql", "created_at": ts
    }))
}

pub fn prune_backups(dir: &Path, keep: usize) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(String, PathBuf)> = rd.filter_map(|e| e.ok()).filter_map(|e| {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with("ironfront-") && name.ends_with(".sql") { Some((name, e.path())) } else { None }
    }).collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (name, path) in files.into_iter().skip(keep) {
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(dir.join(name.replace(".sql", ".sha256")));
        let _ = std::fs::remove_file(dir.join(name.replace(".sql", ".sql.gz")));
    }
}

pub fn list_backups() -> Vec<serde_json::Value> {
    let dir = backup_dir();
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(&dir) else { return out };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if !(name.starts_with("ironfront-") && (name.ends_with(".sql") || name.ends_with(".sql.gz"))) { continue; }
        let path = e.path();
        let meta = e.metadata().ok();
        out.push(serde_json::json!({
            "file": name, "path": path.to_string_lossy(),
            "bytes": meta.as_ref().map(|m| m.len()).unwrap_or(0),
            "sha256": if name.ends_with(".sql") { sha256_file(&path) } else { String::new() },
        }));
    }
    out.sort_by(|a, b| b["file"].as_str().unwrap_or("").cmp(a["file"].as_str().unwrap_or("")));
    out
}

/// Restore a standard SQL dump into an explicitly named database (used by transfer tests
/// and the owner-only restore action after a double confirmation).
pub fn restore_database(cfg: &DbConfig, sql_path: &Path) -> Result<(), String> {
    let sql = std::fs::read(sql_path).map_err(|e| format!("read dump: {e}"))?;
    let mut child = Command::new("mysql")
        .args([
            "--default-character-set=utf8mb4",
            &format!("--host={}", cfg.host), &format!("--port={}", cfg.port),
            &format!("--user={}", cfg.user),
            &cfg.database,
        ])
        .env("MYSQL_PWD", &cfg.password)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("run mysql: {e}"))?;
    child.stdin.as_mut().ok_or("stdin")?.write_all(&sql).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("mysql restore failed: {}", String::from_utf8_lossy(&out.stderr)));
    }
    Ok(())
}
