#!/usr/bin/env bash
# Ironfront permanent supervisor: authoritative server + self-healing Cloudflare tunnel.
# - Idempotent via flock (a second invocation exits immediately while the first owns the lock).
# - Quick-tunnel URLs are ephemeral: a new cloudflared process gets a new hostname.
# - /root/ironfront-url.txt is updated atomically ONLY after an external HTTPS health check
#   succeeds, and a dead URL is removed immediately while the tunnel is rebuilt.
set -uo pipefail

ROOT=/root/Ironfront
DATA=/root/ironfront-data
BACKUP_DIR="$DATA/backups"
DB="$DATA/ironfront.db"
LOCK="$DATA/serve.lock"
LOG=/root/ironfront-serve.log
URL_FILE=/root/ironfront-url.txt
URL_TMP="${URL_FILE}.tmp.$$"
ENV_FILE="$DATA/ironfront.env"
TUNNEL_LOG="$DATA/cloudflared.log"
BIN="$ROOT/server/target/release/ironfront-server"
LOCAL_HEALTH="http://127.0.0.1:8080/api/health"
CHECK_SECS="${IRONFRONT_CHECK_SECS:-15}"
VERIFY_RETRY_SECS="${IRONFRONT_VERIFY_RETRY_SECS:-2}"
VERIFY_GRACE_SECS="${IRONFRONT_VERIFY_GRACE_SECS:-90}"
FAIL_LIMIT="${IRONFRONT_HEALTH_FAILS:-3}"

mkdir -p "$DATA" "$BACKUP_DIR"

exec 9>"$LOCK"
if ! flock -n 9; then
  exit 0
fi

# Keep the log bounded across restarts.
if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG" 2>/dev/null || echo 0)" -gt 20000000 ]; then
  tail -c 5000000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# Stable environment file with a persistent random admin token (never printed).
if [ ! -f "$ENV_FILE" ]; then
  TOKEN="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  umask 077
  cat > "$ENV_FILE" <<EOT
IRONFRONT_DB=$DB
IRONFRONT_BACKUP_DIR=$BACKUP_DIR
IRONFRONT_ADMIN_TOKEN=$TOKEN
PORT=8080
BIND=127.0.0.1
IRONFRONT_CLIENT_DIST=$ROOT/client/dist
IRONFRONT_CLIENT_STATIC=$ROOT/client/static
EOT
  chmod 600 "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

SERVER_PID=""
TUNNEL_PID=""
TUNNEL_STARTED_AT=0
TUNNEL_VERIFIED=0
TUNNEL_URL=""
TUNNEL_FAILS=0
LAST_CHECK=0
URL_RETRY_AT=0

log() {
  printf '[serve] %s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$LOG"
}

cleanup() {
  trap - TERM INT EXIT
  rm -f "$URL_FILE" "$URL_TMP" 2>/dev/null || true
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  log "supervisor stopped"
  exit 0
}
trap cleanup TERM INT EXIT
trap 'log "supervisor received HUP; continuing"' HUP

start_server() {
  (
    cd "$ROOT" || exit 1
    exec "$BIN"
  ) >> "$LOG" 2>&1 9>&- &
  SERVER_PID=$!
  log "started server pid=$SERVER_PID"
}

local_healthy() {
  local body
  body="$(curl -fsS --max-time 4 "$LOCAL_HEALTH" 2>/dev/null)" || return 1
  case "$body" in *'"status":"ok"'*) return 0;; *) return 1;; esac
}

external_healthy() {
  local url="$1" body
  [ -n "$url" ] || return 1
  body="$(curl -fsS --max-time 12 --connect-timeout 5 -H 'Cache-Control: no-cache' \
    "${url}/api/health" 2>/dev/null)" || return 1
  case "$body" in *'"status":"ok"'*) return 0;; *) return 1;; esac
}

tunnel_candidate() {
  if [ -s "$TUNNEL_LOG" ]; then
    grep -Eo 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" 2>/dev/null | tail -1
  fi
}

publish_url() {
  local url="$1"
  printf '%s\n' "$url" > "$URL_TMP"
  mv -f "$URL_TMP" "$URL_FILE"
  chmod 644 "$URL_FILE" 2>/dev/null || true
  TUNNEL_URL="$url"
  TUNNEL_VERIFIED=1
  TUNNEL_FAILS=0
  log "tunnel externally verified; url ready: $url"
}

