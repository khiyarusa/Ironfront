#!/usr/bin/env bash
# Trigger an authoritative SQLite backup through the admin API (requires IRONFRONT_ADMIN_TOKEN).
set -euo pipefail
URL="${IRONFRONT_URL:-http://127.0.0.1:8080}"
TOKEN="${IRONFRONT_ADMIN_TOKEN:?set IRONFRONT_ADMIN_TOKEN}"
curl -fsS --max-time 30 -X POST "$URL/api/admin/moderate" \
  -H "Content-Type: application/json" -H "x-admin-token: $TOKEN" \
  -d '{"action":"backup"}'
echo
