#!/usr/bin/env bash
# Trigger a standard MySQL/MariaDB backup through the admin API.
# Requires IRONFRONT_ADMIN_TOKEN (legacy token) or an admin session token passed as IRONFRONT_ADMIN_BEARER.
set -euo pipefail
URL="${IRONFRONT_URL:-http://127.0.0.1:8080}"
TOKEN="${IRONFRONT_ADMIN_TOKEN:?set IRONFRONT_ADMIN_TOKEN}"
curl -fsS --max-time 60 -X POST "$URL/api/admin/moderate" \
  -H "Content-Type: application/json" -H "x-admin-token: $TOKEN" \
  -d '{"action":"backup"}'
echo
