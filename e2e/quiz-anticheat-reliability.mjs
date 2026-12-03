// Quiz anti-cheat RELIABILITY matrix (2026-12-02). Verifies database state,
// not just the UI: 0/1/2/3 switches, rapid + duplicate + concurrent reports,
// refresh at every stage, submit-vs-violation races, slow network, offline,
// lost responses with retry, a departure queued across a reload, multiple
// tabs, CSRF/auth on the endpoint, healing of legacy over-limit attempts and
// ArenaPoints reward correctness (FAILED earns nothing).
//
// LOCAL / DISPOSABLE DATABASE ONLY (qa-lib refuses anything else). Needs a
// running production-mode app at SMOKE_BASE_URL.
import { prisma, login, check, assert, finish, BASE, getBrowser } from "./qa-lib.mjs";
import { makeQuizFixture, dropFixture, QA_PW } from "./qa-fixture.mjs";

const MAX = 2; // QUIZ_MAX_TAB_SWITCHES - the 3rd departure fails
const fx = await makeQuizFixture("ar" + Date.now().toString(36), { students: 16, questions: 3 });
const quizUrl = `${BASE}/quiz/${fx.quiz.id}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const attemptOf = (sid) => prisma.quizAttempt.findUnique({ where: { studentId_homeworkId: { studentId: sid, homeworkId: fx.quiz.id } } });
const eventsOf = async (sid) => {
  const a = await attemptOf(sid);
  if (!a) return { hidden: 0, failed: 0 };
  const ev = await prisma.quizAttemptEvent.groupBy({ by: ["type"], where: { attemptId: a.id }, _count: true });
  const n = (t) => ev.find((e) => e.type === t)?._count ?? 0;
  return { hidden: n("TAB_HIDDEN"), failed: n("FAILED") };
};
/** Polls the DB until `pred(attempt)` holds (or times out) - reports are async. */
async function waitDb(sid, pred, ms = 8000) {
  const end = Date.now() + ms;
  let a;
  while (Date.now() < end) {
    a = await attemptOf(sid);
    if (a && pred(a)) return a;
    await sleep(150);
  }
  return a;
}

let nextStudent = 0;
async function startStudent() {
  const st = fx.students[nextStudent++];
  const s = await login(st.username, QA_PW);
  const p = s.page;
  p.on("dialog", (d) => d.accept()); // submit confirm()
  await p.goto(quizUrl);
  await Promise.all([p.waitForURL(`${quizUrl}/q/0`), p.getByRole("button", { name: "Enter Arena" }).click()]);
  await p.waitForLoadState("networkidle");
  return { st, s, p };
}

const hide = (p) =>
  p.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
const show = (p) =>
  p.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
/** One real departure: hidden long enough to pass the 400ms confirm window, then back. */
async function departure(p, awayMs = 700) {
  await hide(p);
  await p.waitForTimeout(awayMs);
  await show(p);
}
async function api(cookies, body, { origin = BASE, withCookie = true } = {}) {
  const res = await fetch(`${quizUrl}/integrity`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      ...(origin ? { origin } : {}),
      ...(withCookie ? { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") } : {}),
    },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
}
const rid = () => crypto.randomUUID().replace(/-/g, "");
const chipText = (p) => p.locator(".sa-qt-tabs-chip").innerText();

try {
  // ---------------------------------------------------------------- 0 / 1 / 2 / 3
  await check("0 switches: submit completes with the real score (correct answer counted)", async () => {
    const { st, p } = await startStudent();
    await p.getByRole("button", { name: "opt 1.1" }).click(); // q0 correct = option 0
    await p.waitForLoadState("networkidle");
    await p.goto(`${quizUrl}/review`);
    await Promise.all([p.waitForURL(`${quizUrl}/result`), p.getByRole("button", { name: "Submit quiz", exact: true }).click().then(() => p.getByRole("button", { name: "Yes, submit quiz" }).click())]);
    const a = await attemptOf(st.id);
    assert(a.status === "COMPLETED" && a.score === 1 && a.tabSwitchCount === 0, JSON.stringify(a));
    globalThis.__completedStudent = st;
  });

  let mid;
  await check("1 switch: counted once (server + chip), warning shown", async () => {
    mid = await startStudent();
    await departure(mid.p);
    const a = await waitDb(mid.st.id, (x) => x.tabSwitchCount === 1);
    assert(a.tabSwitchCount === 1 && a.status === "IN_PROGRESS", JSON.stringify(a));
    await mid.p.waitForFunction(() => /1\s*\/\s*3/.test(document.querySelector(".sa-qt-tabs-chip")?.textContent || ""));
    assert((await mid.p.locator(".sa-qt-tabs-msg").innerText()).includes("Warning"), "no warning");
  });
  await check("refresh at 1 switch: not counted, not reset", async () => {
    for (let i = 0; i < 2; i++) { await mid.p.reload(); await mid.p.waitForLoadState("networkidle"); }
    await sleep(800);
    const a = await attemptOf(mid.st.id);
    assert(a.tabSwitchCount === 1, `count=${a.tabSwitchCount}`);
    assert(/1\s*\/\s*3/.test(await chipText(mid.p)), "chip");
  });
  await check("2 switches: final warning, still in progress", async () => {
    await departure(mid.p);
    const a = await waitDb(mid.st.id, (x) => x.tabSwitchCount === 2);
    assert(a.tabSwitchCount === 2 && a.status === "IN_PROGRESS", JSON.stringify(a));
    await mid.p.waitForFunction(() => /Final warning/.test(document.body.innerText));
  });
  await check("refresh at 2 switches: not counted, not reset", async () => {
    await mid.p.reload(); await mid.p.waitForLoadState("networkidle"); await sleep(800);
    const a = await attemptOf(mid.st.id);
    assert(a.tabSwitchCount === 2 && a.status === "IN_PROGRESS", JSON.stringify(a));
  });
  await check("3rd switch: FAILED atomically (score 0, reason, 3 TAB_HIDDEN + 1 FAILED) and result shown without manual refresh", async () => {
    await hide(mid.p);
    await mid.p.waitForTimeout(700);
    await show(mid.p);
    await mid.p.waitForURL(`${quizUrl}/result`, { timeout: 10000 });
    const a = await attemptOf(mid.st.id);
    assert(a.status === "FAILED" && a.score === 0 && a.tabSwitchCount === 3 && a.failureReason === "Excessive tab switching" && a.completedAt, JSON.stringify(a));
    const ev = await eventsOf(mid.st.id);
    assert(ev.hidden === 3 && ev.failed === 1, JSON.stringify(ev));
    assert(/Quiz failed/i.test(await mid.p.locator("main").innerText()), "failed result not shown");
  });
  await check("after failure: refresh / revisiting a question never reactivates the attempt", async () => {
    await mid.p.reload(); await mid.p.waitForLoadState("networkidle");
    await mid.p.goto(`${quizUrl}/q/0`); await mid.p.waitForLoadState("networkidle");
    assert(mid.p.url().endsWith("/result"), mid.p.url());
    await mid.p.goto(`${quizUrl}/review`); await mid.p.waitForLoadState("networkidle");
    assert(mid.p.url().endsWith("/result"), mid.p.url());
    const a = await attemptOf(mid.st.id);
    assert(a.status === "FAILED" && a.tabSwitchCount === 3, JSON.stringify(a));
  });

  // ---------------------------------------------------------------- rapid / duplicate / concurrent
  await check("rapid switching (5 quick departures) fails at exactly 3, nothing counted after", async () => {
    const { st, p } = await startStudent();
    for (let i = 0; i < 5; i++) await departure(p, 450);
    const a = await waitDb(st.id, (x) => x.status === "FAILED");
    await sleep(1500);
    const b = await attemptOf(st.id);
    assert(a.status === "FAILED" && b.tabSwitchCount === 3, JSON.stringify(b));
    const ev = await eventsOf(st.id);
    assert(ev.hidden === 3 && ev.failed === 1, JSON.stringify(ev));
  });
  await check("same event id sent 6x concurrently is counted once", async () => {
    const { st, s } = await startStudent();
    const id = rid();
    const rs = await Promise.all(Array.from({ length: 6 }, () => api(s.cookies, { eventId: id })));
    assert(rs.every((r) => r.status === 200), rs.map((r) => r.status).join());
    const a = await attemptOf(st.id);
    assert(a.tabSwitchCount === 1 && a.status === "IN_PROGRESS", JSON.stringify(a));
    const ev = await eventsOf(st.id);
    assert(ev.hidden === 1, JSON.stringify(ev));
  });
  await check("10 distinct events concurrently: exactly 3 counted, exactly one FAILED transition", async () => {
    const { st, s } = await startStudent();
    // Like the real client: a non-200 is retried with the SAME event id until acknowledged.
    const report = async (id) => { for (let i = 0; i < 6; i++) { const r = await api(s.cookies, { eventId: id }); if (r.status === 200) return r; await sleep(300); } return { status: 0 }; };
    const rs = await Promise.all(Array.from({ length: 10 }, () => report(rid())));
    assert(rs.every((r) => r.status === 200), rs.map((r) => r.status).join());
    const a = await attemptOf(st.id);
    assert(a.status === "FAILED" && a.tabSwitchCount === 3 && a.score === 0, JSON.stringify(a));
    const ev = await eventsOf(st.id);
    assert(ev.hidden === 3 && ev.failed === 1, JSON.stringify(ev));
  });

  // ---------------------------------------------------------------- submit races
  await check("submit racing the 3rd violation: exactly one outcome wins, never a graded attempt over the limit", async () => {
    const outcomes = [];
    for (let round = 0; round < 3; round++) {
      const { st, s, p } = await startStudent();
      await p.getByRole("button", { name: "opt 1.1" }).click(); await p.waitForLoadState("networkidle");
      await api(s.cookies, { eventId: rid() }); await api(s.cookies, { eventId: rid() });
      await p.goto(`${quizUrl}/review`); await p.waitForLoadState("networkidle");
      await Promise.all([
        p.getByRole("button", { name: "Submit quiz", exact: true }).click().then(() => p.getByRole("button", { name: "Yes, submit quiz" }).click()),
        sleep(round * 40).then(() => api(s.cookies, { eventId: rid() })),
      ]);
      const a = await waitDb(st.id, (x) => x.status !== "IN_PROGRESS");
      const ok =
        (a.status === "COMPLETED" && a.tabSwitchCount === 2 && a.score === 1) ||
        (a.status === "FAILED" && a.tabSwitchCount === 3 && a.score === 0);
      assert(ok, `round ${round}: ${JSON.stringify(a)}`);
      const ev = await eventsOf(st.id);
      assert(ev.failed === (a.status === "FAILED" ? 1 : 0), JSON.stringify(ev));
      outcomes.push(a.status);
    }
    console.log("   race outcomes:", outcomes.join(", "));
  });
  await check("a violation after submit is ignored (completed attempt untouched)", async () => {
    const st = globalThis.__completedStudent;
    const s = await login(st.username, QA_PW);
    const r = await api(s.cookies, { eventId: rid() });
    assert(r.status === 200 && r.json.status === "COMPLETED", JSON.stringify(r));
    const a = await attemptOf(st.id);
    assert(a.status === "COMPLETED" && a.tabSwitchCount === 0 && a.score === 1, JSON.stringify(a));
    await s.ctx.close();
  });

  // ---------------------------------------------------------------- network conditions
  await check("slow network: quiz is locked (inert + overlay) until the server confirms, then unlocks", async () => {
    const { st, p } = await startStudent();
    await p.route("**/integrity", async (r) => { await sleep(2500); await r.continue().catch(() => {}); });
    await hide(p); await p.waitForTimeout(600); await show(p);
    await p.waitForSelector(".sa-quiz-lock", { timeout: 2000 });
    assert((await p.locator(".sa-quiz-guarded[inert]").count()) === 1, "not inert while verifying");
    await p.waitForSelector(".sa-quiz-lock", { state: "detached", timeout: 10000 });
    const a = await attemptOf(st.id);
    assert(a.tabSwitchCount === 1, `count=${a.tabSwitchCount}`);
    await p.unrouteAll({ behavior: "ignoreErrors" });
  });
  await check("lost requests are retried and counted exactly once", async () => {
    const { st, p } = await startStudent();
    let n = 0;
    await p.route("**/integrity", (r) => (n++ < 2 ? r.abort("failed") : r.continue()).catch(() => {}));
    await departure(p);
    const a = await waitDb(st.id, (x) => x.tabSwitchCount >= 1, 12000);
    await sleep(2500);
    const b = await attemptOf(st.id);
    assert(a.tabSwitchCount === 1 && b.tabSwitchCount === 1, `count=${b.tabSwitchCount}`);
    assert(n >= 3, `only ${n} attempts`);
    await p.waitForSelector(".sa-quiz-lock", { state: "detached", timeout: 5000 });
    await p.unrouteAll({ behavior: "ignoreErrors" });
  });
  await check("offline: departure is held (locked) and delivered once back online", async () => {
    const { st, s, p } = await startStudent();
    await s.ctx.setOffline(true);
    await departure(p);
    await p.waitForSelector(".sa-quiz-lock", { timeout: 3000 });
    const lockText = await p.locator(".sa-quiz-lock").innerText();
    assert(/connection/i.test(lockText), lockText);
    assert((await attemptOf(st.id)).tabSwitchCount === 0, "counted while offline?");
    await s.ctx.setOffline(false);
    const a = await waitDb(st.id, (x) => x.tabSwitchCount === 1, 10000);
    assert(a.tabSwitchCount === 1, `count=${a.tabSwitchCount}`);
    await p.waitForSelector(".sa-quiz-lock", { state: "detached", timeout: 5000 });
  });
  await check("a departure whose request never made it survives a reload and is delivered once", async () => {
    const { st, p } = await startStudent();
    await p.route("**/integrity", (r) => r.abort("failed").catch(() => {}));
    await departure(p);
    await p.waitForTimeout(400);
    const queued = await p.evaluate((k) => sessionStorage.getItem(k), `sa-quiz-integrity:${fx.quiz.id}`);
    assert(queued && JSON.parse(queued).length === 1, `queue=${queued}`);
    await p.unrouteAll({ behavior: "ignoreErrors" });
    await p.reload(); await p.waitForLoadState("networkidle");
    const a = await waitDb(st.id, (x) => x.tabSwitchCount === 1);
    await sleep(1000);
    assert((await attemptOf(st.id)).tabSwitchCount === 1 && a.tabSwitchCount === 1, "not delivered exactly once");
    assert((await p.evaluate((k) => sessionStorage.getItem(k), `sa-quiz-integrity:${fx.quiz.id}`)) === null, "queue not cleared");
  });
  await check("departure during in-app navigation (Next clicked while hidden) is still counted", async () => {
    const { st, p } = await startStudent();
    await hide(p);
    await p.evaluate(() => [...document.querySelectorAll("a")].find((a) => /\/q\/1$/.test(a.getAttribute("href") || ""))?.click());
    await p.waitForURL(`${quizUrl}/q/1`);
    await p.waitForTimeout(500);
    await show(p);
    const a = await waitDb(st.id, (x) => x.tabSwitchCount === 1);
    assert(a.tabSwitchCount === 1, `count=${a.tabSwitchCount}`);
  });

  // ---------------------------------------------------------------- multiple tabs
  await check("multiple tabs: failure recorded elsewhere is picked up on return, no manual refresh", async () => {
    const { st, s, p } = await startStudent();
    const p2 = await s.ctx.newPage();
    await p2.goto(`${quizUrl}/q/1`); await p2.waitForLoadState("networkidle");
    for (let i = 0; i <= MAX; i++) await api(s.cookies, { eventId: rid() });
    assert((await attemptOf(st.id)).status === "FAILED", "not failed");
    await show(p); // student returns to the first tab
    await p.waitForURL(`${quizUrl}/result`, { timeout: 10000 });
    await show(p2);
    await p2.waitForURL(`${quizUrl}/result`, { timeout: 10000 });
  });

  // ---------------------------------------------------------------- endpoint security
  await check("endpoint rejects cross-origin and unauthenticated reports (no count change)", async () => {
    const st = fx.students[nextStudent];
    const s = await login(st.username, QA_PW);
    await s.page.goto(quizUrl);
    await Promise.all([s.page.waitForURL(`${quizUrl}/q/0`), s.page.getByRole("button", { name: "Enter Arena" }).click()]);
    nextStudent++;
    const cross = await api(s.cookies, { eventId: rid() }, { origin: "https://evil.example" });
    assert(cross.status === 403, `cross-origin ${cross.status}`);
    const anon = await api(s.cookies, { eventId: rid() }, { withCookie: false });
    assert(anon.status >= 300 && anon.status < 500 && anon.status !== 200, `anon ${anon.status}`);
    const bad = await api(s.cookies, { eventId: "x" });
    assert(bad.status === 400, `bad id ${bad.status}`);
    assert((await attemptOf(st.id)).tabSwitchCount === 0, "count changed");
    // Another student's report can never touch this attempt: it only ever addresses the caller's own.
    const other = await login(fx.students[0].username, QA_PW);
    await api(other.cookies, { eventId: rid() });
    assert((await attemptOf(st.id)).tabSwitchCount === 0, "cross-student write");
  });

  // ---------------------------------------------------------------- healing + rewards
  await check("legacy over-limit IN_PROGRESS attempt is failed on sight (reconcile)", async () => {
    const st = fx.students[nextStudent++];
    await prisma.quizAttempt.create({ data: { studentId: st.id, homeworkId: fx.quiz.id, totalQuestions: 3, tabSwitchCount: 3 } });
    const s = await login(st.username, QA_PW);
    const r = await api(s.cookies, {});
    assert(r.json?.status === "FAILED", JSON.stringify(r));
    const a = await attemptOf(st.id);
    assert(a.status === "FAILED" && a.score === 0, JSON.stringify(a));
  });
  await check("ArenaPoints: completed attempt is credited, failed attempt earns nothing", async () => {
    const good = globalThis.__completedStudent;
    const bad = mid.st;
    for (const st of [good, bad]) {
      const s = await login(st.username, QA_PW);
      await s.page.goto(`${BASE}/dashboard/arenapets`); await s.page.waitForLoadState("networkidle");
      await s.ctx.close();
    }
    const goodTx = await prisma.arenaPointsTransaction.findMany({ where: { userId: good.id, type: "QUIZ_REWARD" } });
    const badTx = await prisma.arenaPointsTransaction.findMany({ where: { userId: bad.id } });
    assert(goodTx.length === 1 && goodTx[0].amount === 1, `good ${JSON.stringify(goodTx)}`);
    assert(badTx.length === 0, `failed attempt credited: ${JSON.stringify(badTx)}`);
  });
} finally {
  await prisma.arenaPointsTransaction.deleteMany({ where: { userId: { in: fx.students.map((s) => s.id) } } });
  await prisma.arenaWallet.deleteMany({ where: { userId: { in: fx.students.map((s) => s.id) } } });
  await dropFixture(fx);
  void getBrowser;
}
await finish();
