#!/usr/bin/env bash
# Stable public URL supervisor for Ironfront v2.
# - Preferred: named Cloudflare tunnel + fixed domain (set CLOUDFLARE_TUNNEL_TOKEN and
#   IRONFRONT_PUBLIC_URL=https://game.example.com); the URL never changes.
# - Fallback: quick tunnel with dead-link detection, exponential backoff on provisioning
#   failures (Cloudflare 429), external HTTPS health verification, and atomic URL-file
#   publish. A dead link is removed from the URL file immediately and is never announced
#   until a new tunnel passes both an external /api/health check and a real
#   WebSocket upgrade check (some HTTP-only tunnels break live play).
set -uo pipefail

PORT="${IRONFRONT_PORT:-8080}"
LOCAL_URL="http://127.0.0.1:${PORT}"
URL_FILE="${IRONFRONT_URL_FILE:-/root/ironfront-url.txt}"
STATUS_FILE="${IRONFRONT_TUNNEL_STATUS:-/root/ironfront-tunnel-status.txt}"
LOG_DIR="${IRONFRONT_TUNNEL_LOG_DIR:-/root/ironfront-data}"
CHECK_SECS="${IRONFRONT_TUNNEL_CHECK_SECS:-15}"
FAIL_LIMIT="${IRONFRONT_TUNNEL_FAILS:-2}"
QUICK_GRACE_SECS="${IRONFRONT_TUNNEL_GRACE_SECS:-45}"

mkdir -p "$LOG_DIR"
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

if ! command -v cloudflared >/dev/null 2>&1; then
  log "cloudflared not installed"
  exit 2
fi

health_once() {
  local url="$1" body
  [ -n "$url" ] || return 1
  body="$(curl -fsS --max-time 8 --connect-timeout 4 -H 'Cache-Control: no-cache' \
    "${url}/api/health" 2>/dev/null)" || return 1
  case "$body" in
    *'"db":"ok"'*'"status":"ok"'*|*'"status":"ok"'*'"db":"ok"'*|*'"status":"maintenance"'*) return 0 ;;
    *) return 1 ;;
  esac
}

ws_once() {
  # Real WebSocket upgrade through the public edge: 101 Switching Protocols.
  # Wrapped in timeout because the upgraded socket stays open.
  local url="$1" first
  [ -n "$url" ] || return 1
  first="$(timeout 5 curl -sS --max-time 4 --connect-timeout 4 --http1.1 -i \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
    -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
    "${url}/ws" 2>/dev/null | head -n 1 || true)"
  case "$first" in *" 101 "*) return 0 ;; *) return 1 ;; esac
}

verify_public() {
  local url="$1" attempts="${2:-12}" delay="${3:-2}" i
  for i in $(seq 1 "$attempts"); do
    if health_once "$url" && ws_once "$url"; then return 0; fi
    sleep "$delay"
  done
  return 1
}

status_write() {
  local state="$1" url="${2:-}"
  {
    printf '%s %s %s\n' "$state" "$(date -u +%s)" "$url"
  } > "${STATUS_FILE}.tmp.$$" && mv -f "${STATUS_FILE}.tmp.$$" "$STATUS_FILE"
}

withdraw_url() {
  local reason="${1:-degraded}"
  rm -f "$URL_FILE" "${URL_FILE}.tmp.$$"
  status_write degraded "$reason"
  log "URL withheld/degraded: $reason"
}

publish_url() {
  local url="$1" tmp="${URL_FILE}.tmp.$$"
  printf '%s\n' "$url" > "$tmp" && mv -f "$tmp" "$URL_FILE"
  chmod 644 "$URL_FILE" 2>/dev/null || true
  status_write ok "$url"
  log "public URL verified and published: $url"
}

CPID=""
stop_provider() {
  # Providers are launched with setsid, so CPID is the leader of its own process
  # group. Killing the group also removes children (ssh),
  # preventing orphaned tunnel clients from piling up across rebuilds.
  if [ -n "$CPID" ]; then
    kill -TERM -- -"$CPID" 2>/dev/null || kill -TERM "$CPID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$CPID" 2>/dev/null || break
      sleep 0.2
    done
    kill -KILL -- -"$CPID" 2>/dev/null || kill -KILL "$CPID" 2>/dev/null || true
    wait "$CPID" 2>/dev/null || true
    CPID=""
  fi
}

