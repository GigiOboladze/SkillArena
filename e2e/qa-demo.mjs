// QA: client-demo rehearsal - every role's story through the real UI, phone + desktop,
// with every console error / page error / failed request recorded as a failure.
import { prisma, getBrowser, check, assert, finish, BASE } from "./qa-lib.mjs";
import { makeQuizFixture, dropFixture, QA_PW } from "./qa-fixture.mjs";
const TAG = "dm" + Date.now().toString(36);
const b = await getBrowser();
const problems = [];
async function session(user, pw, viewport) {
  const ctx = await b.newContext({ viewport, ...(viewport.width < 768 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${user} console: ${m.text().slice(0, 160)}`); });
  page.on("pageerror", (e) => problems.push(`${user} pageerror: ${String(e).slice(0, 160)}`));
  page.on("response", (r) => { if (r.status() >= 500) problems.push(`${user} ${r.status()} ${r.url().replace(BASE, "")}`); });
  page.on("dialog", (d) => d.accept());
  if (user) {
    await page.goto(BASE + "/login"); await page.fill('input[name="username"]', user); await page.fill('input[name="password"]', pw);
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click('button[type="submit"]')]);
  }
  return { ctx, page };
}
const settle = (p) => p.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
const phone = { width: 390, height: 844 }, desk = { width: 1366, height: 768 };
const fx = await makeQuizFixture(TAG, { students: 1, questions: 4 });
const stu = fx.students[0];
await prisma.scheduleEntry.create({ data: { studentId: stu.id, title: "JavaScript", days: [1, 2, 3, 4, 5, 6, 7], startTime: "18:00", endTime: "21:00", room: "N303" } });
try {
  await check("STUDENT (phone): login -> dashboard with schedule + quiz -> answer 4 questions -> review -> submit -> result 3/4 -> leaderboard -> profile", async () => {
    const { ctx, page: p } = await session(stu.username, QA_PW, phone); await settle(p);
    const dash = await p.locator("main").innerText();
    assert(dash.includes("JavaScript") && dash.includes("18:00"), "schedule entry missing on dashboard");
    assert(dash.includes(fx.quiz.title), "available quiz missing on dashboard");
    await p.goto(`${BASE}/quiz/${fx.quiz.id}`); await Promise.all([p.waitForURL(`${BASE}/quiz/${fx.quiz.id}/q/0`), p.getByRole("button", { name: "Enter Arena" }).click()]);
    const picks = [0, 1, 0, 3]; // correct options are q % 4 -> q0:0 ok, q1:1 ok, q2:2 (picked 0, wrong), q3:3 ok => 3/4
    for (let q = 0; q < 4; q++) {
      if (q > 0) await Promise.all([p.waitForURL(`${BASE}/quiz/${fx.quiz.id}/q/${q}`), p.getByRole("link", { name: "Next" }).click()]);
      await p.getByRole("button", { name: `opt ${q + 1}.${picks[q] + 1}` }).click(); await p.waitForTimeout(600);
    }
    await Promise.all([p.waitForURL(`${BASE}/quiz/${fx.quiz.id}/review`), p.getByRole("link", { name: "Review answers" }).click()]);
    await Promise.all([p.waitForURL(`${BASE}/quiz/${fx.quiz.id}/result`), p.getByRole("button", { name: "Submit quiz", exact: true }).click().then(() => p.getByRole("button", { name: "Yes, submit quiz" }).click())]);
    const at = await prisma.quizAttempt.findFirst({ where: { studentId: stu.id, homeworkId: fx.quiz.id } });
    assert(at.status === "COMPLETED" && at.score === 3, `stored ${at.status} ${at.score}/${at.totalQuestions}`);
    assert(/3\s*\/\s*4|3 of 4|75%/.test(await p.locator("main").innerText()), "result page does not show 3/4");
    await p.goto(BASE + "/dashboard/leaderboard"); await settle(p); assert(await p.locator("li.is-you").count() === 1, "no 'You' row");
    await p.goto(BASE + "/dashboard/profile"); await settle(p); assert((await p.locator("h1").innerText()).includes("Profile"), "profile");
    await ctx.close();
  });
  await check("LECTURER (desktop): my students, quiz list, create a HootArena game with a question, open host screen", async () => {
    const { ctx, page: p } = await session("aud-lecturer", process.env.AUDIT_PW, desk);
    for (const r of ["/admin/my-students", "/admin/quizzes"]) { await p.goto(BASE + r); await settle(p); }
    await p.goto(BASE + "/admin/hootarena/new"); await p.fill('input[name="title"]', `Demo ${TAG}`);
    await Promise.all([p.waitForURL((u) => /\/admin\/hootarena\/[a-z0-9]{20,}$/.test(u.pathname)), p.locator('main button[type="submit"]').last().click()]);
    const gid = p.url().split("/").pop();
    await p.goto(`${BASE}/admin/hootarena/${gid}/questions/new`); await p.fill('textarea[name="text"]', "Demo question?");
    for (let i = 1; i <= 4; i++) await p.fill(`input[name="opt${i}"]`, `Answer ${i}`);
    await p.check('input[name="correct"][value="1"]');
    await Promise.all([p.waitForURL(`${BASE}/admin/hootarena/${gid}`), p.locator('main button[type="submit"]').last().click()]);
    await p.goto(`${BASE}/admin/hootarena/${gid}/host`); await p.waitForTimeout(1500);
    assert(/Start game|Waiting for/i.test(await p.locator("main").innerText()), "host lobby not shown");
    await prisma.hootGame.delete({ where: { id: gid } }); await ctx.close();
  });
  await check("JUNIOR CAPTAIN (phone): open an assigned student, record an update, see it in the history", async () => {
    const cs = await prisma.captainStudent.findFirst({ where: { captain: { username: "aud-junior" } } });
    const { ctx, page: p } = await session("aud-junior", process.env.AUDIT_PW, phone);
    await p.goto(BASE + "/admin/my-students"); await settle(p);
    await p.goto(`${BASE}/admin/my-students/${cs.studentId}`); await settle(p);
    await p.fill('textarea[name="body"]', `Demo follow-up ${TAG}`);
    await Promise.all([p.waitForURL((u) => u.search.length > 0, { timeout: 15000 }), p.locator("form.sa-st-noteform button[type=submit]").click()]);
    await settle(p); assert((await p.locator("main").innerText()).includes(`Demo follow-up ${TAG}`), "note not shown");
    await ctx.close();
  });
  let incoCode;
  await check("STUDENT -> SUCCESS MANAGER INCO round trip: anonymous message, SM sees it (no identity), responds, student reads the reply by code", async () => {
    const { ctx, page: p } = await session("aud-st-4", process.env.AUDIT_PW, phone);
    await p.goto(BASE + "/dashboard/inco"); await settle(p);
    await p.selectOption('select[name="category"]', { index: 1 }).catch(async () => { await p.evaluate(() => { const s = document.querySelector('select[name="category"]'); s.value = s.options[1].value; s.dispatchEvent(new Event("change", { bubbles: true })); }); });
    await p.fill('textarea[name="message"]', `Demo INCO ${TAG}`); await p.locator('main button[type="submit"]').last().click();
    await p.locator(".font-mono").first().waitFor({ timeout: 10000 }); incoCode = (await p.locator(".font-mono").first().innerText()).trim();
    await ctx.close();
    const row = await prisma.incoSubmission.findFirst({ where: { message: `Demo INCO ${TAG}` } }); assert(row, "not stored");
    const sm = await session("aud-success", process.env.AUDIT_PW, desk);
    await sm.page.goto(BASE + "/admin/inco"); await settle(sm.page); assert((await sm.page.locator("main").innerText()).includes(`Demo INCO ${TAG}`), "SM list");
    await sm.page.goto(`${BASE}/admin/inco/${row.id}`); await settle(sm.page);
    const smText = await sm.page.locator("main").innerText();
    assert(!/aud-st-4|Student4|@aud/i.test(smText), "student identity visible to SM");
    await sm.page.fill('textarea[name="response"]', `Demo reply ${TAG}`);
    await Promise.all([sm.page.waitForLoadState("networkidle"), sm.page.locator('main form:has(textarea[name="response"]) button[type="submit"]').click()]);
    await sm.page.waitForTimeout(1000); await sm.ctx.close();
    const anon = await session(null, null, phone); await anon.page.goto(BASE + "/inco/status"); await anon.page.fill('input[name="code"]', incoCode);
    await anon.page.locator('main button[type="submit"]').click(); await anon.page.waitForTimeout(2500);
    assert((await anon.page.locator("main").innerText()).includes(`Demo reply ${TAG}`), "student cannot read the reply by code"); await anon.ctx.close();
  });
  await check("MIDDLE CAPTAIN (desktop): creates a quiz in own program, adds a question, targets a group, publishes; cannot manage the Super Admin's quiz", async () => {
    const { ctx, page: p } = await session("aud-middle", process.env.AUDIT_PW, desk);
    await p.goto(BASE + "/admin/quizzes/new"); await p.fill('input[name="title"]', `MC quiz ${TAG}`);
    await p.selectOption('select[name="subjectId"]', { index: 1 });
    await Promise.all([p.waitForURL((u) => /\/admin\/quizzes\/[a-z0-9]{20,}$/.test(u.pathname)), p.locator("main button.sa-qn-submit").click()]);
    const qid = p.url().split("/").pop();
    await p.goto(`${BASE}/admin/quizzes/${qid}/questions/new`); await p.fill('textarea[name="text"]', "MC question?");
    for (let i = 1; i <= 4; i++) await p.fill(`input[name="opt${i}"]`, `Opt ${i}`);
    await p.check('input[name="correct"][value="2"]');
    await Promise.all([p.waitForURL(`${BASE}/admin/quizzes/${qid}`), p.locator('main button[type="submit"]').last().click()]);
    await Promise.all([p.waitForResponse((r) => r.request().method() === "POST"), p.locator('main input[name="groupIds"]').nth(0).check()]);
    await p.waitForLoadState("networkidle"); await p.getByRole("button", { name: "Published", exact: true }).click(); await p.waitForTimeout(1200);
    const q = await prisma.homework.findUnique({ where: { id: qid }, include: { _count: { select: { questions: true, targetGroups: true } } } });
    assert(q.status === "OPEN" && q._count.questions === 1 && q._count.targetGroups >= 1, `quiz state ${q.status} q=${q._count.questions} g=${q._count.targetGroups}`);
    await p.goto(`${BASE}/admin/quizzes/${fx.quiz.id}`); await settle(p);
    assert((await p.locator("h1").allInnerTexts()).join().includes("Not found"), "middle captain can open the Super Admin's quiz");
    await prisma.homework.delete({ where: { id: qid } }); await ctx.close();
  });
  await check("SUPER ADMIN (desktop): overview, programs, team, students, quiz results and leaderboard all load with data", async () => {
    const { ctx, page: p } = await session(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD, desk);
    for (const [r, h] of [["/admin", /./], ["/admin/programs", /Program/], ["/admin/team", /Staff|Team/], ["/admin/students", /Students/], [`/admin/quizzes/${fx.quiz.id}/results`, /./], ["/admin/leaderboard", /Leaderboard/]]) {
      await p.goto(BASE + r); await settle(p); const h1 = (await p.locator("h1").allInnerTexts()).join(" ");
      assert(h.test(h1) && !/Not found|went wrong/.test(h1), `${r}: h1 "${h1}"`);
    }
    assert((await p.locator("main").innerText()).length > 50, "empty leaderboard"); await ctx.close();
  });
  await check("no console errors, page errors or 5xx responses anywhere in the rehearsal", async () => assert(!problems.length, problems.slice(0, 6).join(" | ")));
} finally {
  await prisma.incoSubmission.deleteMany({ where: { message: { contains: TAG } } });
  await prisma.studentNote.deleteMany({ where: { body: { contains: TAG } } });
  await dropFixture(fx);
}
await finish();
