#!/usr/bin/env bash
# Stable public URL supervisor for Ironfront v2.
# - Preferred: a named Cloudflare tunnel + fixed domain (set CLOUDFLARE_TUNNEL_TOKEN and
#   IRONFRONT_PUBLIC_URL=https://game.example.com); the URL never changes.
# - Fallback: a quick tunnel; this supervisor detects a dead tunnel / dead public link
#   (HTTP 530, timeout, process exit), restarts it, verifies /api/health through the public
#   edge, and only then atomically writes the new URL to IRONFRONT_URL_FILE.
set -euo pipefail
PORT="${IRONFRONT_PORT:-8080}"
LOCAL_URL="http://127.0.0.1:${PORT}"
URL_FILE="${IRONFRONT_URL_FILE:-/root/ironfront-url.txt}"
STATUS_FILE="${IRONFRONT_TUNNEL_STATUS:-/root/ironfront-tunnel-status.txt}"
LOG_DIR="${IRONFRONT_TUNNEL_LOG_DIR:-/root/ironfront-data}"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

mkdir -p "$LOG_DIR"
if ! command -v cloudflared >/dev/null 2>&1; then
  log "cloudflared not installed"; exit 2
fi

verify_public() {
  local url="$1" i
  for i in $(seq 1 12); do
    if curl -fsS --max-time 10 "$url/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

write_url() {
  local url="$1" tmp
  tmp="${URL_FILE}.tmp.$$"
  printf '%s\n' "$url" > "$tmp"
  mv -f "$tmp" "$URL_FILE"
  local same
  same="$(cat "$URL_FILE")"
  log "public URL verified and written: $same"
  printf 'ok %s %s\n' "$(date -u +%s)" "$same" > "$STATUS_FILE"
}

if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ] && [ -n "${IRONFRONT_PUBLIC_URL:-}" ]; then
  log "named tunnel mode: fixed $IRONFRONT_PUBLIC_URL"
  while true; do
    cloudflared tunnel run --no-autoupdate --token "$CLOUDFLARE_TUNNEL_TOKEN" \
      --logfile "$LOG_DIR/cloudflared-named.log" --loglevel info &
    CPID=$!
    while kill -0 "$CPID" 2>/dev/null; do
      if verify_public "$IRONFRONT_PUBLIC_URL"; then
        write_url "$IRONFRONT_PUBLIC_URL"
      else
        printf 'degraded %s %s\n' "$(date -u +%s)" "$IRONFRONT_PUBLIC_URL" > "$STATUS_FILE"
        log "public health check failed; keeping process and retrying"
      fi
      sleep 20
    done
    wait "$CPID" 2>/dev/null || true
    log "named cloudflared exited; restarting in 3s"
    sleep 3
  done
fi

# Quick-tunnel fallback with dead-link detection + verified URL rewrite.
APIDIR="/tmp/opencode"; mkdir -p "$APIDIR"
while true; do
  RUN_LOG="$LOG_DIR/cloudflared-$(date -u +%s).log"
  log "starting quick tunnel -> $LOCAL_URL"
  cloudflared tunnel --no-autoupdate --url "$LOCAL_URL" --logfile "$RUN_LOG" --loglevel info >/dev/null 2>&1 &
  CPID=$!
  URL=""
  for i in $(seq 1 40); do
    URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUN_LOG" 2>/dev/null | head -n1 || true)"
    [ -n "$URL" ] && break
    kill -0 "$CPID" 2>/dev/null || break
    sleep 1
  done
  if [ -z "$URL" ]; then
    log "quick tunnel did not produce a URL; restarting"
    kill "$CPID" 2>/dev/null || true
    sleep 3
    continue
  fi
  if verify_public "$URL"; then
    write_url "$URL"
  else
    log "new tunnel URL failed public health; restarting instead of announcing a dead link"
    kill "$CPID" 2>/dev/null || true
    sleep 3
    continue
  fi
  while kill -0 "$CPID" 2>/dev/null; do
    sleep 20
    if ! verify_public "$URL"; then
      log "public link $URL failed health (dead tunnel / 530); restarting and withholding new URL until verified"
      printf 'degraded %s %s\n' "$(date -u +%s)" "$URL" > "$STATUS_FILE"
      kill "$CPID" 2>/dev/null || true
      break
    fi
  done
  wait "$CPID" 2>/dev/null || true
  log "tunnel process ended; restarting in 3s"
  sleep 3
done
