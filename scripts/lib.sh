# Shared helpers for scripts/web.sh. Source it; don't run it.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$ROOT/.local"          # gitignored: built binary, dev database, logs
API_BIN="$LOCAL_DIR/pp-api"
API_PORT="${API_PORT:-8080}"
DEMO_DB="$LOCAL_DIR/demo.db"      # its own file, never mixed with .local/dev.db
DEMO_USERNAME="${DEMO_USERNAME:-demo}"
DEMO_PASSWORD="${DEMO_PASSWORD:-demo-password-123}"   # made up; local stacks only
PIDS=()

# Prints a progress line to standard output. $* is the message.
say()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }

# Prints an error to standard error and exits the script with status 1. $* is
# the message.
die()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

# Checks that a command is installed. $1 is the command, $2 an optional hint on
# how to install it. Returns 0 when it is there, else exits the script with
# status 1.
need() { command -v "$1" >/dev/null 2>&1 || die "$1 is required but not installed. ${2:-}"; }

# Stops every background process in PIDS and waits for them. Runs on exit,
# Ctrl-C and TERM (the trap below). Takes nothing and always returns 0.
cleanup() {
  trap - EXIT INT TERM
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# Builds the Go API into .local/pp-api ($API_BIN), creating the folder. Takes
# nothing. Exits the script when Go is missing; returns the build's status.
build_api() {
  need go "brew install go"
  mkdir -p "$LOCAL_DIR"
  say "Building the backend"
  (cd "$ROOT/backend" && go build -o "$API_BIN" ./cmd/api)
}

# The native API's environment (exported for the child). The rate limits are
# raised so the seed's burst of requests isn't throttled; this is for the
# local dev database only and never set in Compose or on the server. The API
# honours them only in test mode. Takes nothing. Sets and exports PORT, DB_PATH,
# APP_TEST_MODE, RATE_LIMIT_PER_IP and RATE_LIMIT_PER_USER (a limit already set
# is kept).
api_env() {
  export PORT="$API_PORT" DB_PATH="$DEMO_DB" APP_TEST_MODE=1
  export RATE_LIMIT_PER_IP="${RATE_LIMIT_PER_IP:-200/400}" RATE_LIMIT_PER_USER="${RATE_LIMIT_PER_USER:-200/400}"
}

# Runs the API in the background (migrations run on start) and waits up to about
# 20 seconds for /healthz. Takes nothing. Sets API_PID and adds it to PIDS, so
# cleanup stops it, and exports what api_env does. Returns 0 once the API is
# healthy; exits the script when the port is taken or the API doesn't start.
start_api() {
  if curl -fsS "http://localhost:$API_PORT/healthz" >/dev/null 2>&1; then
    die "Something already answers on port $API_PORT. Stop it or set API_PORT."
  fi
  api_env
  say "Starting the API on http://localhost:$API_PORT (log: .local/api.log)"
  "$API_BIN" >"$LOCAL_DIR/api.log" 2>&1 &
  API_PID=$!
  PIDS+=("$API_PID")
  for _ in $(seq 1 40); do
    curl -fsS "http://localhost:$API_PORT/healthz" >/dev/null 2>&1 && return 0
    kill -0 "$API_PID" 2>/dev/null || { tail -20 "$LOCAL_DIR/api.log"; die "API exited on start."; }
    sleep 0.5
  done
  tail -20 "$LOCAL_DIR/api.log"; die "API did not become healthy."
}

# Creates the demo admin in .local/demo.db if it doesn't exist yet (an existing
# username is left alone, so a changed password stays changed). The CLI reads
# the password from standard input when it isn't a terminal. Takes nothing and
# exports what api_env does. Prints a line only when it created the account, and
# returns 0 either way.
ensure_demo_admin() {
  api_env
  if printf '%s\n' "$DEMO_PASSWORD" | "$API_BIN" user add --username "$DEMO_USERNAME" --role admin --name "Demo Lifter" >/dev/null 2>&1; then
    say "Created the admin account $DEMO_USERNAME"
  fi
}

# This machine's addresses on the local network, comma-separated for Caddy:
# LAN_HOSTS if set ("10.0.0.5, my-mac.local"), else its IPv4 addresses and,
# on a Mac, its Bonjour name (<LocalHostName>.local). Takes nothing. Prints the
# list without a line break, or nothing when it finds none, and returns 0.
lan_hosts() {
  if [ -n "${LAN_HOSTS:-}" ]; then printf '%s' "$LAN_HOSTS"; return; fi
  local hosts=() ip name
  if command -v ipconfig >/dev/null 2>&1 && command -v scutil >/dev/null 2>&1; then
    for ifc in en0 en1; do ip="$(ipconfig getifaddr "$ifc" 2>/dev/null || true)"; [ -n "$ip" ] && hosts+=("$ip"); done
    name="$(scutil --get LocalHostName 2>/dev/null || true)"; [ -n "$name" ] && hosts+=("$name.local")
  elif command -v hostname >/dev/null 2>&1; then
    for ip in $(hostname -I 2>/dev/null || true); do case "$ip" in *:*) ;; *) hosts+=("$ip") ;; esac; done
  fi
  [ "${#hosts[@]}" -gt 0 ] || return 0
  local IFS=,; printf '%s' "${hosts[*]}" | sed 's/,/, /g'
}

# Installs the e2e package's dependencies (the seed uses its API helpers) unless
# they are there already. Takes nothing. Exits the script when Node or npm is
# missing; returns npm's status.
ensure_e2e_deps() {
  need node "brew install node"; need npm
  if [ ! -d "$ROOT/e2e/node_modules" ]; then say "Installing e2e dependencies"; (cd "$ROOT/e2e" && npm ci); fi
}

# Fills the demo account with sample data (e2e/support/seed.ts). Re-running
# leaves an account that already has data alone. $1 is the API's base URL;
# extra environment (SEED_SKIP_USER_ADD, SEED_SIGN_IN_URL) passes through.
# Returns the seed's exit status.
seed_demo() {
  ensure_e2e_deps
  say "Seeding demo data"
  (cd "$ROOT/e2e" && E2E_BASE_URL="$1" SEED_USERNAME="$DEMO_USERNAME" SEED_PASSWORD="$DEMO_PASSWORD" node support/seed.ts)
}
