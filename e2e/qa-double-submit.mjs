// QA: double-clicking a submit button must not create duplicate records.
import { prisma, login, check, assert, finish, BASE } from "./qa-lib.mjs";
const TAG = "ds" + Date.now().toString(36);
const sa = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
const jr = await login("aud-junior", process.env.AUDIT_PW);
const pg = sa.page;
const dbl = async (page, btn) => { await btn.dblclick({ delay: 30 }); await page.waitForTimeout(3000); };
try {
  await check("HootArena 'create game' double-click creates one game", async () => {
    await pg.goto(BASE + "/admin/hootarena/new"); await pg.locator('input[name="title"]').fill(`QA dbl ${TAG}`);
    await dbl(pg, pg.locator('main form button[type="submit"]').last());
    const n = await prisma.hootGame.count({ where: { title: `QA dbl ${TAG}` } }); assert(n === 1, `created ${n}`);
  });
  await check("quiz 'create' double-click creates one quiz", async () => {
    await pg.goto(BASE + "/admin/quizzes/new"); await pg.locator('main input[name="title"]').fill(`QA dblq ${TAG}`);
    // Custom <Select>: set the hidden native value through its option list.
    const subj = await prisma.subject.findFirst({ where: { programId: "program_frontend_dev" }, orderBy: { order: "asc" } });
    await pg.evaluate((id) => { const s = document.querySelector('select[name="subjectId"], input[name="subjectId"]'); s.value = id; s.dispatchEvent(new Event("change", { bubbles: true })); }, subj.id);
    const btn = pg.locator("main button.sa-qn-submit");
    await dbl(pg, btn);
    const n = await prisma.homework.count({ where: { title: `QA dblq ${TAG}` } }); assert(n === 1, `created ${n}`);
  });
  await check("staff note double-click adds one note", async () => {
    const cs = await prisma.captainStudent.findFirst({ where: { captain: { username: "aud-junior" } } });
    await jr.page.goto(`${BASE}/admin/my-students/${cs.studentId}`);
    await jr.page.locator('textarea[name="body"]').fill(`QA dbl note ${TAG}`);
    await dbl(jr.page, jr.page.locator("form.sa-st-noteform button[type=submit]"));
    const n = await prisma.studentNote.count({ where: { body: `QA dbl note ${TAG}` } }); assert(n === 1, `created ${n}`);
  });
  await check("student bug report double-click files one report", async () => {
    const s = await login("aud-st-2", process.env.AUDIT_PW);
    await s.page.goto(BASE + "/dashboard/bug-reports/new"); await s.page.locator('textarea[name="description"]').fill(`QA dbl bug ${TAG}`);
    await dbl(s.page, s.page.locator('main form button[type="submit"]').last());
    const n = await prisma.bugReport.count({ where: { description: `QA dbl bug ${TAG}` } }); assert(n === 1, `created ${n}`);
  });
  await check("student INCO double-click files one message", async () => {
    const s = await login("aud-st-3", process.env.AUDIT_PW);
    await s.page.goto(BASE + "/dashboard/inco");
    const sel = s.page.locator('main select[name="category"], main input[name="category"]').first();
    if (await s.page.locator('main select[name="category"]').count()) await s.page.selectOption('main select[name="category"]', { index: 1 });
    else await s.page.locator('main input[name="category"]').first().check({ force: true });
    void sel;
    await s.page.locator('main textarea[name="message"]').fill(`QA dbl inco ${TAG}`);
    await dbl(s.page, s.page.locator('main form button[type="submit"]').last());
    const n = await prisma.incoSubmission.count({ where: { message: `QA dbl inco ${TAG}` } }); assert(n === 1, `created ${n}`);
  });
} finally {
  await prisma.hootGame.deleteMany({ where: { title: { contains: TAG } } });
  await prisma.homework.deleteMany({ where: { title: { contains: TAG } } });
  await prisma.studentNote.deleteMany({ where: { body: { contains: TAG } } });
  await prisma.bugReport.deleteMany({ where: { description: { contains: TAG } } });
  await prisma.incoSubmission.deleteMany({ where: { message: { contains: TAG } } });
}
await check("a form can be submitted again after its first submission finished (guard releases)", async () => {
  await pg.goto(BASE + "/admin/hootarena/new"); await pg.locator('input[name="title"]').fill(`QA again1 ${TAG}`);
  await pg.locator('main form button[type="submit"]').last().click(); await pg.waitForURL((u) => /\/admin\/hootarena\/[a-z0-9]{20,}/.test(u.pathname), { timeout: 15000 });
  await pg.goto(BASE + "/admin/hootarena/new"); await pg.locator('input[name="title"]').fill(`QA again2 ${TAG}`);
  await pg.locator('main form button[type="submit"]').last().click(); await pg.waitForURL((u) => /\/admin\/hootarena\/[a-z0-9]{20,}/.test(u.pathname), { timeout: 15000 });
  const n = await prisma.hootGame.count({ where: { title: { startsWith: "QA again" , endsWith: TAG } } }); assert(n === 2, `created ${n}`);
  await prisma.hootGame.deleteMany({ where: { title: { contains: TAG } } });
});
await finish();