stop_tunnel() {
  if [ -n "$TUNNEL_PID" ] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill "$TUNNEL_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$TUNNEL_PID" 2>/dev/null || break
      sleep 0.2
    done
    kill -9 "$TUNNEL_PID" 2>/dev/null || true
  fi
  wait "$TUNNEL_PID" 2>/dev/null || true
  TUNNEL_PID=""
}

start_tunnel() {
  stop_tunnel
  # Never expose a stale/dead link while a replacement tunnel is being created.
  rm -f "$URL_FILE" "$URL_TMP"
  : > "$TUNNEL_LOG"
  cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8080 \
    --logfile "$TUNNEL_LOG" --loglevel info >> "$LOG" 2>&1 9>&- &
  TUNNEL_PID=$!
  TUNNEL_STARTED_AT=$(date +%s)
  TUNNEL_VERIFIED=0
  TUNNEL_URL=""
  TUNNEL_FAILS=0
  URL_RETRY_AT=0
  log "started cloudflared pid=$TUNNEL_PID"
}

# Start clean: do not keep a URL from a previous process alive on disk.
rm -f "$URL_FILE" "$URL_TMP"
start_server
start_tunnel

while true; do
  now=$(date +%s)

  # 1) Keep the authoritative server alive.
  if [ -z "$SERVER_PID" ] || ! kill -0 "$SERVER_PID" 2>/dev/null; then
    if [ -n "$SERVER_PID" ]; then
      wait "$SERVER_PID" 2>/dev/null || true
      log "server pid=$SERVER_PID exited; restarting"
    fi
    start_server
  fi

  # 2) Keep cloudflared alive; remove dead links immediately.
  if [ -z "$TUNNEL_PID" ] || ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    if [ -n "$TUNNEL_PID" ]; then
      wait "$TUNNEL_PID" 2>/dev/null || true
      log "cloudflared pid=$TUNNEL_PID exited; rebuilding tunnel"
      if [ $((now - TUNNEL_STARTED_AT)) -lt 5 ]; then sleep 2; fi
    fi
    start_tunnel
    continue
  fi

  candidate="$(tunnel_candidate)"

  # 3) New candidate hostname: verify externally before publishing.
  if [ -n "$candidate" ] && { [ "$TUNNEL_VERIFIED" != "1" ] || [ "$candidate" != "$TUNNEL_URL" ]; }; then
    if [ "$candidate" != "$TUNNEL_URL" ] || [ ! -f "$URL_FILE" ]; then
      rm -f "$URL_FILE"
      TUNNEL_VERIFIED=0
    fi
    if local_healthy && [ "$now" -ge "$URL_RETRY_AT" ]; then
      if external_healthy "$candidate"; then
        publish_url "$candidate"
        continue
      fi
      URL_RETRY_AT=$((now + VERIFY_RETRY_SECS))
      log "waiting for external health of candidate $candidate"
    fi
    if [ $((now - TUNNEL_STARTED_AT)) -gt "$VERIFY_GRACE_SECS" ]; then
      log "candidate $candidate not externally healthy after ${VERIFY_GRACE_SECS}s; rebuilding tunnel"
      start_tunnel
    fi
    sleep 1
    continue
  fi

  # 4) Periodically verify the published URL from outside; rebuild if it dies (530/timeout).
  if [ $((now - LAST_CHECK)) -ge "$CHECK_SECS" ]; then
    LAST_CHECK=$now
    if [ -z "$candidate" ]; then
      if [ $((now - TUNNEL_STARTED_AT)) -gt "$VERIFY_GRACE_SECS" ]; then
        log "no tunnel URL after ${VERIFY_GRACE_SECS}s; rebuilding tunnel"
        start_tunnel
      fi
    elif ! local_healthy; then
      log "local server health not ready; skipping tunnel probe this cycle"
    elif [ "$TUNNEL_VERIFIED" = "1" ] && [ -f "$URL_FILE" ]; then
      if external_healthy "$TUNNEL_URL"; then
        TUNNEL_FAILS=0
      else
        TUNNEL_FAILS=$((TUNNEL_FAILS + 1))
        log "external health failed for $TUNNEL_URL ($TUNNEL_FAILS/$FAIL_LIMIT)"
        if [ "$TUNNEL_FAILS" -ge "$FAIL_LIMIT" ]; then
          log "tunnel $TUNNEL_URL is dead; dropping dead link and rebuilding"
          rm -f "$URL_FILE"
          start_tunnel
        fi
      fi
    fi
  fi

  sleep 1
done
