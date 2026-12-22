#!/usr/bin/env bash
# Restores the API's database from a backup snapshot (docs/backups.md):
# stop the API, swap the snapshot in, start it and wait until it's healthy.
#
#   scripts/restore.sh plate-pusher-20261203T030000Z.db   a snapshot in the backup folder
#   scripts/restore.sh ./copy/plate-pusher-....db          a snapshot file on this machine
#   scripts/restore.sh --list                              list the snapshots in the backup folder
#
# Options (before the snapshot):
#   --project-dir DIR   the Compose project to restore (default: the repo root;
#                       the e2e stack is e2e/)
#   --yes               don't ask before replacing the database
#
# The current database is kept beside the new one as
# plate-pusher.db.pre-restore-<UTC time> (with its -wal/-shm, if any), so a
# restore can itself be undone. The swap runs in a throwaway container as the
# API's user (uid 65532) with the API's own volumes; nothing runs as root.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_DIR="$ROOT"
ASSUME_YES=0
LIST=0
SNAPSHOT=""
# A small pinned image with a shell (the API image has none). The same one the
# e2e stack's dbtool uses, so Dependabot keeps it current there.
TOOL_IMAGE="node:26-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5"

# Prints a progress line to standard output. $* is the message.
say()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }

# Prints an error to standard error and exits the script with status 1. $* is
# the message.
die()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --project-dir) PROJECT_DIR="$(cd "$2" && pwd)"; shift 2 ;;
    --yes) ASSUME_YES=1; shift ;;
    --list) LIST=1; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) [ -z "$SNAPSHOT" ] || die "one snapshot at a time"; SNAPSHOT="$1"; shift ;;
  esac
done

command -v docker >/dev/null || die "docker is required"

# Runs docker compose in the project's folder. $@ is the compose command and its
# arguments. Prints its output and returns its exit status.
dc() { (cd "$PROJECT_DIR" && docker compose "$@"); }

API_CONTAINER="$(dc ps -aq api)"
[ -n "$API_CONTAINER" ] || die "no api container in $PROJECT_DIR; start the stack once first (docker compose up -d)"

# Runs a throwaway container as the API's user, with the API container's volumes
# and no network. $@ is the rest of docker run's arguments: options, the image and
# its command. Passes standard input and output through and returns the command's
# exit status.
in_volumes() {
  docker run --rm -i --user 65532:65532 --network none --volumes-from "$API_CONTAINER" "$@"
}

if [ "$LIST" = 1 ]; then
  in_volumes "$TOOL_IMAGE" sh -c 'ls -l /backups | grep "plate-pusher-.*\.db$" || echo "(no snapshots)"'
  exit 0
fi
[ -n "$SNAPSHOT" ] || die "which snapshot? (scripts/restore.sh --list)"

DB_PATH="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$API_CONTAINER" | sed -n 's/^DB_PATH=//p')"
DB_PATH="${DB_PATH:-/data/plate-pusher.db}"

# The snapshot: a host file (mounted read-only) or a name in the backup folder.
MOUNT=()
if [ -f "$SNAPSHOT" ]; then
  MOUNT=(-v "$(cd "$(dirname "$SNAPSHOT")" && pwd)/$(basename "$SNAPSHOT"):/restore/snapshot.db:ro")
  SRC=/restore/snapshot.db
else
  case "$SNAPSHOT" in */*) die "no such file: $SNAPSHOT" ;; esac
  SRC="/backups/$SNAPSHOT"
fi

if [ "$ASSUME_YES" != 1 ]; then
  printf 'Replace the database of %s with %s? The API stops for a moment. [y/N] ' "$PROJECT_DIR" "$SNAPSHOT"
  read -r answer
  case "$answer" in y|Y|yes) ;; *) die "cancelled" ;; esac
fi

say "Checking the snapshot"
in_volumes ${MOUNT[@]+"${MOUNT[@]}"} -e SRC="$SRC" "$TOOL_IMAGE" sh -c '
  [ -f "$SRC" ] || { echo "no snapshot at $SRC" >&2; exit 1; }
  [ "$(head -c 15 "$SRC")" = "SQLite format 3" ] || { echo "$SRC is not a SQLite database" >&2; exit 1; }'

say "Stopping the API"
dc stop api

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
say "Swapping in the snapshot (the old database is kept as $(basename "$DB_PATH").pre-restore-$STAMP)"
in_volumes ${MOUNT[@]+"${MOUNT[@]}"} -e SRC="$SRC" -e DB="$DB_PATH" -e STAMP="$STAMP" "$TOOL_IMAGE" sh -euc '
  for ext in "" -wal -shm; do
    if [ -e "$DB$ext" ]; then mv "$DB$ext" "$DB.pre-restore-$STAMP$ext"; fi
  done
  cp "$SRC" "$DB.restoring"
  mv "$DB.restoring" "$DB"'

say "Starting the API (migrations run first)"
dc up -d --wait api

say "Restored $SNAPSHOT. Check it: sign in, open History and Admin → Status."
