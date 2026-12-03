// E2E coverage for the redesigned student quiz experience and ArenaPoint coin:
//  - focused quiz header (logo + theme toggle only, no app navigation)
//  - answer selection states, Previous/Next, progress, timer, tab-switch chip
//  - real scoring on the result page, no extra points on reload
//  - the three result actions (Return to Quizzes / View Leaderboard / Review Answers)
//  - the failed-quiz state (anti-cheat) with no celebration and no points
//  - the ArenaPoint coin on quiz, result, dashboard, leaderboard and profile
// Creates its own fixtures and removes them. Local/dev database only.
// Run: node --import tsx e2e/quiz-experience.mjs
import "dotenv/config";
import { chromium } from "playwright";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { hashPassword } from "../src/lib/password.ts";

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000";
const results = [];
const ok = (n) => { results.push(true); console.log("PASS:", n); };
const fail = (n, e) => { results.push(false); console.log("FAIL:", n, "-", e?.message ?? e); };
const assert = (c, m) => { if (!c) throw new Error(m); };
async function step(name, fn) { try { await fn(); ok(name); } catch (e) { fail(name, e); } }

const prisma = new PrismaClient();
const browser = await chromium.launch();
const RUN = Date.now().toString(36);
const PW = "quiz-pass-12345";

const program = await prisma.program.findFirstOrThrow({ orderBy: { order: "asc" }, include: { subjects: { include: { groups: true } } } });
const subject = program.subjects.find((s) => s.groups.length > 0);
const group = subject.groups[0];
const student = await prisma.user.create({
  data: {
    firstName: "Quiz", lastName: RUN, username: `e2e-qx-${RUN}`, passwordHash: await hashPassword(PW), role: "STUDENT", programId: program.id,
    subjectGroups: { create: { subjectId: subject.id, groupId: group.id } },
  },
});
async function mkQuiz(title) {
  return prisma.homework.create({
    data: {
      title, mode: "QUIZ", status: "OPEN", joinCode: `QX${Math.random().toString(36).slice(2, 10)}`, subjectId: subject.id,
      targetGroups: { create: { groupId: group.id } },
      questions: {
        create: [0, 1, 2].map((i) => ({
          order: i, type: "MULTIPLE_CHOICE", text: `Question ${i + 1} ${RUN}?`,
          options: { create: ["Alpha", "Bravo", "Charlie", "Delta"].map((t, j) => ({ text: `${t} ${i}`, isCorrect: j === 0, order: j })) },
        })),
      },
    },
  });
}
const quiz = await mkQuiz(`Experience quiz ${RUN}`);
const failQuiz = await mkQuiz(`Failing quiz ${RUN}`);

async function page(viewport = { width: 1440, height: 900 }, theme = "dark") {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript((t) => localStorage.setItem("skillarena-theme", t), theme);
  const p = await ctx.newPage();
  p.on("dialog", (d) => d.accept()); // "Submit this quiz?" confirmation
  await p.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await p.fill('input[name="username"]', student.username);
  await p.fill('input[name="password"]', PW);
  await Promise.all([p.waitForURL(`${BASE}/dashboard`), p.click('button[type="submit"]')]);
  return p;
}
const coins = (p) => p.locator('img[src*="arenapoint"]');
const balanceInDb = async () =>
  (await prisma.quizAttempt.aggregate({ where: { studentId: student.id, status: { in: ["COMPLETED", "FAILED"] } }, _sum: { score: true } }))._sum.score ?? 0;

