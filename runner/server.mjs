#!/usr/bin/env node
// SkillArena code runner - executes untrusted student JavaScript in throw-away,
// locked-down containers under a SANDBOXED container runtime (gVisor "runsc" by
// default; Kata Containers also accepted). Plain Docker (runc) shares the host
// kernel and is refused. Runs on its OWN Linux host (never inside the
// SkillArena web app or on Railway). Zero npm dependencies; needs Node 20+,
// Docker and gVisor. See runner/README.md.
//
//   POST /v1/run   (Authorization: Bearer $RUNNER_TOKEN)
//     { language: "javascript", source, cases: [{ stdin }], timeLimitMs,
//       memoryLimitMb, outputLimitBytes }
//   -> { runtime: { language, version }, isolation, results: [{ status,
//        exitCode, stdout, stderr, durationMs }] }
//   GET /health  -> { ok, ready, isolation } (no auth, no other details)
//
// The runner never receives expected outputs: it only executes and reports.
// Grading/comparison happens in the web app.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";

const env = process.env;
const PORT = Number(env.PORT || 8088);
const HOST = env.HOST || "127.0.0.1"; // expose through a TLS reverse proxy, not directly
// The shared secret: RUNNER_TOKEN, or read from RUNNER_TOKEN_FILE (keeps it out
// of process listings; setup-linux.sh creates runner/.runner-token).
const TOKEN = (env.RUNNER_TOKEN || (env.RUNNER_TOKEN_FILE ? readFileSync(env.RUNNER_TOKEN_FILE, "utf8") : "")).trim();
const IMAGE = env.RUNNER_IMAGE || "skillarena-js-sandbox:latest";
// The container runtime every sandbox runs under. It MUST give each sandbox its
// own kernel boundary: gVisor ("runsc", the default) or Kata Containers. Plain
// Docker ("runc") is not accepted - a kernel bug would be a host escape.
const DOCKER_RUNTIME = env.RUNNER_DOCKER_RUNTIME || "runsc";
const SANDBOXED_RUNTIME = /^(runsc|kata(-[a-z0-9]+)*|io\.containerd\.(runsc|kata)\.v[0-9]+)$/;
const ISOLATION = /kata/.test(DOCKER_RUNTIME) ? "kata" : "gvisor";
const MAX_CONCURRENCY = Math.max(1, Number(env.RUNNER_MAX_CONCURRENCY || Math.max(1, os.cpus().length)));
const MAX_QUEUE = Math.max(1, Number(env.RUNNER_MAX_QUEUE || 200)); // waiting test-case executions
const WORKDIR = env.RUNNER_WORKDIR || path.join(os.tmpdir(), "skillarena-runner");
// Sandbox start-up (gVisor boot) before the time limit counts. Only the backstop
// kill uses this; whether a program exceeded its limit is decided from the
// sandbox's own start/finish times, so a slow start is never blamed on the student.
const STARTUP_GRACE_MS = Number(env.RUNNER_STARTUP_GRACE_MS || 5000);

// Hard ceilings, whatever the caller asks for.
const LIMITS = {
  bodyBytes: 2 * 1024 * 1024,
  sourceBytes: 64 * 1024,
  stdinBytes: 256 * 1024,
  cases: 100,
  timeLimitMs: [200, 10_000],
  memoryLimitMb: [32, 512],
  outputLimitBytes: [1024, 1024 * 1024],
  stderrBytes: 8 * 1024,
};
const LABEL = "skillarena-sandbox=1";