cleanup() {
  trap - TERM INT EXIT
  withdraw_url "supervisor_stopped"
  stop_provider
  log "tunnel supervisor stopped"
  exit 0
}
trap cleanup TERM INT EXIT

# Never inherit a stale/dead link from a previous process.
withdraw_url "supervisor_starting"

if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ] && [ -n "${IRONFRONT_PUBLIC_URL:-}" ]; then
  log "named tunnel mode: fixed $IRONFRONT_PUBLIC_URL"
  while true; do
    setsid cloudflared tunnel run --no-autoupdate --token "$CLOUDFLARE_TUNNEL_TOKEN" \
      --logfile "$LOG_DIR/cloudflared-named.log" --loglevel info &
    CPID=$!
    while kill -0 "$CPID" 2>/dev/null; do
      if health_once "$IRONFRONT_PUBLIC_URL" && ws_once "$IRONFRONT_PUBLIC_URL"; then
        publish_url "$IRONFRONT_PUBLIC_URL"
      else
        withdraw_url "named_public_health_failed"
        log "named tunnel public health failed; keeping process alive and retrying"
      fi
      sleep "$CHECK_SECS"
    done
    stop_provider
    withdraw_url "named_tunnel_exited"
    log "named cloudflared exited; restarting in 3s"
    sleep 3
  done
fi

# Quick-tunnel fallback with dead-link detection, verified URL rewrite and backoff.
# Providers are tried in order: Cloudflare quick tunnel first, then Pinggy SSH (fast HTTPS
# + WSS, 60-minute free session that the supervisor auto-renews), then localhost.run.
# HTTP-only tunnels are rejected by the WebSocket upgrade check above.
# Every published URL is verified from outside (health + WSS) first.
PROVIDERS="${IRONFRONT_TUNNEL_PROVIDERS:-cloudflare,pinggy,localhostrun}"
# Exponential provisioning backoff with jitter. Cloudflare quick-tunnel rate limits
# (HTTP 429) are sticky: retrying every few seconds keeps the limit alive. Start at
# >=60s, grow to a 5-15 minute cap, and reset ONLY after a tunnel is verified healthy.
BACKOFF=60
BACKOFF_CAP="${IRONFRONT_TUNNEL_BACKOFF_CAP:-720}"
FAIL_THIS_ROUND=0
RATE_LIMITED=0
IFS=',' read -r -a PROVIDER_LIST <<< "$PROVIDERS"
[ "${#PROVIDER_LIST[@]}" -gt 0 ] || PROVIDER_LIST=(cloudflare localhostrun)

start_cloudflare() {
  local run_log="$1"
  setsid cloudflared tunnel --no-autoupdate --url "$LOCAL_URL" --loglevel info >"$run_log" 2>&1 &
  CPID=$!
}

start_pinggy() {
  local run_log="$1"
  # Free Pinggy SSH tunnel: HTTPS with gzip and WebSocket passthrough, expires after 60m.
  setsid ssh -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o ExitOnForwardFailure=yes -p 443 -R0:127.0.0.1:${PORT} a.pinggy.io >"$run_log" 2>&1 &
  CPID=$!
}

start_serveo() {
  local run_log="$1"
  setsid ssh -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o ExitOnForwardFailure=yes -R "80:127.0.0.1:${PORT}" serveo.net >"$run_log" 2>&1 &
  CPID=$!
}

start_localhostrun() {
  local run_log="$1"
  setsid ssh -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o ExitOnForwardFailure=yes -R "80:127.0.0.1:${PORT}" nokey@localhost.run >"$run_log" 2>&1 &
  CPID=$!
}

