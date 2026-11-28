#!/usr/bin/env bash
# Run Plate Pusher locally with a demo account full of sample data.
#
#   scripts/web.sh              native dev: Go API on :8080 + Vite on :5173 (hot reload)
#   scripts/web.sh --docker     the e2e Docker stack behind Caddy (https://localhost:18443)
#   scripts/web.sh --lan        the Docker stack, also reachable from the local network
#   scripts/web.sh --no-seed    either mode, without creating the demo account or data
#
# Sign in as demo / demo-password-123 (made up; DEMO_USERNAME and DEMO_PASSWORD
# override them). Native data lives in .local/demo.db. See docs/demo-data.md.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

MODE=native
SEED=1
LAN=0
for arg in "$@"; do
  case "$arg" in
    --docker)   MODE=docker ;;
    --lan)      MODE=docker; LAN=1 ;;
    --no-seed)  SEED=0 ;;
    -h|--help)  sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $arg (see --help)" ;;
  esac
done

if [ "$MODE" = docker ]; then
  need docker "Install Docker Desktop."
  docker info >/dev/null 2>&1 || die "Docker isn't running. Start Docker Desktop."
  FILES=(-f compose.yml)
  if [ "$LAN" = 1 ]; then
    PLATE_PUSHER_LAN_SITES="$(lan_hosts)"
    [ -n "$PLATE_PUSHER_LAN_SITES" ] || die "Couldn't find this machine's LAN address. Set LAN_HOSTS, e.g. LAN_HOSTS=192.168.1.20"
    # The first IP address answers connections made by IP (they carry no SNI).
    PLATE_PUSHER_LAN_DEFAULT_SNI="$(tr ',' '\n' <<<"$PLATE_PUSHER_LAN_SITES" | tr -d ' ' | grep -E '^[0-9.]+$' | head -1 || true)"
    export PLATE_PUSHER_LAN_SITES PLATE_PUSHER_LAN_DEFAULT_SNI="${PLATE_PUSHER_LAN_DEFAULT_SNI:-localhost}"
    FILES+=(-f compose.lan.yml)
  fi
  say "Building and starting the e2e stack (the first build takes a few minutes)"
  (cd "$ROOT/e2e" && docker compose "${FILES[@]}" up -d --build --wait)
  if [ "$SEED" = 1 ]; then seed_demo "https://localhost:18443"; fi
  say "Up: https://localhost:18443 (accept Caddy's local certificate)."
  if [ "$LAN" = 1 ]; then
    IFS=, read -ra LAN_LIST <<<"$PLATE_PUSHER_LAN_SITES"
    for host in "${LAN_LIST[@]}"; do say "On the local network: https://${host// /}:18443"; done
    printf '\033[1;33mwarning:\033[0m anyone on this network can reach it%s. Use trusted networks only; scripts/web.sh --docker makes it local-only again.\n' \
      "$([ "$SEED" = 1 ] && printf ', and the demo password is in these docs')"
  fi
  say "Logs: cd e2e && docker compose logs -f; stop and delete its data: cd e2e && npm run stack:down"
  exit 0
fi

need node "brew install node"; need npm; need curl
build_api

cd "$ROOT/web"
if [ ! -d node_modules ]; then say "Installing web dependencies"; npm ci; fi
say "Generating API types from api/openapi.yaml"
npm run --silent gen:api

start_api
if [ "$SEED" = 1 ]; then
  ensure_demo_admin
  SEED_SKIP_USER_ADD=1 SEED_SIGN_IN_URL=http://localhost:5173 seed_demo "http://localhost:$API_PORT"
fi
say "Starting Vite: http://localhost:5173 (proxies /v1 to the API). Ctrl-C stops everything."
API_PROXY_TARGET="http://localhost:$API_PORT" npm run dev -- --host localhost
