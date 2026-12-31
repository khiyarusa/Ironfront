#!/usr/bin/env bash
# Migrate Ironfront v1 SQLite data into MySQL/MariaDB.
# Requires: IRONFRONT_DB_URL (mysql://user:pass@host:port/db), IRONFRONT_SQLITE_SRC or --sqlite path
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${IRONFRONT_MIGRATE_BIN:-$ROOT/server/target/release/migrate-sqlite}"
if [ ! -x "$BIN" ]; then
  cargo build --manifest-path "$ROOT/server/Cargo.toml" --release --bin migrate-sqlite
fi
exec "$BIN" "$@"
