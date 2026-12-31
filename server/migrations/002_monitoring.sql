-- Monitoring, error log and anti-cheat signals.
CREATE TABLE IF NOT EXISTS error_log (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  level VARCHAR(16) NOT NULL DEFAULT 'error',
  source VARCHAR(80) NOT NULL DEFAULT '',
  message VARCHAR(1000) NOT NULL DEFAULT '',
  meta_json TEXT NULL,
  KEY idx_errors_ts (ts),
  KEY idx_errors_level (level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_metrics (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  tick BIGINT NOT NULL DEFAULT 0,
  players_online INT NOT NULL DEFAULT 0,
  ws_connections INT NOT NULL DEFAULT 0,
  tick_ms_avg FLOAT NOT NULL DEFAULT 0,
  db_ms_avg FLOAT NOT NULL DEFAULT 0,
  persist_ms FLOAT NOT NULL DEFAULT 0,
  memory_mb FLOAT NOT NULL DEFAULT 0,
  error_count INT NOT NULL DEFAULT 0,
  KEY idx_metrics_ts (ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
