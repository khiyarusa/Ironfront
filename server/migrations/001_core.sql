-- Ironfront v2 core schema. Standard MySQL 5.7/8.0 + MariaDB 10.x compatible.
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(48) NOT NULL PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  pass_hash VARCHAR(255) NOT NULL DEFAULT '',
  guest TINYINT NOT NULL DEFAULT 0,
  email VARCHAR(255) NULL,
  created_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token CHAR(64) NOT NULL PRIMARY KEY,
  user_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  ip VARCHAR(64) NOT NULL DEFAULT '',
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  KEY idx_sessions_user (user_id),
  KEY idx_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admins (
  id VARCHAR(48) NOT NULL PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  pass_hash VARCHAR(255) NOT NULL,
  role VARCHAR(16) NOT NULL DEFAULT 'moderator',
  active TINYINT NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL,
  last_login_at BIGINT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_admins_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_sessions (
  token CHAR(64) NOT NULL PRIMARY KEY,
  admin_id VARCHAR(48) NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  ip VARCHAR(64) NOT NULL DEFAULT '',
  KEY idx_admin_sessions_admin (admin_id),
  KEY idx_admin_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bans (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(48) NULL,
  username VARCHAR(64) NOT NULL DEFAULT '',
  kind VARCHAR(16) NOT NULL DEFAULT 'ban',
  reason VARCHAR(500) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  expires_at BIGINT NULL,
  active TINYINT NOT NULL DEFAULT 1,
  created_by VARCHAR(64) NOT NULL DEFAULT '',
  KEY idx_bans_user (user_id),
  KEY idx_bans_username (username),
  KEY idx_bans_active (active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS countries (
  cid INT NOT NULL PRIMARY KEY,
  alive TINYINT NOT NULL DEFAULT 1,
  is_ai TINYINT NOT NULL DEFAULT 1,
  user_id VARCHAR(48) NULL,
  username VARCHAR(64) NULL,
  money DOUBLE NOT NULL DEFAULT 0,
  oil DOUBLE NOT NULL DEFAULT 0,
  food DOUBLE NOT NULL DEFAULT 0,
  manpower DOUBLE NOT NULL DEFAULT 0,
  score DOUBLE NOT NULL DEFAULT 0,
  ai_personality VARCHAR(40) NOT NULL DEFAULT '',
  tech_industry TINYINT NOT NULL DEFAULT 0,
  tech_arms TINYINT NOT NULL DEFAULT 0,
  tech_logistics TINYINT NOT NULL DEFAULT 0,
  war_weariness FLOAT NOT NULL DEFAULT 0,
  refugees DOUBLE NOT NULL DEFAULT 0,
  last_active_tick BIGINT NOT NULL DEFAULT 0,
  nukes INT NOT NULL DEFAULT 0,
  war_economy TINYINT NOT NULL DEFAULT 0,
  capitals_taken INT NOT NULL DEFAULT 0,
  battles_won INT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL DEFAULT 0,
  KEY idx_countries_user (user_id),
  KEY idx_countries_alive (alive)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provinces (
  pid INT NOT NULL PRIMARY KEY,
  owner SMALLINT NOT NULL,
  controller SMALLINT NOT NULL,
  control FLOAT NOT NULL DEFAULT 100,
  resistance FLOAT NOT NULL DEFAULT 0,
  infra FLOAT NOT NULL DEFAULT 0,
  defense FLOAT NOT NULL DEFAULT 0,
  industry FLOAT NOT NULL DEFAULT 0,
  fort SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  factory SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  farm SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  refinery SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  port TINYINT NOT NULL DEFAULT 0,
  airbase TINYINT NOT NULL DEFAULT 0,
  airdefense TINYINT NOT NULL DEFAULT 0,
  recruitment SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  supply FLOAT NOT NULL DEFAULT 100,
  collaboration FLOAT NOT NULL DEFAULT 0,
  weather VARCHAR(20) NOT NULL DEFAULT 'clear',
  demilitarized TINYINT NOT NULL DEFAULT 0,
  devastated TINYINT NOT NULL DEFAULT 0,
  highway TINYINT NOT NULL DEFAULT 0,
  railway TINYINT NOT NULL DEFAULT 0,
  bridge TINYINT NOT NULL DEFAULT 0,
  canal TINYINT NOT NULL DEFAULT 0,
  shipyard TINYINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL DEFAULT 0,
  KEY idx_provinces_owner (owner),
  KEY idx_provinces_controller (controller)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS units (
  id BIGINT NOT NULL PRIMARY KEY,
  owner SMALLINT NOT NULL,
  kind VARCHAR(20) NOT NULL,
  strength FLOAT NOT NULL DEFAULT 100,
  morale FLOAT NOT NULL DEFAULT 100,
  supply FLOAT NOT NULL DEFAULT 100,
  location INT NOT NULL,
  route_json TEXT NULL,
  route_idx INT NOT NULL DEFAULT 0,
  progress FLOAT NOT NULL DEFAULT 0,
  state VARCHAR(20) NOT NULL DEFAULT 'idle',
  target INT NULL,
  stance VARCHAR(20) NOT NULL DEFAULT 'hold',
  mission VARCHAR(30) NULL,
  xp FLOAT NOT NULL DEFAULT 0,
  general VARCHAR(80) NOT NULL DEFAULT '',
  created_tick BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL DEFAULT 0,
  KEY idx_units_owner (owner),
  KEY idx_units_location (location)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS wars (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  a SMALLINT NOT NULL,
  b SMALLINT NOT NULL,
  started_tick BIGINT NOT NULL DEFAULT 0,
  active TINYINT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_wars_pair (a, b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alliances (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  a SMALLINT NOT NULL,
  b SMALLINT NOT NULL,
  since_tick BIGINT NOT NULL DEFAULT 0,
  active TINYINT NOT NULL DEFAULT 1,
  UNIQUE KEY uq_alliances_pair (a, b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders_log (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  tick BIGINT NOT NULL DEFAULT 0,
  user_id VARCHAR(48) NULL,
  username VARCHAR(64) NOT NULL DEFAULT '',
  cid INT NULL,
  order_type VARCHAR(40) NOT NULL DEFAULT '',
  order_json MEDIUMTEXT NULL,
  ok TINYINT NOT NULL DEFAULT 0,
  error VARCHAR(255) NULL,
  result_json TEXT NULL,
  ip VARCHAR(64) NOT NULL DEFAULT '',
  seq BIGINT NULL,
  KEY idx_orders_ts (ts),
  KEY idx_orders_user (user_id),
  KEY idx_orders_type (order_type),
  KEY idx_orders_ok (ok)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat (
  id BIGINT NOT NULL PRIMARY KEY,
  ts BIGINT NOT NULL DEFAULT 0,
  tick BIGINT NOT NULL DEFAULT 0,
  from_cid SMALLINT NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'world',
  to_cid SMALLINT NULL,
  text VARCHAR(500) NOT NULL,
  flagged TINYINT NOT NULL DEFAULT 0,
  KEY idx_chat_tick (tick),
  KEY idx_chat_from (from_cid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS events (
  id BIGINT NOT NULL PRIMARY KEY,
  ts BIGINT NOT NULL DEFAULT 0,
  tick BIGINT NOT NULL DEFAULT 0,
  kind VARCHAR(40) NOT NULL DEFAULT '',
  text_fa TEXT NOT NULL,
  text_en TEXT NOT NULL,
  pid INT NULL,
  cid SMALLINT NULL,
  severity TINYINT NOT NULL DEFAULT 1,
  KEY idx_events_tick (tick),
  KEY idx_events_kind (kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS seasons (
  id INT NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL DEFAULT '',
  started_at BIGINT NOT NULL DEFAULT 0,
  ends_at BIGINT NULL,
  ended_at BIGINT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'active',
  winner_cid SMALLINT NULL,
  winner_name VARCHAR(120) NOT NULL DEFAULT '',
  top_score DOUBLE NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_audit (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  admin_id VARCHAR(48) NOT NULL DEFAULT '',
  admin_username VARCHAR(64) NOT NULL DEFAULT '',
  role VARCHAR(16) NOT NULL DEFAULT '',
  action VARCHAR(64) NOT NULL,
  target VARCHAR(160) NOT NULL DEFAULT '',
  reason VARCHAR(500) NOT NULL DEFAULT '',
  before_json MEDIUMTEXT NULL,
  after_json MEDIUMTEXT NULL,
  ip VARCHAR(64) NOT NULL DEFAULT '',
  ok TINYINT NOT NULL DEFAULT 1,
  error VARCHAR(255) NULL,
  KEY idx_audit_ts (ts),
  KEY idx_audit_action (action),
  KEY idx_audit_admin (admin_username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  user_id VARCHAR(48) NULL,
  cid SMALLINT NULL,
  kind VARCHAR(40) NOT NULL DEFAULT 'info',
  text_fa TEXT NOT NULL,
  text_en TEXT NOT NULL,
  read_at BIGINT NULL,
  KEY idx_notifications_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS world_state (
  id INT NOT NULL PRIMARY KEY,
  state_json LONGTEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  tick BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_reports (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ts BIGINT NOT NULL,
  message_id BIGINT NULL,
  reporter_user_id VARCHAR(48) NULL,
  reason VARCHAR(500) NOT NULL DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  KEY idx_reports_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
