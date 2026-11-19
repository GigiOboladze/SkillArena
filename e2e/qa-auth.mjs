// QA: authentication edge cases against the real login form + server action.
import { prisma, getBrowser, login, check, assert, finish, BASE } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";
const TAG = "au" + Date.now().toString(36);
const PW = "qa-pass-123456";
const hash = await hashPassword(PW);
const st = await prisma.user.create({ data: { username: `qa-${TAG}-st`, firstName: "Auth", lastName: "Student", role: "STUDENT", programId: "program_frontend_dev", passwordHash: hash } });
const thr = await prisma.user.create({ data: { username: `qa-${TAG}-thr`, firstName: "Thr", lastName: "Student", role: "STUDENT", programId: "program_frontend_dev", passwordHash: hash } });
const b = await getBrowser();
async function attempt(username, password, { ctx } = {}) {
  const c = ctx || (await b.newContext()); const pg = await c.newPage();
  await pg.goto(BASE + "/login");
  await pg.fill('input[name="username"]', username); await pg.fill('input[name="password"]', password);
  const t = Date.now();
  await Promise.all([pg.waitForURL((u) => u.pathname !== "/login" || u.searchParams.has("error"), { timeout: 20000 }).catch(() => {}), pg.press('input[name="password"]', "Enter")]);
  const ms = Date.now() - t;
  const url = new URL(pg.url()); const alert = (await pg.locator("[role=alert]").allInnerTexts().catch(() => [])).join(" ");
  const res = { url, ms, alert, text: await pg.locator("main").innerText().catch(() => ""), pg, ctx: c };
  return res;
}
try {
  await check("valid student login via keyboard Enter lands on /dashboard", async () => {
    const r = await attempt(st.username, PW); assert(r.url.pathname === "/dashboard", r.url.href); await r.ctx.close();
  });
  await check("username is matched case-insensitively and surrounding spaces are tolerated", async () => {
    const r = await attempt(`  ${st.username.toUpperCase()}  `, PW); assert(r.url.pathname === "/dashboard", `landed ${r.url.href}`); await r.ctx.close();
  });
  await check("unknown username and wrong password produce the identical generic error (no account enumeration)", async () => {
    const a = await attempt(`qa-${TAG}-nobody`, PW); const c = await attempt(st.username, "wrong-password-1");
    assert(a.url.search === c.url.search, `${a.url.search} vs ${c.url.search}`);
    assert(a.alert === c.alert && a.alert.length > 0, `alerts differ: "${a.alert}" vs "${c.alert}"`);
    assert(!/exist|not found|unknown user/i.test(a.alert), "message hints at existence");
    await a.ctx.close(); await c.ctx.close();
  });
  await check("response time does not reveal whether the username exists (median gap < 150ms over 5 tries each)", async () => {
    const med = (xs) => xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    const ux = [], kx = [];
    for (let i = 0; i < 5; i++) { const ctx = await b.newContext(); const u = await attempt(`qa-${TAG}-ghost${i}`, "x-wrong-123", { ctx }); ux.push(u.ms); const k = await attempt(`qa-${TAG}-st`, `x-wrong-${i}`, { ctx }); kx.push(k.ms); await ctx.close(); }
    await prisma.$executeRaw`select 1`; // keep connection warm
    const gap = Math.abs(med(kx) - med(ux));
    assert(gap < 150, `unknown ${med(ux)}ms vs known ${med(kx)}ms (gap ${gap}ms)`);
  });
  await check("empty username / empty password are rejected without a server error", async () => {
    for (const [u, p] of [["", PW], [st.username, ""], ["", ""]]) {
      const fd = new FormData(); // bypass HTML 'required' by posting directly to the action form fields
      const c = await b.newContext({ javaScriptEnabled: false }); const pg = await c.newPage(); await pg.goto(BASE + "/login");
      const fields = await pg.$$eval("form", (fs) => [...new FormData(fs.find((f) => f.querySelector('input[name="password"]'))).entries()]);
      for (const [k, v] of fields) fd.append(k, k === "username" ? u : k === "password" ? p : v);
      const r = await fetch(BASE + "/login", { method: "POST", body: fd, redirect: "manual", headers: { origin: BASE } });
      assert(r.status < 500, `status ${r.status} for "${u}"/"${p ? "***" : ""}"`);
      assert(!(r.headers.get("location") || "").startsWith("/dashboard"), "empty field logged in");
      await c.close();
    }
  });
  await check("very long (5,000 char) and special-character inputs are handled without a server error", async () => {
    for (const [u, p] of [["a".repeat(5000), "b".repeat(5000)], ["' OR 1=1 --", "\" OR \"\"=\""], ["<script>alert(1)</script>", "ünïcødé✓🙂"], ["\u0000null", "%00"]]) {
      const r = await attempt(u, p); assert(r.url.searchParams.get("error") === "invalid", `case ${JSON.stringify(u.slice(0, 20))}: got ${r.url.href.slice(0, 120)} alert="${r.alert}"`);
      assert(!(await r.pg.content()).includes("<script>alert(1)</script>"), "reflected unescaped input"); await r.ctx.close();
    }
  });
  await check("repeated failures for one username are throttled, and the correct password is refused while throttled", async () => {
    let last;
    for (let i = 0; i < 11; i++) { const ctx = await b.newContext(); last = await attempt(thr.username, `bad-${i}-xxxxx`, { ctx }); await ctx.close(); }
    assert(last.url.searchParams.get("error") === "throttled", `after 11 failures: ${last.url.search}`);
    const ok2 = await attempt(thr.username, PW); assert(ok2.url.searchParams.get("error") === "throttled", "correct password accepted while throttled"); await ok2.ctx.close();
  });
  await check("session cookie is HttpOnly + SameSite and is replaced on login (no session fixation)", async () => {
    const ctx = await b.newContext(); await ctx.addCookies([{ name: "rahoot_session", value: "attacker-fixed-value", url: BASE }]);
    const r = await attempt(st.username, PW, { ctx });
    const cookies = await ctx.cookies(); const sess = cookies.filter((c) => c.httpOnly);
    assert(sess.length > 0, "no HttpOnly cookie: " + cookies.map((c) => c.name).join(","));
    for (const c of sess) { assert(c.sameSite === "Lax" || c.sameSite === "Strict", `${c.name} sameSite=${c.sameSite}`); assert(c.value !== "attacker-fixed-value", "fixed value kept"); }
    await r.ctx.close();
  });
  await check("corrupted / forged session cookies are treated as logged-out (redirect to login, no 5xx)", async () => {
    const s = await login(st.username, PW); const names = s.cookies.filter((c) => c.httpOnly).map((c) => c.name); await s.ctx.close();
    for (const v of ["garbage", "eyJhbGciOiJub25lIn0.eyJzdHVkZW50VXNlciI6eyJpZCI6IngifX0.", "a".repeat(3000)]) {
      const ctx = await b.newContext(); await ctx.addCookies(names.map((n) => ({ name: n, value: v, url: BASE })));
      const pg = await ctx.newPage(); const res = await pg.goto(BASE + "/dashboard");
      assert(res.status() < 500, `status ${res.status()}`); assert(new URL(pg.url()).pathname === "/login", `landed ${pg.url()}`); await ctx.close();
    }
  });
  await check("logout ends the session; Back and direct URL afterwards show login, not cached data", async () => {
    const s = await login(st.username, PW); const pg = s.page;
    await pg.goto(BASE + "/dashboard/profile");
    await pg.goto(BASE + "/dashboard"); await pg.locator('[aria-busy="true"]').first().waitFor({ state: "detached" }).catch(() => {});
    const logout = pg.locator('form button[aria-label="Log out"], form button:has-text("Log out")').first();
    await logout.click({ force: true }).catch(async () => { await pg.setViewportSize({ width: 1280, height: 800 }); await logout.click(); });
    await pg.waitForURL((u) => u.pathname === "/login", { timeout: 15000 });
    await pg.goBack(); await pg.waitForTimeout(800); await pg.reload();
    assert(new URL(pg.url()).pathname === "/login", `after back+reload: ${pg.url()}`);
    await pg.goto(BASE + "/dashboard/profile"); assert(new URL(pg.url()).pathname === "/login", `direct: ${pg.url()}`);
    await s.ctx.close();
  });
  await check("password change elsewhere revokes this session on the next request (sessionVersion)", async () => {
    const s = await login(st.username, PW);
    await prisma.user.update({ where: { id: st.id }, data: { sessionVersion: { increment: 1 } } });
    await s.page.goto(BASE + "/dashboard"); assert(new URL(s.page.url()).pathname === "/login", s.page.url()); await s.ctx.close();
  });
  await check("deactivated staff account: active session revoked and login refused", async () => {
    const staff = await prisma.user.create({ data: { username: `qa-${TAG}-lect`, firstName: "D", lastName: "L", role: "LECTURER", programId: "program_frontend_dev", passwordHash: hash } });
    const s = await login(staff.username, PW);
    await prisma.user.update({ where: { id: staff.id }, data: { isActive: false } });
    await s.page.goto(BASE + "/admin"); assert(new URL(s.page.url()).pathname === "/login", `session survived: ${s.page.url()}`);
    const r = await attempt(staff.username, PW); assert(r.url.searchParams.get("error") === "invalid", r.url.href); await r.ctx.close(); await s.ctx.close();
    await prisma.user.delete({ where: { id: staff.id } });
  });
  await check("role change during an active session takes effect on the next request (lecturer demoted -> no quiz pages)", async () => {
    const staff = await prisma.user.create({ data: { username: `qa-${TAG}-mc`, firstName: "R", lastName: "C", role: "MIDDLE_CAPTAIN", programId: "program_frontend_dev", passwordHash: hash } });
    const s = await login(staff.username, PW); await s.page.goto(BASE + "/admin/quizzes"); assert(new URL(s.page.url()).pathname === "/admin/quizzes", "precondition");
    await prisma.user.update({ where: { id: staff.id }, data: { role: "JUNIOR_CAPTAIN" } });
    await s.page.goto(BASE + "/admin/quizzes"); await s.page.waitForTimeout(500);
    assert(new URL(s.page.url()).pathname !== "/admin/quizzes" || (await s.page.locator("h1").allInnerTexts()).join().includes("Not found"), `still has quizzes: ${s.page.url()}`);
    await s.ctx.close(); await prisma.user.delete({ where: { id: staff.id } });
  });
  await check("post-login ?from= only honours same-workspace paths (no open redirect)", async () => {
    for (const from of ["//evil.example", "https://evil.example", "/\\evil.example", "/admin"]) {
      const c = await b.newContext(); const pg = await c.newPage(); await pg.goto(`${BASE}/login?from=${encodeURIComponent(from)}`);
      await pg.fill('input[name="username"]', st.username); await pg.fill('input[name="password"]', PW);
      await Promise.all([pg.waitForURL((u) => u.pathname !== "/login", { timeout: 15000 }), pg.press('input[name="password"]', "Enter")]);
      const u = new URL(pg.url()); assert(u.origin === BASE && u.pathname === "/dashboard", `from=${from} -> ${u.href}`); await c.close();
    }
  });
} finally {
  await prisma.user.deleteMany({ where: { username: { startsWith: `qa-${TAG}` } } });
}
await finish();