if (TOKEN.length < 24) {
  console.error("RUNNER_TOKEN must be set to a random secret of at least 24 characters.");
  process.exit(1);
}
if (!SANDBOXED_RUNTIME.test(DOCKER_RUNTIME)) {
  console.error(`RUNNER_DOCKER_RUNTIME="${DOCKER_RUNTIME}" is not a sandboxed runtime. Use gVisor ("runsc") or Kata Containers - ` +
    "plain Docker shares the host kernel and is not accepted for untrusted code.");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// helpers
function docker(args, { input, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve) => {
    const child = execFile("docker", args, { timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) })
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

function clamp(v, [lo, hi], dflt) {
  const n = Number.isFinite(Number(v)) ? Math.round(Number(v)) : dflt;
  return Math.min(hi, Math.max(lo, n));
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// Bounded concurrency: at most MAX_CONCURRENCY containers at once, at most
// MAX_QUEUE waiting. Callers past the queue limit are told the runner is busy.
let active = 0;
const waiters = [];
function acquire() {
  if (active < MAX_CONCURRENCY) {
    active++;
    return Promise.resolve();
  }
  if (waiters.length >= MAX_QUEUE) return Promise.reject(Object.assign(new Error("busy"), { busy: true }));
  return new Promise((resolve) => waiters.push(resolve));
}
function release() {
  const next = waiters.shift();
  if (next) next();
  else active--;
}

// ---------------------------------------------------------------------------
// one execution = one fresh container
async function runCase({ dir, stdin, timeLimitMs, memoryLimitMb, outputLimitBytes }) {
  const name = `sbx-${crypto.randomUUID()}`;
  const heapMb = Math.max(16, Math.floor(memoryLimitMb * 0.75));
  const args = [
    "run", "-i", "--name", name, "--label", LABEL,
    "--network", "none", // no network at all
    "--read-only", // immutable root filesystem
    "--tmpfs", "/tmp:rw,size=8m,noexec,nosuid,nodev",
    "--cap-drop", "ALL", // no Linux capabilities
    "--security-opt", "no-new-privileges", // no setuid escalation
    "--user", "65534:65534", // nobody
    "--memory", `${memoryLimitMb}m`, "--memory-swap", `${memoryLimitMb}m`,
    "--pids-limit", "64", // no fork bombs
    "--cpus", "1",
    "--ulimit", "nofile=64:64",
    "--ulimit", "fsize=1048576:1048576",
    "--ulimit", "core=0:0",
    "--hostname", "sandbox",
    "--env", "HOME=/tmp", "--env", "NODE_OPTIONS=",
    "--workdir", "/sandbox",
    "-v", `${path.join(dir, "main.js")}:/sandbox/main.js:ro`,
    "--runtime", DOCKER_RUNTIME, // gVisor/Kata: the sandbox gets its own kernel
    // Run node directly: the official node images' entrypoint is a shell script,
    // which would run first and add variables to the program's environment.
    "--entrypoint", "node",
    IMAGE,
    `--max-old-space-size=${heapMb}`, "/sandbox/main.js",
  ];

  const started = Date.now();
  const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
  const out = [];
  let outBytes = 0;
  let outputExceeded = false;
  const err = [];
  let errBytes = 0;
  let timedOut = false;
  let spawnError = null;

  const kill = () => execFile("docker", ["kill", name], () => {});
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeLimitMs + STARTUP_GRACE_MS);

  child.stdout.on("data", (chunk) => {
    if (outputExceeded) return;
    outBytes += chunk.length;
    if (outBytes > outputLimitBytes) {
      outputExceeded = true;
      out.push(chunk.subarray(0, Math.max(0, chunk.length - (outBytes - outputLimitBytes))));
      kill();
      return;
    }
    out.push(chunk);
  });
  child.stderr.on("data", (chunk) => {
    if (errBytes >= LIMITS.stderrBytes) return;
    errBytes += chunk.length;
    err.push(chunk);
  });
  child.stdin.on("error", () => {}); // program may exit before reading all input
  child.stdin.end(stdin);

  const exitCode = await new Promise((resolve) => {
    child.on("error", (e) => { spawnError = e; resolve(null); });
    child.on("close", (code) => resolve(code));
  });
  clearTimeout(timer);

  // Authoritative container state (OOM flag, real run time, which runtime it
  // actually ran under), then remove it.
  const inspect = await docker(["inspect", "--format", "{{.HostConfig.Runtime}}\t{{json .State}}", name]);
  await docker(["rm", "-f", name]);
  let state = null;
  const [usedRuntime, stateJson] = inspect.stdout.trim().split("\t");
  try { state = JSON.parse(stateJson); } catch {}
  // Fail closed: a result from anything but the sandboxed runtime is discarded.
  if (state && usedRuntime !== DOCKER_RUNTIME) {
    console.error(`container ${name} ran under "${usedRuntime}", not "${DOCKER_RUNTIME}" - result discarded`);
    return { status: "internal", exitCode: null, stdout: "", stderr: "", durationMs: 0 };
  }

  const stdout = Buffer.concat(out).toString("utf8");
  const stderr = Buffer.concat(err).toString("utf8").slice(0, LIMITS.stderrBytes);
  let durationMs = Date.now() - started;
  if (state?.StartedAt && state?.FinishedAt && !state.FinishedAt.startsWith("0001")) {
    const d = Date.parse(state.FinishedAt) - Date.parse(state.StartedAt);
    if (Number.isFinite(d) && d >= 0) durationMs = d;
  }

  if (spawnError || (!state && exitCode === null)) {
    return { status: "internal", exitCode: null, stdout: "", stderr: "", durationMs };
  }
  // Docker itself failed to create/start the container (125/126/127 with no state).
  if (!state || (state.ExitCode === undefined && exitCode >= 125)) {
    return { status: "internal", exitCode, stdout: "", stderr: "", durationMs };
  }
  const code = typeof state.ExitCode === "number" ? state.ExitCode : exitCode;
  let status = "exited";
  if (outputExceeded) status = "output_limit";
  else if (state.OOMKilled || /heap out of memory|Allocation failed/i.test(stderr)) status = "memory";
  // Killed by the backstop although the program itself hadn't used its time yet:
  // the sandbox was slow to start (host overloaded). Not the student's fault.
  else if (timedOut && durationMs < timeLimitMs) status = "internal";
  else if (timedOut || durationMs > timeLimitMs) status = "timeout";
  return { status, exitCode: code, stdout, stderr, durationMs };
}

async function runBatch(body) {
  const source = String(body.source ?? "");
  const cases = Array.isArray(body.cases) ? body.cases : [];
  if (body.language !== "javascript") throw httpError(400, "unsupported language");
  if (!source.trim()) throw httpError(400, "empty source");
  if (Buffer.byteLength(source) > LIMITS.sourceBytes) throw httpError(400, "source too large");
  if (cases.length === 0 || cases.length > LIMITS.cases) throw httpError(400, "bad case count");
  for (const c of cases) {
    if (typeof c?.stdin !== "string" || Buffer.byteLength(c.stdin) > LIMITS.stdinBytes) throw httpError(400, "bad stdin");
  }
  const opts = {
    timeLimitMs: clamp(body.timeLimitMs, LIMITS.timeLimitMs, 2000),
    memoryLimitMb: clamp(body.memoryLimitMb, LIMITS.memoryLimitMb, 128),
    outputLimitBytes: clamp(body.outputLimitBytes, LIMITS.outputLimitBytes, 64 * 1024),
  };

  // The program file lives in a private temp dir, mounted read-only.
  await fs.mkdir(WORKDIR, { recursive: true, mode: 0o711 });
  const dir = await fs.mkdtemp(path.join(WORKDIR, "job-"));
  try {
    await fs.chmod(dir, 0o755);
    await fs.writeFile(path.join(dir, "main.js"), source, { mode: 0o444 });
    const results = await Promise.all(
      cases.map(async (c) => {
        await acquire();
        try {
          return await runCase({ dir, stdin: c.stdin, ...opts });
        } finally {
          release();
        }
      })
    );
    return { runtime: { language: "javascript", version: runtimeVersion }, isolation: ISOLATION, results };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

// ---------------------------------------------------------------------------
// Fail closed: before serving anything, prove the sandbox really isolates.
let ready = false;
let runtimeVersion = "unknown";

async function selfTest() {
  const probe = `
    const r = {};
    try { require("fs").writeFileSync("/sandbox/x", "x"); r.fs = "writable"; } catch (e) { r.fs = e.code; }
    try { require("fs").appendFileSync("/sandbox/main.js", "x"); r.code = "writable"; } catch (e) { r.code = e.code; }
    r.uid = process.getuid();
    try { r.kernel = require("fs").readFileSync("/proc/version", "utf8").trim(); } catch (e) { r.kernel = "unreadable"; }
    r.ifaces = Object.keys(require("os").networkInterfaces());
    r.env = Object.keys(process.env).filter((k) => !["PATH", "HOSTNAME", "HOME", "NODE_OPTIONS", "NODE_VERSION", "YARN_VERSION"].includes(k));
    const s = require("net").connect(53, "1.1.1.1");
    s.setTimeout(1500, () => { r.net = "timeout"; s.destroy(); done(); });
    s.on("error", (e) => { r.net = e.code; done(); });
    s.on("connect", () => { r.net = "CONNECTED"; s.destroy(); done(); });
    function done() { if (!r.out) { r.out = 1; console.log(JSON.stringify(r)); } }
  `;
  const res = await runBatch({ language: "javascript", source: probe, cases: [{ stdin: "" }], timeLimitMs: 4000, memoryLimitMb: 64 });
  const r0 = res.results[0];
  let p = null;
  try { p = JSON.parse(r0.stdout.trim()); } catch {}
  const problems = [];
  const info = await docker(["info", "--format", "{{range $k, $v := .Runtimes}}{{$k}} {{end}}"]);
  if (!info.stdout.split(/\s+/).includes(DOCKER_RUNTIME)) {
    problems.push(`Docker has no "${DOCKER_RUNTIME}" runtime registered (install gVisor and add it to /etc/docker/daemon.json - see runner/README.md)`);
  }
  const hostKernel = await fs.readFile("/proc/version", "utf8").then((t) => t.trim()).catch(() => "");
  if (!p) problems.push(`probe produced no result (${r0.status}: ${r0.stderr.slice(0, 200)})`);
  else {
    // gVisor reports a blocked write as EACCES where Linux reports EROFS - both mean "not writable".
    const blocked = (code) => code === "EROFS" || code === "EACCES";
    if (!blocked(p.fs)) problems.push(`filesystem is writable (${p.fs})`);
    if (!blocked(p.code)) problems.push(`the program file is writable (${p.code})`);
    if (p.uid === 0) problems.push("runs as root");
    if (p.net === "CONNECTED") problems.push("network reachable");
    if (p.env.length) problems.push(`unexpected environment variables: ${p.env.join(",")}`);
    if (!hostKernel || p.kernel === hostKernel) problems.push("sandbox shares the host kernel - the sandboxed runtime is not in effect");
    if (p.ifaces.some((i) => i !== "lo")) problems.push(`sandbox has network interfaces: ${p.ifaces.join(",")}`);
  }
  const ver = await runBatch({ language: "javascript", source: "console.log(process.version)", cases: [{ stdin: "" }], timeLimitMs: 4000, memoryLimitMb: 64 });
  runtimeVersion = ver.results[0].stdout.trim() || "unknown";
  return problems;
}

async function sweepOrphans() {
  const ps = await docker(["ps", "-aq", "--filter", `label=${LABEL}`]);
  const ids = ps.stdout.split(/\s+/).filter(Boolean);
  if (ids.length) await docker(["rm", "-f", ...ids]);
}

// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const send = (status, obj) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(obj));
  };
  try {
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true, ready, isolation: ISOLATION });
    if (req.method !== "POST" || req.url !== "/v1/run") return send(404, { error: "not found" });
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Bearer ") || !safeEqual(auth.slice(7), TOKEN)) return send(401, { error: "unauthorized" });
    if (!ready) return send(503, { error: "sandbox not ready" });

    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > LIMITS.bodyBytes) return send(413, { error: "payload too large" });
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400, { error: "invalid json" }); }
    return send(200, await runBatch(body));
  } catch (e) {
    if (e?.busy) return send(429, { error: "busy" });
    if (e?.status) return send(e.status, { error: e.message });
    console.error("runner error", e);
    return send(500, { error: "runner error" });
  }
});
server.requestTimeout = 120_000;

await sweepOrphans();
setInterval(() => { if (active === 0) sweepOrphans().catch(() => {}); }, 60_000).unref();
const problems = await selfTest().catch((e) => [`self-test crashed: ${e.message}`]);
if (problems.length) {
  console.error("SANDBOX SELF-TEST FAILED - refusing to execute code:\n - " + problems.join("\n - "));
  process.exit(2);
}
ready = true;
server.listen(PORT, HOST, () => {
  console.log(`SkillArena runner ready on http://${HOST}:${PORT} (image ${IMAGE}, node ${runtimeVersion}, isolation ${ISOLATION} via "${DOCKER_RUNTIME}", concurrency ${MAX_CONCURRENCY})`);
});
