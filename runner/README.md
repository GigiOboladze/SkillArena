# SkillArena code runner

This folder holds the **sandbox runner**: a small, separate service that runs
student JavaScript for the Algorithms feature. The SkillArena web app never
runs student code itself. It sends code plus stdin to this runner over an
authenticated connection. The runner runs every test case in a fresh container
under **gVisor**, a sandbox that gives each container its own user-space
kernel, so student code never talks to the real host kernel.

```
Browser ──> SkillArena web app ──(Bearer token)──> Runner (127.0.0.1:8088, or HTTPS on a VPS)
                                                    └─ docker run --runtime=runsc  (gVisor)  per test case
```

Until a runner is connected (`ALGO_RUNNER_URL` + `ALGO_RUNNER_TOKEN` on the web
app), code execution stays **off**. Students see "code execution isn't
available", admins can't validate or publish, nothing is graded and nothing is
faked.

## Why gVisor, and why not Judge0 / Piston

| | Judge0 | Piston | This runner |
|---|---|---|---|
| Isolation | `isolate` inside a **privileged** container | its own sandbox inside its container | each case in its own **gVisor** sandbox, unprivileged |
| Track record | three critical sandbox-escape CVEs in 2024 (fixed in 1.13.1) | last upstream change Feb 2025 | small (about 350 lines), fails closed, tested here |
| API auth | optional | none in upstream | required Bearer token, constant-time compare |

A plain Docker container shares the host's kernel, so one kernel bug becomes a
host escape. That isn't accepted here. The runner **refuses to start** unless
its self-test proves the sandbox runs under a separate kernel (gVisor, or Kata
Containers).

## What every test case gets