try {
  const p = await page();
  await step("quiz starts from its intro page and shows possible ArenaPoints with the coin", async () => {
    await p.goto(`${BASE}/quiz/${quiz.id}`, { waitUntil: "networkidle" });
    assert((await coins(p).count()) >= 1, "no coin on the intro page");
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/q/0`), p.getByRole("button", { name: "Enter Arena" }).click()]);
  });

  await step("active quiz header has only the logo and the theme toggle - no app navigation", async () => {
    const header = p.locator(".sa-quiz-header");
    assert((await header.locator("a").count()) === 0, "header contains a link");
    assert((await header.locator("button").count()) === 1, "header should have exactly one button (theme toggle)");
    assert((await header.locator('img[alt="SkillArena"]').count()) === 1, "logo missing");
    assert((await p.locator(".sa-sidebar, .sa-topbar, .sa-bottomnav").count()) === 0, "dashboard navigation rendered");
    const text = await p.locator("body").innerText();
    for (const w of ["Dashboard", "Leaderboard", "HootArena", "My Profile", "Bug Reports"]) assert(!text.includes(w), `"${w}" visible on the quiz page`);
  });

  await step("question shows progress, timer, reward coin and tab-switch counter", async () => {
    const t = await p.locator("main").innerText();
    assert(t.includes("Question 1 of 3") && t.includes("33%"), "progress text");
    assert(/Time Remaining\s*0?1:[0-4]\d/.test(t), `timer text: ${t.match(/Time Remaining[^\n]*\n?[^\n]*/)}`);
    assert(t.includes("per correct answer") && (await coins(p).count()) >= 1, "reward pill with coin");
    assert(/Tab switches\s*0 \/ 3/.test(t), "tab counter");
    assert((await p.locator(".sa-qt-bar > span.is-done").count()) === 1, "one progress segment done");
  });

  await step("selecting an answer marks exactly that option selected; it persists across Previous/Next", async () => {
    await Promise.all([p.waitForLoadState("networkidle"), p.getByRole("button", { name: "Alpha 0" }).click()]);
    await p.waitForSelector('.sa-qt-option.is-selected');
    assert((await p.getByRole("button", { name: "Alpha 0" }).getAttribute("aria-pressed")) === "true", "not pressed");
    assert((await p.locator(".sa-qt-option.is-selected").count()) === 1, "more than one selected");
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/q/1`), p.getByRole("link", { name: "Next" }).click()]);
    await p.getByRole("button", { name: "Bravo 1" }).click();
    await p.waitForSelector('.sa-qt-option.is-selected');
    await p.waitForLoadState("networkidle");
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/q/0`), p.getByRole("link", { name: "Previous" }).click()]);
    assert((await p.getByRole("button", { name: "Alpha 0" }).getAttribute("aria-pressed")) === "true", "selection lost after Previous");
    await p.goto(`${BASE}/quiz/${quiz.id}/q/2`, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Alpha 2" }).click();
    await p.waitForSelector('.sa-qt-option.is-selected');
    await p.waitForLoadState("networkidle");
  });

  await step("keyboard: options are focusable buttons with a visible focus ring", async () => {
    await p.getByRole("button", { name: "Alpha 2" }).focus();
    await p.keyboard.press("Tab");
    const focused = p.getByRole("button", { name: "Bravo 2" });
    assert(await focused.evaluate((el) => el === document.activeElement && el.matches(":focus-visible")), "Tab did not move focus to the next option");
    const outline = await focused.evaluate((el) => getComputedStyle(el).outlineStyle);
    assert(outline !== "none", "no focus outline");
  });

  await step("correct answers are not revealed while the quiz is active", async () => {
    const html = await p.content();
    assert(!/isCorrect|is-correct|Correct answer/.test(html), "correctness leaked into the active quiz page");
  });

  const before = await balanceInDb();
  await step("last question goes to the pre-submission review, then submit lands on the result", async () => {
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/review`), p.getByRole("link", { name: "Review answers" }).click()]);
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/result`), p.getByRole("button", { name: "Submit quiz", exact: true }).click().then(() => p.getByRole("button", { name: "Yes, submit quiz" }).click())]);
  });

  await step("result shows the real score, accuracy, earned points and balance", async () => {
    await p.waitForTimeout(1600); // CountUp animation
    const t = await p.locator("main").innerText();
    const a = await prisma.quizAttempt.findUniqueOrThrow({ where: { studentId_homeworkId: { studentId: student.id, homeworkId: quiz.id } } });
    assert(a.status === "COMPLETED" && a.score === 2, `attempt ${a.status} ${a.score}`);
    assert((await p.getByTestId("result-score").innerText()).replace(/\s/g, "") === "2/3", "score");
    assert(t.includes("67%"), "accuracy");
    assert((await p.getByTestId("result-earned").innerText()).trim() === "+2", "earned");
    assert(/2\s*Correct/.test(t) && /1\s*Incorrect/.test(t) && /3\s*Questions/.test(t), "summary chips");
    const bal = await balanceInDb();
    assert(bal === before + 2, `balance ${before} -> ${bal}`);
    assert((await p.getByTestId("result-balance").innerText()).replace(/\D/g, "") === String(bal), "balance shown");
    assert((await coins(p).count()) >= 2, "coin missing on result page");
    assert(t.includes("Nice Work!") || t.includes("Great Job!") || t.includes("Quiz Complete"), "headline");
  });

  await step("reloading the result page awards nothing extra", async () => {
    const bal = await balanceInDb();
    await p.reload({ waitUntil: "networkidle" });
    await p.reload({ waitUntil: "networkidle" });
    assert((await balanceInDb()) === bal, "balance changed on reload");
    assert((await prisma.quizAttempt.count({ where: { studentId: student.id, homeworkId: quiz.id } })) === 1, "extra attempt");
  });

  await step("three actions in order: Return to Quizzes, View Leaderboard (middle, primary), Review Answers", async () => {
    const labels = (await p.locator(".sa-qr-actions > *").allInnerTexts()).map((s) => s.trim());
    assert(JSON.stringify(labels) === JSON.stringify(["Return to Quizzes", "View Leaderboard", "Review Answers"]), labels.join(" | "));
    assert((await p.locator(".sa-qr-actions > :nth-child(2)").getAttribute("class")).includes("is-primary"), "middle is not primary");
  });

  await step("Review Answers shows each answer with correct/incorrect and the right answer", async () => {
    await Promise.all([p.waitForURL(`${BASE}/quiz/${quiz.id}/answers`), p.getByRole("link", { name: "Review Answers" }).click()]);
    assert((await p.locator(".sa-qa-item").count()) === 3, "3 items");
    assert((await p.locator(".sa-qa-item.is-good").count()) === 2 && (await p.locator(".sa-qa-item.is-bad").count()) === 1, "statuses");
    const t = await p.locator(".sa-qa-item.is-bad").innerText();
    assert(t.includes("Bravo 1") && t.includes("Alpha 1"), "wrong + correct answer shown");
  });

  await step("View Leaderboard opens the student's own program leaderboard with the coin", async () => {
    await p.goto(`${BASE}/quiz/${quiz.id}/result`, { waitUntil: "networkidle" });
    await Promise.all([p.waitForURL(`${BASE}/dashboard/leaderboard`), p.getByRole("link", { name: "View Leaderboard" }).click()]);
    await p.locator('[aria-busy="true"]').waitFor({ state: "detached" });
    await p.waitForLoadState("networkidle");
    assert((await p.locator("main").innerText()).includes(student.firstName), "student not on their leaderboard");
    assert((await coins(p).count()) >= 1, "no coin on leaderboard");
  });

  await step("Return to Quizzes lands on the dashboard quiz list, which shows the coin", async () => {
    await p.goto(`${BASE}/quiz/${quiz.id}/result`, { waitUntil: "networkidle" });
    await Promise.all([p.waitForURL(`${BASE}/dashboard#quizzes`), p.getByRole("link", { name: "Return to Quizzes" }).click()]);
    await p.locator('[aria-busy="true"]').waitFor({ state: "detached" });
    await p.waitForLoadState("networkidle");
    assert((await p.locator("#quizzes").count()) === 1, "no quiz list anchor");
    assert((await coins(p).count()) >= 1, "no coin on dashboard");
  });

  await step("profile shows ArenaPoints with the coin", async () => {
    await p.goto(`${BASE}/dashboard/profile`, { waitUntil: "networkidle" });
    assert((await coins(p).count()) >= 1, "no coin on profile");
  });

  await step("answer review is not available for someone else's quiz state (in-progress redirects)", async () => {
    await p.goto(`${BASE}/quiz/${failQuiz.id}/answers`, { waitUntil: "networkidle" });
    assert(!p.url().endsWith("/answers"), "answers page reachable without a completed attempt");
  });

  // ---------------- failure path ----------------
  await step("tab switches are counted on the chip; the 3rd fails the quiz and shows the failed result", async () => {
    await p.goto(`${BASE}/quiz/${failQuiz.id}`, { waitUntil: "networkidle" });
    await Promise.all([p.waitForURL(`${BASE}/quiz/${failQuiz.id}/q/0`), p.getByRole("button", { name: "Enter Arena" }).click()]);
    await p.waitForLoadState("networkidle");
    const away = async () => p.evaluate(() => { window.dispatchEvent(new Event("blur")); });
    const back = async () => p.evaluate(() => { window.dispatchEvent(new Event("focus")); });
    await away(); await p.waitForFunction(() => /Tab switches\s*1 \/ 3/.test(document.body.innerText)); await back();
    await away(); await p.waitForFunction(() => /Tab switches\s*2 \/ 3/.test(document.body.innerText)); await back();
    await Promise.all([p.waitForURL(`${BASE}/quiz/${failQuiz.id}/result`), away()]);
    await p.waitForLoadState("networkidle");
    const t = await p.locator("main").innerText();
    assert(/Quiz failed/i.test(t) && t.includes("Excessive tab switching"), "failure reason");
    assert(!/Great Job|Nice Work/.test(t), "celebration shown for a failed quiz");
    assert(t.includes("0 / 3") && t.includes("3 / 3"), "recorded score / switch count");
    assert(t.includes("No ArenaPoints were awarded"), "no-points note");
    assert((await p.locator('.sa-qr-actions .is-disabled', { hasText: "Review Answers" }).count()) === 1, "review should be disabled");
    const a = await prisma.quizAttempt.findUniqueOrThrow({ where: { studentId_homeworkId: { studentId: student.id, homeworkId: failQuiz.id } } });
    assert(a.status === "FAILED" && a.score === 0, "DB record");
  });

  await step("a failed quiz cannot be restarted or resumed", async () => {
    await p.goto(`${BASE}/quiz/${failQuiz.id}/q/0`, { waitUntil: "networkidle" });
    assert(p.url().endsWith(`/quiz/${failQuiz.id}/result`), `went to ${p.url()}`);
  });

  // ---------------- responsive + light ----------------
  for (const [label, vp, theme] of [["phone", { width: 375, height: 812 }, "dark"], ["tablet", { width: 768, height: 1024 }, "light"]]) {
    await step(`${label} (${theme}): quiz and result pages have no horizontal overflow`, async () => {
      const q = await prisma.homework.create({
        data: {
          title: `Resp ${label} ${RUN}`, mode: "QUIZ", status: "OPEN", joinCode: `QR${Math.random().toString(36).slice(2, 10)}`, subjectId: subject.id,
          targetGroups: { create: { groupId: group.id } },
          questions: { create: [{ order: 0, type: "MULTIPLE_CHOICE", text: "A long question text that should wrap nicely on a narrow phone screen without overflowing?", options: { create: [{ text: "A fairly long answer option number one", isCorrect: true, order: 0 }, { text: "Option two", order: 1 }] } }] },
        },
      });
      const m = await page(vp, theme);
      await m.goto(`${BASE}/quiz/${q.id}`, { waitUntil: "networkidle" });
      await Promise.all([m.waitForURL(`${BASE}/quiz/${q.id}/q/0`), m.getByRole("button", { name: "Enter Arena" }).click()]);
      await m.waitForLoadState("networkidle");
      assert((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "quiz page overflows");
      const box = await m.locator(".sa-qt-option").first().boundingBox();
      assert(box.height >= 44, "answer button too small to tap");
      await m.screenshot({ path: `/tmp/shots/qx-${label}-q.png`, fullPage: true });
      await m.getByRole("button", { name: "A fairly long answer option number one" }).click();
      await m.waitForSelector(".sa-qt-option.is-selected");
      await m.waitForLoadState("networkidle");
      await Promise.all([m.waitForURL(`${BASE}/quiz/${q.id}/review`), m.getByRole("link", { name: "Review answers" }).click()]);
      await Promise.all([m.waitForURL(`${BASE}/quiz/${q.id}/result`), m.getByRole("button", { name: "Submit quiz", exact: true }).click().then(() => m.getByRole("button", { name: "Yes, submit quiz" }).click())]);
      await m.waitForTimeout(1500);
      assert((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "result page overflows");
      await m.screenshot({ path: `/tmp/shots/qx-${label}-r.png`, fullPage: true });
      await prisma.homework.delete({ where: { id: q.id } });
    });
  }
} finally {
  await prisma.homework.deleteMany({ where: { title: { contains: RUN } } });
  await prisma.user.deleteMany({ where: { id: student.id } });
  await browser.close();
  await prisma.$disconnect();
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