while true; do
  FAIL_THIS_ROUND=0
  for PROVIDER in "${PROVIDER_LIST[@]}"; do
    withdraw_url "tunnel_connecting"
    RUN_LOG="$LOG_DIR/${PROVIDER}-$(date -u +%s).log"
    log "starting $PROVIDER tunnel -> $LOCAL_URL"
    case "$PROVIDER" in
      cloudflare) start_cloudflare "$RUN_LOG" ;;
      pinggy) start_pinggy "$RUN_LOG" ;;
      serveo) start_serveo "$RUN_LOG" ;;
      localhostrun) start_localhostrun "$RUN_LOG" ;;
      *) log "unknown tunnel provider: $PROVIDER"; continue ;;
    esac
    URL=""
    deadline=$(( $(date +%s) + QUICK_GRACE_SECS ))
    while [ "$(date +%s)" -lt "$deadline" ]; do
      case "$PROVIDER" in
        cloudflare) URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$RUN_LOG" 2>/dev/null | head -n1 || true)" ;;
        pinggy) URL="$(grep -Eo 'https://[a-zA-Z0-9-]+\.(run\.pinggy-free\.link|free\.pinggy\.net)' "$RUN_LOG" 2>/dev/null | head -n1 || true)" ;;
        serveo) URL="$(grep -Eo 'https://[a-zA-Z0-9.-]+\.serveousercontent\.com' "$RUN_LOG" 2>/dev/null | head -n1 || true)" ;;
        localhostrun) URL="$(grep -Eo 'https://[a-z0-9-]+\.app\.lhr\.life' "$RUN_LOG" 2>/dev/null | head -n1 || true)" ;;
      esac
      [ -n "$URL" ] && break
      kill -0 "$CPID" 2>/dev/null || break
      sleep 1
    done
    if [ -z "$URL" ]; then
      if [ "$PROVIDER" = "cloudflare" ] && grep -Eq '429|Too Many Requests|rate.?limit' "$RUN_LOG" 2>/dev/null; then
        RATE_LIMITED=1
        log "cloudflare quick-tunnel rate limited (429); backing off before retrying"
      else
        log "$PROVIDER did not produce a URL (provisioning failed/rate-limited); trying next provider"
      fi
      stop_provider
      FAIL_THIS_ROUND=$(( FAIL_THIS_ROUND + 1 ))
      continue
    fi
    if ! verify_public "$URL" 15 2; then
      log "$PROVIDER URL $URL failed external health; withholding it"
      stop_provider
      FAIL_THIS_ROUND=$(( FAIL_THIS_ROUND + 1 ))
      continue
    fi
    publish_url "$URL"
    BACKOFF=60
    RATE_LIMITED=0
    FAILS=0
    while kill -0 "$CPID" 2>/dev/null; do
      sleep "$CHECK_SECS"
      if ! kill -0 "$CPID" 2>/dev/null; then break; fi
      if health_once "$URL" && ws_once "$URL"; then
        FAILS=0
        status_write ok "$URL"
      else
        FAILS=$(( FAILS + 1 ))
        log "public health failed for $URL ($FAILS/$FAIL_LIMIT)"
        if [ "$FAILS" -ge "$FAIL_LIMIT" ]; then
          withdraw_url "public_health_dead"
          log "dead tunnel detected; dropping link and rebuilding"
          stop_provider
          break
        fi
      fi
    done
    stop_provider
    withdraw_url "tunnel_ended"
    log "$PROVIDER tunnel ended; rebuilding with a fresh verified URL"
    sleep 2
    break
  done
  if [ "$FAIL_THIS_ROUND" -ge "${#PROVIDER_LIST[@]}" ]; then
    # Jitter avoids synchronized retries: 0..25% of the current backoff.
    JITTER=$(( (RANDOM % (BACKOFF / 4 + 1)) ))
    WAIT=$(( BACKOFF + JITTER ))
    [ "$RATE_LIMITED" = "1" ] && [ "$BACKOFF" -lt 60 ] && BACKOFF=60
    log "all tunnel providers failed in this round (rate_limited=$RATE_LIMITED); backing off ${WAIT}s (base ${BACKOFF}s cap ${BACKOFF_CAP}s)"
    sleep "$WAIT"
    BACKOFF=$(( BACKOFF * 2 ))
    [ "$BACKOFF" -gt "$BACKOFF_CAP" ] && BACKOFF=$BACKOFF_CAP
    RATE_LIMITED=0
  fi
done