| Protection | How |
|---|---|
| Separate kernel | `--runtime=runsc` (gVisor). Checked at start-up (the sandbox's `/proc/version` must differ from the host's) and on **every run** (the container's actual runtime is verified; anything else is discarded as an internal error) |
| No network | gVisor runs with `--network=none` (no interface but loopback) **and** Docker `--network none` |
| Can't change files | read-only root filesystem; the code file is mounted read-only; only an 8 MB `noexec` `/tmp` |
| Not root | `--user 65534:65534` (nobody), `--cap-drop ALL`, `no-new-privileges` |
| Memory | `--memory` = `--memory-swap` = the challenge's limit (32–512 MB) and the V8 heap is capped below it, so it ends as *Memory limit exceeded* |
| Time | the program's own run time is compared with the limit. A backstop kill fires after the limit plus a start-up grace. If that kill hits a program that hadn't used its time yet (the host was slow), the result is an *internal error*, never blamed on the student |
| Processes / files | `--pids-limit 64`, `--cpus 1`, `ulimit nofile=64, fsize=1 MB, core=0` |
| Output flood | stdout is cut at the output limit, giving *Output limit exceeded* |
| No secrets | the container gets no environment from the host (`HOME=/tmp` only) |
| Overload | concurrency limit plus a bounded queue; when full the runner answers 429 ("busy") |
| Leftovers | containers are removed after each run; orphans (label `skillarena-sandbox=1`) are swept |
| Auth / exposure | `POST /v1/run` needs `Authorization: Bearer <token>`; listens on `127.0.0.1` only |

## Option A: on your Windows PC (local development)

1. Double-click **`setup-code-runner.cmd`** in the project folder, once.
   - If WSL 2 / Ubuntu 24.04 are missing, it installs them. Windows asks for
     administrator permission, and the first time it may ask you to restart
     the PC; then double-click the file again. Virtualization must be enabled
     in the BIOS/UEFI (it usually is).
   - Inside Ubuntu it runs `runner/setup-linux.sh`, which installs Docker,
     gVisor and Node, then proves a real gVisor sandbox runs.
   - It writes the secret to `runner\.runner-token`. That file is gitignored and
     never committed.
2. From then on **`start-local-windows.cmd` starts the runner automatically**
   (minimized window "SkillArena CODE RUNNER", log in `code-runner.log`). It
   also hands the website `ALGO_RUNNER_URL=http://127.0.0.1:8088` and the token
   through the process environment, so `.env` is never edited.

## Option B: a Linux server (VPS) for production

Any small Ubuntu 24.04 VPS works (1–2 vCPU, 2 GB RAM is plenty for a class).

```bash
# copy the runner/ folder to the server, e.g. /opt/skillarena-runner, then:
sudo bash /opt/skillarena-runner/setup-linux.sh      # Docker + gVisor + image + token
sudo cat /opt/skillarena-runner/.runner-token         # the value Railway needs
```

`/etc/systemd/system/skillarena-runner.service`:

```ini
[Unit]
Description=SkillArena code runner (gVisor)
After=docker.service
Requires=docker.service

[Service]
ExecStart=/bin/bash /opt/skillarena-runner/start-runner.sh
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now skillarena-runner
curl -s http://127.0.0.1:8088/health     # {"ok":true,"ready":true,"isolation":"gvisor"}
```

Put HTTPS in front with Caddy (point `runner.yourdomain.com` at the server):

```
runner.yourdomain.com {
    request_body {
        max_size 2MB
    }
    reverse_proxy 127.0.0.1:8088
}
```

Allow only ports 22/80/443 (`ufw allow 22,80,443/tcp && ufw enable`). Then in
the Railway service's **Variables** set `ALGO_RUNNER_URL=https://runner.yourdomain.com`
and `ALGO_RUNNER_TOKEN=<the token>`. The web app refuses a non-HTTPS runner
URL unless it is localhost, and only accepts results that report gVisor/Kata
isolation.

### Why not on Railway itself?

Railway services can't start containers or use a runtime like gVisor, because
privileged containers, the Docker socket and nested virtualization are not
offered. Railway *Sandboxes* (isolated VMs) exist, but every sandbox has
outbound internet access with no "no network" mode, so on their own they don't
meet the isolation rules here. Running this runner *inside* a long-lived
Railway Sandbox VM may be possible but hasn't been tested. Until then, use a
separate VPS.

## Files

| File | Purpose |
|---|---|
| `server.mjs` | the runner (no npm dependencies; Node 18+) |
| `setup-linux.sh` | one-time install: Docker, gVisor (Ubuntu archive or gVisor's repository), image, token |
| `start-runner.sh` | starts the runner (stops an older copy first) |
| `docker-up.sh` | helper: start/restart the Docker daemon (systemd or not) |
| `sandbox/Dockerfile` | the sandbox image: Node 22 on Alpine, no package managers, user `nobody` |
| `sandbox/build-offline.sh` | builds an equivalent image from the host's `node` when Docker Hub is unreachable |

## Runner environment variables

| Variable | Default | Meaning |
|---|---|---|
| `RUNNER_TOKEN` / `RUNNER_TOKEN_FILE` | required (≥ 24 chars) | the shared secret, or a file holding it (`start-runner.sh` uses `runner/.runner-token`) |
| `PORT` / `HOST` | `8088` / `127.0.0.1` | where to listen (keep it local; use a TLS proxy for remote access) |
| `RUNNER_DOCKER_RUNTIME` | `runsc` | must be gVisor or Kata; `runc` (plain Docker) is refused |
| `RUNNER_IMAGE` | `skillarena-js-sandbox:latest` | sandbox image |
| `RUNNER_MAX_CONCURRENCY` | number of CPUs | sandboxes running at once |
| `RUNNER_MAX_QUEUE` | `200` | waiting test cases before answering 429 |
| `RUNNER_STARTUP_GRACE_MS` | `5000` | sandbox boot time allowed before the backstop kill |
| `RUNNER_WORKDIR` | `$TMPDIR/skillarena-runner` | where code files are written briefly |

## API

`GET /health` → `{"ok":true,"ready":true,"isolation":"gvisor"}` (no auth, nothing else).

`POST /v1/run` (Bearer token) with
`{"language":"javascript","source":"...","cases":[{"stdin":"..."}],"timeLimitMs":2000,"memoryLimitMb":128,"outputLimitBytes":65536}`
→ `{"runtime":{"language":"javascript","version":"v22.x"},"isolation":"gvisor","results":[{"status":"exited|timeout|memory|output_limit|internal","exitCode":0,"stdout":"...","stderr":"...","durationMs":41}]}`

Hard caps: body 2 MB, source 64 KB, stdin 256 KB per case, 100 cases, time
200–10 000 ms, memory 32–512 MB. The runner never receives expected outputs;
grading happens in the web app, so hidden answers never leave its database.

## Testing a runner

```bash
ALGO_RUNNER_URL=... ALGO_RUNNER_TOKEN=... npx tsx e2e/algorithms-runner.mjs            # 19 sandbox checks
ALGO_RUNNER_URL=... ALGO_RUNNER_TOKEN=... npm run test:algorithms:grading              # 10 real grading checks via the app's judge
```

## Troubleshooting

- **"SANDBOX SELF-TEST FAILED"**: the runner refuses to run code. The message
  says why (e.g. "sandbox shares the host kernel" means gVisor isn't in
  effect). Re-run `setup-linux.sh`.
- **gVisor hangs on some VMs**: `setup-linux.sh` tries gVisor's `systrap`
  platform first and falls back to `ptrace` (slower, about 2–3 s per test
  case, but works almost everywhere).
- **Containers fail to start under WSL/systemd**: `setup-linux.sh` switches
  Docker to the `cgroupfs` driver automatically if the first sandbox fails.
- **Website says "temporarily unavailable"**: the runner isn't reachable.
  Check the "SkillArena CODE RUNNER" window / `code-runner.log`.
