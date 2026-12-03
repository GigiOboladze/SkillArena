#!/usr/bin/env bash
# Starts the SkillArena code runner in the foreground (start-local-windows.cmd
# runs this inside WSL; on a VPS use the systemd unit in runner/README.md).
# Listens on 127.0.0.1:8088 only. Refuses to start unless gVisor isolation is
# proven by its self-test.
set -euo pipefail
[ "$(id -u)" = 0 ] || exec sudo -E bash "$0" "$@" # needs the Docker daemon
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/docker-up.sh"
ensure_docker
pkill -f "node $HERE/server.mjs" 2>/dev/null || true # an older copy from a previous start
export RUNNER_TOKEN_FILE="${RUNNER_TOKEN_FILE:-$HERE/.runner-token}"
export PORT="${PORT:-8088}" HOST="${HOST:-127.0.0.1}"
[ -s "$RUNNER_TOKEN_FILE" ] || { echo "[runner] no token at $RUNNER_TOKEN_FILE - run setup-linux.sh first." >&2; exit 1; }
exec node "$HERE/server.mjs"
