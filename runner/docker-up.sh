#!/usr/bin/env bash
# Sourced by setup-linux.sh and start-runner.sh: make sure the Docker daemon is
# running (systemd on a VPS / WSL with systemd, the SysV service otherwise).
ensure_docker() {
  docker info >/dev/null 2>&1 && return 0
  if [ -d /run/systemd/system ]; then
    systemctl enable --now docker >/dev/null 2>&1 || systemctl start docker || true
  else
    service docker start >/dev/null 2>&1 || (nohup dockerd >/var/log/dockerd.log 2>&1 &)
  fi
  for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && return 0; sleep 1; done
  echo "[runner] Docker did not start (see 'journalctl -u docker' or /var/log/dockerd.log)." >&2
  return 1
}

restart_docker() {
  if [ -d /run/systemd/system ]; then
    systemctl restart docker
  elif service docker status >/dev/null 2>&1; then
    service docker restart >/dev/null
  else
    kill -HUP "$(pgrep -x dockerd)" 2>/dev/null || true # reloads daemon.json runtimes
  fi
  sleep 2
  ensure_docker
}
