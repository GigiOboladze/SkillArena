// Execution tests for the sandbox runner (runner/server.mjs), talking to a real
// running runner over HTTP - no mocks. Needs:
//   ALGO_RUNNER_URL   (default http://127.0.0.1:8088)
//   ALGO_RUNNER_TOKEN (the runner's RUNNER_TOKEN)
// Run: npx tsx e2e/algorithms-runner.mjs
const URL_ = process.env.ALGO_RUNNER_URL || "http://127.0.0.1:8088";
const TOKEN = process.env.ALGO_RUNNER_TOKEN;
if (!TOKEN) { console.error("ALGO_RUNNER_TOKEN is required"); process.exit(1); }

const results = [];
const ok = (n) => { results.push({ n, pass: true }); console.log("PASS:", n); };
const fail = (n, e) => { results.push({ n, pass: false, e: String(e) }); console.log("FAIL:", n, "-", e); };
async function check(name, fn) { try { await fn(); ok(name); } catch (e) { fail(name, e?.message || e); } }
const assert = (c, m) => { if (!c) throw new Error(m); };

async function run(source, stdins, extra = {}, token = TOKEN) {
  const res = await fetch(`${URL_}/v1/run`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ language: "javascript", source, cases: stdins.map((stdin) => ({ stdin })), timeLimitMs: 2000, memoryLimitMb: 128, outputLimitBytes: 64 * 1024, ...extra }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, r: body.results || [] };
}
const READ = 'const input = require("fs").readFileSync(0, "utf8");';

