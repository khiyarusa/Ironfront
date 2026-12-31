#!/usr/bin/env bash
set -euo pipefail
URL="${IRONFRONT_URL:-http://127.0.0.1:8080}"
OUT="$(curl -fsS --max-time 5 "$URL/api/health")"
echo "$OUT"
printf '%s' "$OUT" | grep -q '"status":"ok"'
printf '%s' "$OUT" | grep -q '"db":"ok"'
