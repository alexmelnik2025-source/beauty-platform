#!/usr/bin/env bash
# Checks the app after a launch or an update: containers healthy, the API answers through the
# web server, the public HTTPS address opens. Usage: ./scripts/check.sh
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
COMPOSE=(docker compose --env-file .env -f compose.production.yml)
problems=0
ok() { printf '  OK   %s\n' "$1"; }
bad() {
  printf '  FAIL %s\n' "$1"
  problems=$((problems + 1))
}

url="$(grep -E '^APP_WEB_URL=' .env | cut -d= -f2- | tr -d '"')"
port="$(grep -E '^WEB_PORT=' .env | cut -d= -f2- | tr -d '"')"
port="${port:-3000}"

echo "Checking Beauty Platform"
# Both app images have health checks. A running process can still be unhealthy.
for attempt in {1..12}; do
  if ! states="$("${COMPOSE[@]}" ps --format '{{.Service}} {{.State}} {{.Health}}')"; then
    bad "Cannot read container health from Docker Compose"
    exit 1
  fi
  [[ $states == *" running starting"* && $attempt -lt 12 ]] || break
  sleep 5
done
for service in postgres api web; do
  state="$(awk -v s="$service" '$1 == s' <<< "$states")"
  if [[ $state == "$service running healthy" ]]; then
    ok "$state"
  else
    bad "$service is not healthy: ${state:-not running}"
  fi
done

# Allow a brief delay between container readiness and the proxy accepting traffic.
for attempt in {1..12}; do
  if curl -fsS --max-time 5 "http://127.0.0.1:$port/v1/health" > /dev/null 2>&1; then
    ok "API answers through the web server (127.0.0.1:$port/v1/health)"
    break
  fi
  if [[ $attempt -eq 12 ]]; then
    bad "API does not answer on 127.0.0.1:$port/v1/health — see: docker compose -f compose.production.yml logs api"
  else
    sleep 5
  fi
done
if curl -fsS --max-time 15 -o /dev/null "http://127.0.0.1:$port/pl/salons"; then
  ok "Web pages open (catalogue)"
else
  bad "Web page /pl/salons does not open — see: docker compose -f compose.production.yml logs web"
fi
if [ -n "$url" ] && curl -fsS -o /dev/null --max-time 15 "$url/v1/health"; then
  ok "Public address works: $url"
else
  bad "Public address $url does not open over HTTPS — check DNS (A record) and Caddy: journalctl -u caddy"
fi

if [ "$problems" -eq 0 ]; then
  echo "All good."
else
  echo "Problems: $problems"
  exit 1
fi