await check("health endpoint is ready, reports gVisor isolation and reveals nothing else", async () => {
  const h = await (await fetch(`${URL_}/health`)).json();
  assert(h.ready === true && h.isolation === "gvisor" && Object.keys(h).length === 3, JSON.stringify(h));
});
await check("student code runs under gVisor's own kernel, not the host kernel", async () => {
  const { readFileSync } = await import("node:fs");
  const { body, r } = await run('console.log(require("fs").readFileSync("/proc/version","utf8").trim())', [""]);
  assert(body.isolation === "gvisor", `isolation=${body.isolation}`);
  const inside = r[0].stdout.trim();
  let host = "";
  try { host = readFileSync("/proc/version", "utf8").trim(); } catch {}
  assert(inside && inside !== host, `sandbox kernel "${inside}" equals host kernel`);
});
await check("missing or wrong token is rejected (401) and nothing runs", async () => {
  assert((await run("console.log(1)", [""], {}, "")).status === 401, "no token");
  assert((await run("console.log(1)", [""], {}, "x".repeat(48))).status === 401, "wrong token");
});
await check("1. correct solution: stdin is passed, stdout captured, exit 0", async () => {
  const { r } = await run(`${READ} const n = Number(input.trim()); console.log(n >= 50 ? "Passed" : "Failed");`, ["75\n", "10\n"]);
  assert(r[0].status === "exited" && r[0].exitCode === 0 && r[0].stdout === "Passed\n", JSON.stringify(r[0]));
  assert(r[1].stdout === "Failed\n", JSON.stringify(r[1]));
});
await check("2. wrong solution still runs normally (grading happens in the app)", async () => {
  const { r } = await run('console.log("wrong")', ["5"]);
  assert(r[0].status === "exited" && r[0].stdout === "wrong\n", JSON.stringify(r[0]));
});
await check("3. syntax error -> nonzero exit with the SyntaxError on stderr", async () => {
  const { r } = await run("const x = ;", [""]);
  assert(r[0].status === "exited" && r[0].exitCode !== 0 && /SyntaxError/.test(r[0].stderr), JSON.stringify(r[0]));
});
await check("4. runtime exception -> nonzero exit with the error on stderr", async () => {
  const { r } = await run("null.x", [""]);
  assert(r[0].exitCode !== 0 && /TypeError/.test(r[0].stderr), JSON.stringify(r[0]));
});
await check("5. infinite loop is stopped and reported as timeout", async () => {
  const t = Date.now();
  const { r } = await run("for(;;){}", [""], { timeLimitMs: 1000 });
  assert(r[0].status === "timeout", JSON.stringify(r[0]));
  assert(Date.now() - t < 8000, `took ${Date.now() - t}ms`);
});
await check("6. excessive output is cut off and reported as output_limit", async () => {
  const { r } = await run('for(;;) console.log("x".repeat(1000))', [""], { outputLimitBytes: 4096 });
  assert(r[0].status === "output_limit" && r[0].stdout.length <= 4096, `${r[0].status} ${r[0].stdout.length}`);
});
await check("7. empty stdout is reported as empty", async () => {
  const { r } = await run("const a = 1;", [""]);
  assert(r[0].status === "exited" && r[0].stdout === "", JSON.stringify(r[0]));
});
await check("8. multiline stdin and multiline output", async () => {
  const { r } = await run(`${READ} const [n, ...rest] = input.trim().split("\\n"); const nums = rest[0].split(" ").map(Number); console.log(n); console.log(nums.reduce((a,b)=>a+b,0)); console.log(Math.max(...nums));`, ["5\n10 20 30 40 50\n"]);
  assert(r[0].stdout === "5\n150\n50\n", JSON.stringify(r[0].stdout));
});
await check("9. multiple cases run independently - no state leaks between them", async () => {
  const src = `${READ} const fs = require("fs"); let seen = "none"; try { seen = fs.readFileSync("/tmp/leak", "utf8"); } catch {} try { fs.writeFileSync("/tmp/leak", input.trim()); } catch (e) { seen += " write:" + e.code; } globalThis.counter = (globalThis.counter || 0) + 1; console.log(seen, globalThis.counter);`;
  const { r } = await run(src, ["a", "b", "c"]);
  for (const x of r) assert(x.stdout.startsWith("none") && x.stdout.trim().endsWith(" 1"), `leak: ${x.stdout}`);
});
await check("10. memory exhaustion is stopped and reported as memory", async () => {
  const { r } = await run("const a = []; for (;;) a.push(new Array(1e6).fill(Math.random()));", [""], { memoryLimitMb: 64, timeLimitMs: 5000 });
  assert(r[0].status === "memory", JSON.stringify({ ...r[0], stderr: r[0].stderr.slice(0, 120) }));
});
await check("11. no network access from student code", async () => {
  const { r } = await run('require("net").connect(80, "1.1.1.1").on("error", e => console.log(e.code)).on("connect", () => console.log("CONNECTED"))', [""]);
  assert(r[0].stdout.trim() !== "CONNECTED" && /ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/.test(r[0].stdout), r[0].stdout);
});
await check("12. no access to the host filesystem, secrets or a writable root", async () => {
  const src = `const fs = require("fs"); const o = {};
    for (const p of ["/etc/shadow", "/root", "/var/run/docker.sock", "/proc/1/environ"]) { try { fs.readFileSync(p); o[p] = "READ"; } catch (e) { o[p] = e.code; } }
    try { fs.writeFileSync("/sandbox/x", "1"); o.write = "OK"; } catch (e) { o.write = e.code; }
    o.uid = process.getuid(); o.env = Object.keys(process.env).sort(); console.log(JSON.stringify(o));`;
  const { r } = await run(src, [""]);
  const o = JSON.parse(r[0].stdout);
  assert(o.uid === 65534, `uid ${o.uid}`);
  // gVisor reports the blocked write as EACCES (plain Linux: EROFS) - either way it was refused.
  assert(o.write === "EROFS" || o.write === "EACCES", `write ${o.write}`);
  assert(o["/var/run/docker.sock"] !== "READ" && o["/etc/shadow"] !== "READ", JSON.stringify(o));
  assert(!o.env.some((k) => /TOKEN|SECRET|DATABASE|PASSWORD|KEY/i.test(k)), `env ${o.env}`);
});
await check("13. a fork bomb is contained by the process limit", async () => {
  const src = 'const cp = require("child_process"); let n = 0, e = null; try { for (let i = 0; i < 500; i++) { cp.spawn(process.execPath, ["-e", "setTimeout(()=>{},3000)"]).on("error", () => {}); n++; } } catch (x) { e = x.code; } console.log("spawned", n, e);';
  const { r } = await run(src, [""], { timeLimitMs: 3000 });
  assert(["exited", "timeout", "memory"].includes(r[0].status), JSON.stringify(r[0]));
  const h = await (await fetch(`${URL_}/health`)).json(); assert(h.ready, "runner unhealthy after fork bomb");
});
await check("14. 20 concurrent submissions all complete correctly (bounded concurrency)", async () => {
  const jobs = Array.from({ length: 20 }, (_, i) => run(`${READ} console.log(Number(input) * 2)`, [String(i)]));
  const all = await Promise.all(jobs);
  all.forEach((x, i) => assert(x.status === 200 && x.r[0].stdout === `${i * 2}\n`, `job ${i}: ${x.status} ${JSON.stringify(x.r[0])}`));
});
await check("15. invalid requests are rejected without running anything", async () => {
  assert((await run("", [""])).status === 400, "empty source");
  assert((await run("x", [])).status === 400, "no cases");
  assert((await run("x".repeat(70 * 1024), [""])).status === 400, "huge source");
  const bad = await fetch(`${URL_}/v1/run`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ language: "python", source: "print(1)", cases: [{ stdin: "" }] }) });
  assert(bad.status === 400, "python accepted");
});
await check("16. no sandbox containers are left behind", async () => {
  const { execSync } = await import("node:child_process");
  await new Promise((r) => setTimeout(r, 1500));
  const left = execSync("docker ps -aq --filter label=skillarena-sandbox=1").toString().trim();
  assert(!left, `leftover containers: ${left}`);
});

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log("FAILURES:"); for (const f of failed) console.log(" -", f.n, "::", f.e); }
process.exit(failed.length ? 1 : 0);
