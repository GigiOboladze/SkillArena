#!/usr/bin/env bash
# One-time setup of the SkillArena code runner on Ubuntu - a VPS, or Ubuntu in
# WSL 2 on Windows (setup-code-runner.cmd runs this for you). Safe to run again.
#
# Installs Docker + gVisor (runsc) + Node, registers gVisor with Docker with
# networking disabled, builds the sandbox image and creates the runner's secret
# token (runner/.runner-token, never committed). Every sandbox then runs under
# gVisor's own kernel; the runner refuses to start if that is not in effect.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Please run as root: sudo bash $0"; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/docker-up.sh"
log() { echo "[runner-setup] $*"; }
export DEBIAN_FRONTEND=noninteractive

log "1/7 installing packages (Docker, gVisor, Node.js)..."
apt-get update -qq
need=()
command -v docker >/dev/null || need+=(docker.io)
command -v node >/dev/null || need+=(nodejs)
command -v python3 >/dev/null || need+=(python3)
command -v openssl >/dev/null || need+=(openssl)
if ! command -v runsc >/dev/null && apt-cache show runsc >/dev/null 2>&1; then need+=(runsc); fi
[ ${#need[@]} -eq 0 ] || apt-get install -y -qq "${need[@]}" >/dev/null
if ! command -v runsc >/dev/null; then
  log "    gVisor isn't in this release's archive - adding gVisor's official repository"
  apt-get install -y -qq curl gnupg ca-certificates >/dev/null
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
    > /etc/apt/sources.list.d/gvisor.list
  apt-get update -qq && apt-get install -y -qq runsc >/dev/null
fi
node_major=$(node -p 'process.versions.node.split(".")[0]')
[ "$node_major" -ge 18 ] || { log "Node.js $node_major is too old (need 18+)."; exit 1; }
log "    docker $(docker --version | awk '{print $3}' | tr -d ,), $(runsc --version | head -1), node $(node -v)"

log "2/7 starting Docker..."
ensure_docker

log "3/7 choosing the gVisor platform for this machine..."
platform=""
for p in systrap ptrace; do
  # -k: a stalled gVisor ignores SIGTERM, so follow up with SIGKILL and clean up.
  if timeout -k 5 45 runsc --network=none --platform="$p" do /bin/true >/dev/null 2>&1; then platform=$p; break; fi
  log "    $p does not work here - trying the next platform"
  pkill -9 -f "runsc.*--platform=$p" 2>/dev/null || true
done
[ -n "$platform" ] || { log "gVisor cannot run on this machine (neither systrap nor ptrace works). Not continuing - the runner would refuse to start."; exit 1; }
log "    using platform: $platform"

log "4/7 registering gVisor with Docker (no network inside sandboxes)..."
mkdir -p /etc/docker
RUNSC="$(command -v runsc)" PLATFORM="$platform" python3 - <<'PY'
import json, os
p = "/etc/docker/daemon.json"
d = {}
if os.path.exists(p) and os.path.getsize(p):
    d = json.load(open(p))
d.setdefault("runtimes", {})["runsc"] = {
    "path": os.environ["RUNSC"],
    "runtimeArgs": ["--network=none", "--platform=" + os.environ["PLATFORM"]],
}
json.dump(d, open(p, "w"), indent=2)
PY
restart_docker
docker info --format '{{range $k, $v := .Runtimes}}{{$k}} {{end}}' | grep -qw runsc || { log "Docker did not pick up the runsc runtime."; exit 1; }

log "5/7 building the sandbox image (Node on Alpine, runs as nobody)..."
if ! docker build -q -t skillarena-js-sandbox:latest "$HERE/sandbox" >/dev/null; then
  log "    Docker Hub unreachable - building the image from this machine's Node instead"
  sh "$HERE/sandbox/build-offline.sh"
fi

log "6/7 proving a sandbox really runs under gVisor..."
probe() {
  timeout -k 5 90 docker run --rm --runtime=runsc --network none --read-only --user 65534:65534 \
    skillarena-js-sandbox:latest node -e 'console.log(require("fs").readFileSync("/proc/version","utf8").trim())' 2>&1
}
out=$(probe || true)
if [ -z "$out" ] || [ "$out" = "$(cat /proc/version)" ] || ! grep -q "^Linux version" <<<"$out"; then
  log "    first attempt failed ($out) - switching Docker to the cgroupfs driver (a known gVisor + systemd fix) and retrying"
  python3 - <<'PY'
import json
p = "/etc/docker/daemon.json"
d = json.load(open(p))
d["exec-opts"] = ["native.cgroupdriver=cgroupfs"]
json.dump(d, open(p, "w"), indent=2)
PY
  restart_docker
  out=$(probe || true)
fi
if [ -z "$out" ] || [ "$out" = "$(cat /proc/version)" ] || ! grep -q "^Linux version" <<<"$out"; then
  log "A gVisor sandbox could not be started on this machine: $out"
  log "Not continuing - the runner would refuse to start. See runner/README.md (Troubleshooting)."
  exit 1
fi
log "    ok - sandbox kernel: $out"

log "7/7 creating the runner's secret token..."
TOKEN_FILE="${RUNNER_TOKEN_FILE:-$HERE/.runner-token}"
if [ ! -s "$TOKEN_FILE" ]; then (umask 077; openssl rand -hex 32 > "$TOKEN_FILE"); log "    new token written to $TOKEN_FILE"; else log "    keeping the existing token"; fi

mkdir -p /etc/skillarena-runner && date -u > /etc/skillarena-runner/ready
log "done - start it with: bash $HERE/start-runner.sh"
