// QA: anti-cheat must not penalize harmless navigation, and must count real departures.
import { prisma, login, check, assert, finish, BASE } from "./qa-lib.mjs";
import { makeQuizFixture, dropFixture, QA_PW } from "./qa-fixture.mjs";
const fx = await makeQuizFixture("ac" + Date.now().toString(36), { students: 2, questions: 3 });
const count = async (sid) => (await prisma.quizAttempt.findFirst({ where: { studentId: sid, homeworkId: fx.quiz.id } }))?.tabSwitchCount;
const quizUrl = `${BASE}/quiz/${fx.quiz.id}`;
try {
  const s = await login(fx.students[0].username, QA_PW); const p = s.page;
  await p.goto(quizUrl); await Promise.all([p.waitForURL(`${quizUrl}/q/0`), p.getByRole("button", { name: "Enter Arena" }).click()]);
  await p.waitForTimeout(800);
  await check("in-app Next / Previous navigation is not a tab switch", async () => {
    await Promise.all([p.waitForURL(`${quizUrl}/q/1`), p.getByRole("link", { name: "Next" }).click()]); await p.waitForTimeout(500);
    await Promise.all([p.waitForURL(`${quizUrl}/q/0`), p.getByRole("link", { name: "Previous" }).click()]); await p.waitForTimeout(800);
    assert((await count(fx.students[0].id)) === 0, `count=${await count(fx.students[0].id)}`);
  });
  await check("refreshing the question page (x3) is not a tab switch", async () => {
    for (let i = 0; i < 3; i++) { await p.reload(); await p.waitForTimeout(700); }
    assert((await count(fx.students[0].id)) === 0, `count=${await count(fx.students[0].id)}`);
  });
  await check("browser Back / Forward between quiz pages is not a tab switch", async () => {
    await Promise.all([p.waitForURL(`${quizUrl}/q/1`), p.getByRole("link", { name: "Next" }).click()]);
    await p.goBack(); await p.waitForTimeout(600); await p.goForward(); await p.waitForTimeout(800);
    assert((await count(fx.students[0].id)) === 0, `count=${await count(fx.students[0].id)}`);
  });
  await check("a real departure (page hidden) is counted once, duplicate hide events count once", async () => {
    await p.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange")); document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("blur"));
    });
    await p.waitForTimeout(1500);
    assert((await count(fx.students[0].id)) === 1, `count=${await count(fx.students[0].id)}`);
    await p.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  await check("anti-cheat count persists across reload (server-side state)", async () => {
    await p.reload(); await p.waitForTimeout(700);
    const chip = await p.locator(".sa-qt-tabs-chip").innerText(); assert(/1\s*\/\s*3/.test(chip), `chip "${chip}"`);
  });
} finally { await dropFixture(fx); }
await finish();
