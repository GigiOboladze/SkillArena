// Real grading through SkillArena's own grading path (src/lib/algorithms/judge.ts
// -> runner.ts -> the sandbox runner -> compare/verdict logic). Real programs,
// real sandbox, no mocks: proves each verdict a student can get is produced by
// actually running their code.
// Needs a running runner: ALGO_RUNNER_URL (default http://127.0.0.1:8088) and
// ALGO_RUNNER_TOKEN. Run with the react-server condition so "server-only" loads:
//   node --conditions=react-server --import tsx e2e/algorithms-grading.mjs
process.env.ALGO_RUNNER_URL ||= "http://127.0.0.1:8088";
if (!process.env.ALGO_RUNNER_TOKEN) { console.error("ALGO_RUNNER_TOKEN is required"); process.exit(1); }

const { gradeAgainst } = await import("../src/lib/algorithms/judge.ts");
const { aggregateStatus } = await import("../src/lib/algorithms/grading.ts");

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push({ name, pass: true }); console.log("PASS:", name); }
  catch (e) { results.push({ name, pass: false, e: e?.message || String(e) }); console.log("FAIL:", name, "-", e?.message || e); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const LIMITS = { timeLimitMs: 2000, memoryLimitMb: 128 };
let n = 0;
const kase = (input, expectedOutput, isHidden = false) => ({ id: `case-${++n}`, input, expectedOutput, isHidden });
const grade = (source, cases, limits = LIMITS) => gradeAgainst(source, cases, limits);
const verdicts = (g) => g.map((x) => x.verdict).join(",");

// A "sum each line" problem: several numbers per line in, one sum per line out.
const SUM_LINES = `const lines = require("fs").readFileSync(0, "utf8").split("\\n").filter((l) => l.trim());
for (const l of lines) console.log(l.trim().split(/\\s+/).map(Number).reduce((a, b) => a + b, 0));`;

await check("1. correct solution passes every case (multiple stdin inputs, each run independently)", async () => {
  const g = await grade(SUM_LINES, [kase("1 2\n", "3\n"), kase("10 20 30\n", "60\n"), kase("5\n-5\n7 8\n", "5\n-5\n15\n", true)]);
  assert(verdicts(g) === "PASSED,PASSED,PASSED", verdicts(g));
  assert(aggregateStatus(g.map((x) => x.verdict)) === "ACCEPTED", "not accepted");
});

await check("2. incorrect solution fails exactly the cases it gets wrong", async () => {
  const WRONG = `const lines = require("fs").readFileSync(0, "utf8").split("\\n").filter((l) => l.trim());
for (const l of lines) console.log(Number(l.trim().split(/\\s+/)[0]));`; // prints only the first number
  const g = await grade(WRONG, [kase("4\n", "4\n"), kase("1 2\n", "3\n"), kase("9 1\n", "10\n", true)]);
  assert(verdicts(g) === "PASSED,WRONG_ANSWER,WRONG_ANSWER", verdicts(g));
  assert(aggregateStatus(g.map((x) => x.verdict)) === "PARTIALLY_PASSED", "not partial");
});

await check("3+4. multiline stdin and multiline stdout are compared line by line (CRLF / trailing spaces tolerated)", async () => {
  const ECHO_UPPER = `const t = require("fs").readFileSync(0, "utf8"); process.stdout.write(t.toUpperCase());`;
  const g = await grade(ECHO_UPPER, [
    kase("ab\ncd\nef\n", "AB\nCD\nEF\n"),
    kase("x \r\ny\r\n", "X\nY"), // CRLF + trailing space in the program's output, none in expected
    kase("a\nb\n", "A\nC\n"), // second line differs
  ]);
  assert(verdicts(g) === "PASSED,PASSED,WRONG_ANSWER", verdicts(g));
});

await check("5. syntax errors are reported as a runtime error with the SyntaxError message", async () => {
  const g = await grade(`console.log("unterminated`, [kase("", "x\n")]);
  assert(g[0].verdict === "RUNTIME_ERROR", g[0].verdict);
  assert(/SyntaxError/.test(g[0].stderr), g[0].stderr.slice(0, 200));
});

await check("6. runtime errors are handled (thrown error, non-zero exit)", async () => {
  const g = await grade(`const o = null; console.log(o.x);`, [kase("", "1\n")]);
  assert(g[0].verdict === "RUNTIME_ERROR" && /TypeError/.test(g[0].stderr), `${g[0].verdict} ${g[0].stderr.slice(0, 120)}`);
  const g2 = await grade(`process.exit(3)`, [kase("", "")]);
  assert(g2[0].verdict === "RUNTIME_ERROR", g2[0].verdict);
});

await check("7. infinite loops are terminated as Time limit exceeded", async () => {
  const t0 = Date.now();
  const g = await grade(`while (true) {}`, [kase("", "1\n")], { timeLimitMs: 1000, memoryLimitMb: 64 });
  assert(g[0].verdict === "TIME_LIMIT_EXCEEDED", g[0].verdict);
  assert(Date.now() - t0 < 30_000, "took too long to stop");
});

await check("8. excessive output is cut off as Output limit exceeded (and stored output is clipped)", async () => {
  const g = await grade(`const s = "x".repeat(1000); for (;;) console.log(s);`, [kase("", "x\n")]);
  assert(g[0].verdict === "OUTPUT_LIMIT_EXCEEDED", g[0].verdict);
  assert(g[0].stdout.length <= 4100, `stored ${g[0].stdout.length} chars`);
});

await check("memory exhaustion is reported as Memory limit exceeded", async () => {
  const g = await grade(`const a = []; for (;;) a.push(new Array(1e6).fill(1));`, [kase("", "1\n")], { timeLimitMs: 5000, memoryLimitMb: 64 });
  assert(g[0].verdict === "MEMORY_LIMIT_EXCEEDED", g[0].verdict);
});

await check("a program cannot reach the network or SkillArena's secrets from inside the sandbox", async () => {
  const g = await grade(`const o = { env: Object.keys(process.env).filter((k) => /TOKEN|DATABASE|SECRET|PASSWORD/i.test(k)) };
require("net").connect(443, "1.1.1.1").on("connect", () => { o.net = "CONNECTED"; done(); }).on("error", (e) => { o.net = e.code; done(); }).setTimeout(1000, () => { o.net = "timeout"; done(); });
function done() { if (!o.out) { o.out = 1; console.log(JSON.stringify(o)); process.exit(0); } }`, [kase("", "")]);
  const o = JSON.parse(g[0].stdout);
  assert(o.net !== "CONNECTED", "network reachable");
  assert(o.env.length === 0, `secrets visible: ${o.env}`);
});

await check("12. runner failure is reported honestly (never turned into a verdict)", async () => {
  const saved = process.env.ALGO_RUNNER_URL;
  process.env.ALGO_RUNNER_URL = "http://127.0.0.1:9"; // nothing listens there
  try {
    let threw = null;
    try { await grade(SUM_LINES, [kase("1\n", "1\n")]); } catch (e) { threw = e; }
    assert(threw && threw.constructor.name === "RunnerUnavailableError" && threw.reason === "unreachable", String(threw));
  } finally {
    process.env.ALGO_RUNNER_URL = saved;
  }
  assert(aggregateStatus(["PASSED", "INTERNAL_ERROR"]) === "INTERNAL_ERROR", "internal error not surfaced");
});

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) for (const f of failed) console.log(" -", f.name, "::", f.e);
process.exit(failed.length ? 1 : 0);
