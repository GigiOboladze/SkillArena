// Academic Reports (PDF) - end to end against a running production-mode app.
//
// Covers all four reports through their real routes, with real sessions:
//   1. Lecturer Quiz Report        GET /admin/quizzes/[id]/report
//   2. Lecturer HootArena Report   GET /admin/hootarena/[id]/report
//   3. Student Quiz Submission     GET /quiz/[id]/report
//   4. Student HootArena Submission GET /dashboard/hootarena/[id]/report
// and checks what each PDF actually PRINTS (e2e/pdf-text.mjs), who may
// download it (authorization matrix), historical accuracy after edits, that
// downloading never changes academic data, the HootArena account link /
// resume, the live session driven over Socket.IO, and the download button.
//
// LOCAL / DISPOSABLE DATABASE ONLY (qa-lib refuses anything else). Every row
// it creates is tagged and removed at the end.
//
// Run: npx tsx e2e/academic-reports.mjs   (needs SMOKE_BASE_URL + DATABASE_URL)
import { io } from "socket.io-client";
import { prisma, login, ssrForms, postForm, check, assert, finish, BASE, getBrowser } from "./qa-lib.mjs";
import { makeQuizFixture, dropFixture, QA_PW } from "./qa-fixture.mjs";
import { extractPdfText, boldTexts, flat } from "./pdf-text.mjs";
import { hashPassword } from "../src/lib/password.ts";
import { signSessionEnvelope, newAdminEntry, sessionCookieName } from "../src/lib/session-core.ts";
import { HOOT_QUESTION_SECONDS } from "../src/lib/hootarena/scoring.ts";

const TAG = "ar" + Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookieHeader = (cookies) => cookies.map((c) => `${c.name}=${c.value}`).join("; ");

/** GET a report route as a given session. Never follows redirects. */
async function get(cookies, path) {
  const t0 = performance.now();
  const res = await fetch(BASE + path, { redirect: "manual", headers: cookies ? { cookie: typeof cookies === "string" ? cookies : cookieHeader(cookies) } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    ms: performance.now() - t0,
    type: res.headers.get("content-type") ?? "",
    disposition: res.headers.get("content-disposition") ?? "",
    cache: res.headers.get("cache-control") ?? "",
    nosniff: res.headers.get("x-content-type-options") ?? "",
    location: res.headers.get("location") ?? "",
    buf,
    isPdf: buf.subarray(0, 5).toString("latin1") === "%PDF-",
  };
}
const pdfText = (r) => flat(extractPdfText(r.buf).text);
function assertPdf(r, label) {
  assert(r.status === 200, `${label}: status ${r.status} (${r.buf.toString("utf8").slice(0, 120)})`);
  assert(r.type.startsWith("application/pdf"), `${label}: content-type ${r.type}`);
  assert(r.isPdf, `${label}: body is not a PDF`);
  assert(/private/.test(r.cache) && /no-store/.test(r.cache), `${label}: cache-control ${r.cache}`);
  assert(r.nosniff === "nosniff", `${label}: missing nosniff`);
  assert(/^attachment; filename="[\x20-\x7e]+\.pdf"; filename\*=UTF-8''[^\s"]+\.pdf$/.test(r.disposition), `${label}: disposition ${r.disposition}`);
}
function assertRefused(r, label, statuses = [404]) {
  assert(statuses.includes(r.status), `${label}: expected ${statuses.join("/")}, got ${r.status}`);
  assert(!r.isPdf, `${label}: a PDF was served`);
}

// ---------------------------------------------------------------- fixtures
const fx = await makeQuizFixture(TAG, { students: 4, questions: 4 });
const [A, B, C, D] = fx.students; // A completes via UI; B in progress; C failed; D legacy completed
const groupI = fx.group;
const groupII = fx.subject.groups[1];
const hash = await hashPassword(QA_PW);
const programId = fx.subject.programId;
const mkStaff = (suffix, role) =>
  prisma.user.create({ data: { username: `qa-${TAG}-${suffix}`, firstName: `Staff${suffix}`, lastName: TAG, passwordHash: hash, role, programId } });
const L1 = await mkStaff("lect1", "LECTURER"); // teaches group I (the quiz's group) and hosts the session
const L2 = await mkStaff("lect2", "LECTURER"); // teaches group II only
const JC = await mkStaff("jc", "JUNIOR_CAPTAIN");
const SM = await mkStaff("sm", "SUCCESS_MANAGER");
const MC = await mkStaff("mc", "MIDDLE_CAPTAIN"); // manages only quizzes it owns
await prisma.lecturerAssignment.create({ data: { userId: L1.id, subjectId: fx.subject.id, groupId: groupI.id } });
if (groupII) await prisma.lecturerAssignment.create({ data: { userId: L2.id, subjectId: fx.subject.id, groupId: groupII.id } });
const staffIds = [L1, L2, JC, SM, MC].map((s) => s.id);
const superAdmin = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN", isActive: true } });
const superCookie = `${sessionCookieName()}=${await signSessionEnvelope({ admin: newAdminEntry(superAdmin.id, superAdmin.username, superAdmin.sessionVersion) })}`;

// A draft quiz with Georgian text and a fenced code block, owned by L1.
const draft = await prisma.homework.create({
  data: {
    title: `ქართული ტესტი ${TAG}`, mode: "QUIZ", status: "DRAFT", subjectId: fx.subject.id, ownerUserId: L1.id,
    joinCode: `QD${Date.now().toString(36)}`.toUpperCase(), targetGroups: { create: { groupId: groupI.id } },
    questions: {
      create: [
        { order: 0, type: "MULTIPLE_CHOICE", text: "რომელი ბრძანება ქმნის დირექტორიას?", options: { create: [{ text: "mkdir", order: 0, isCorrect: true }, { text: "rm -rf", order: 1 }, { text: "ls", order: 2 }] } },
        { order: 1, type: "MULTIPLE_CHOICE", text: "What does this print?\n```\nconsole.log(\"<div>\" + 1 + 1);\n```", options: { create: [{ text: "<div>11", order: 0, isCorrect: true }, { text: "<div>2", order: 1 }] } },
      ],
    },
  },
});
const empty = await prisma.homework.create({
  data: { title: `Empty ${TAG}`, mode: "QUIZ", status: "DRAFT", subjectId: fx.subject.id, ownerUserId: L1.id, joinCode: `QE${Date.now().toString(36)}`.toUpperCase(), targetGroups: { create: { groupId: groupI.id } } },
});
const quizIds = [draft.id, empty.id];
const gameIds = [];

const sA = await login(A.username, QA_PW);
const sB = await login(B.username, QA_PW);
const sC = await login(C.username, QA_PW);
const sD = await login(D.username, QA_PW);
const sOut = fx.outsider ? await login(fx.outsider.username, QA_PW) : null;
const sL1 = await login(L1.username, QA_PW);
const sL2 = await login(L2.username, QA_PW);
const sJC = await login(JC.username, QA_PW);
const sSM = await login(SM.username, QA_PW);
const sMC = await login(MC.username, QA_PW);

const quizPath = `/quiz/${fx.quiz.id}`;
const lecturerQuizUrl = (id) => `/admin/quizzes/${id}/report`;
const studentQuizUrl = (id) => `/quiz/${id}/report`;
const lecturerHootUrl = (id) => `/admin/hootarena/${id}/report`;
const studentHootUrl = (id) => `/dashboard/hootarena/${id}/report`;
const timings = [];

try {
  // ============================================================ 1. Lecturer quiz report
  await check("lecturer quiz report: assigned lecturer gets a PDF with every question, every option and the answer key", async () => {
    const r = await get(sL1.cookies, lecturerQuizUrl(fx.quiz.id));
    assertPdf(r, "L1");
    timings.push(r.ms);
    const t = pdfText(r);
    for (const q of fx.questions) {
      assert(t.includes(q.text), `missing question "${q.text}"`);
      for (const o of q.options) assert(t.includes(o.text), `missing option "${o.text}"`);
    }
    assert(t.includes("QUIZ REPORT"), "kicker missing");
    assert((t.match(/Correct answer/g) ?? []).length === fx.questions.length, "one correct-answer line per question expected");
    // Q1's correct option is index 0: "opt 1.1".
    assert(t.includes("Correct answer: A. opt 1.1"), "answer key line for Q1 wrong");
    for (const s of fx.students) assert(!t.includes(s.username) && !t.includes(s.firstName), "student data printed in lecturer quiz report");
    assert(!/Success rate|Submitted answer/.test(t), "statistics / student answers in a quiz report");
    assert(t.includes("Page 1 of 1"), "page numbering missing");
  });
  await check("lecturer quiz report: super admin may download; filename is safe ASCII + UTF-8", async () => {
    const r = await get(superCookie, lecturerQuizUrl(fx.quiz.id));
    assertPdf(r, "super admin");
    assert(/filename="SkillArena_Quiz_QA-quiz-/.test(r.disposition), `filename ${r.disposition}`);
  });
  await check("lecturer quiz report: other-group lecturer, junior captain, success manager, non-owner captain get 404", async () => {
    for (const [label, s] of [["L2", sL2], ["JC", sJC], ["SM", sSM], ["MC", sMC]]) {
      if (label === "L2" && !groupII) continue;
      assertRefused(await get(s.cookies, lecturerQuizUrl(fx.quiz.id)), label);
    }
  });
  await check("lecturer quiz report: a student never gets it; signed-out redirects to /login", async () => {
    assertRefused(await get(sA.cookies, lecturerQuizUrl(fx.quiz.id)), "student", [307, 404]);
    const anon = await get(null, lecturerQuizUrl(fx.quiz.id));
    assertRefused(anon, "anon", [307]);
    assert(anon.location.includes("/login"), `anon redirected to ${anon.location}`);
  });
  await check("lecturer quiz report: draft quiz works, prints Georgian and code exactly", async () => {
    const r = await get(sL1.cookies, lecturerQuizUrl(draft.id));
    assertPdf(r, "draft");
    const ex = extractPdfText(r.buf);
    const t = flat(ex.text);
    assert(t.includes("რომელი ბრძანება ქმნის დირექტორიას?"), "Georgian question text not extractable");
    assert(t.includes('console.log("<div>" + 1 + 1);'), "code line not printed verbatim");
    assert(t.includes("<div>11") && t.includes("rm -rf"), "options with markup characters missing");
    assert(!t.includes("�"), "unmapped glyph in output");
    assert(ex.fontNames.some((f) => /NotoSansGeorgian/.test(f)) && ex.fontNames.some((f) => /NotoSansMono/.test(f)), `fonts ${ex.fontNames}`);
    assert(/filename\*=UTF-8''SkillArena_Quiz_%E1%83/.test(r.disposition), `UTF-8 filename missing Georgian: ${r.disposition}`);
    assert(/filename="SkillArena_Quiz_[A-Za-z0-9-]+\.pdf"/.test(r.disposition), `ASCII fallback not transliterated: ${r.disposition}`);
  });
  await check("lecturer quiz report: zero questions -> 409 with a readable reason; unknown id -> 404", async () => {
    const r = await get(sL1.cookies, lecturerQuizUrl(empty.id));
    assertRefused(r, "empty", [409]);
    assert(r.type.startsWith("text/plain") && r.buf.length > 5, "409 reason missing");
    assertRefused(await get(sL1.cookies, lecturerQuizUrl("does-not-exist")), "unknown");
  });

  // ============================================================ 3. Student quiz submission report
  // A takes the quiz through the real (no-JS) forms: Q1 correct, Q2 wrong,
  // Q3 left unanswered, Q4 correct.
  const findForm = (forms, re) => forms.find((f) => re.test(f.text));
  const answer = async (s, qi, oi) => {
    const path = `${quizPath}/q/${qi}`;
    const { forms } = await ssrForms(s.cookies, path);
    const opt = fx.questions[qi].options[oi];
    const f = forms.find((x) => x.fields.some(([, v]) => v.includes(opt.id)));
    assert(f, `answer form q${qi} o${oi} missing`);
    await postForm(s.cookies, path, f.fields);
  };
  await check("student completes the quiz through the real forms; a submission snapshot is stored", async () => {
    const { forms } = await ssrForms(sA.cookies, quizPath);
    const start = findForm(forms, /Enter Arena/);
    assert(start, "start form missing");
    await postForm(sA.cookies, quizPath, start.fields);
    await answer(sA, 0, 0);
    await answer(sA, 1, 2);
    await ssrForms(sA.cookies, `${quizPath}/q/2`); // viewed, not answered
    await answer(sA, 3, 3);
    const review = await ssrForms(sA.cookies, `${quizPath}/review`);
    const submit = findForm(review.forms, /Submit|Finish/i);
    assert(submit, "submit form missing");
    await postForm(sA.cookies, `${quizPath}/review`, submit.fields);
    const at = await prisma.quizAttempt.findFirst({ where: { studentId: A.id, homeworkId: fx.quiz.id } });
    assert(at.status === "COMPLETED", `status ${at.status}`);
    assert(at.score === 2 && at.totalQuestions === 4, `score ${at.score}/${at.totalQuestions}`);
    const snap = at.submissionSnapshot;
    assert(snap && snap.v === 1 && snap.questions.length === 4, "snapshot missing or malformed");
    assert(snap.questions[0].selectedOptionId === fx.questions[0].options[0].id, "snapshot Q1 selection wrong");
    assert(snap.questions[2].selectedOptionId === null, "snapshot Q3 should be unanswered");
  });

  let before;
  const academicState = async () => {
    const [attempts, answers, wallet, tx] = await Promise.all([
      prisma.quizAttempt.findMany({ where: { homeworkId: fx.quiz.id }, orderBy: { id: "asc" }, select: { id: true, status: true, score: true, totalQuestions: true, tabSwitchCount: true, completedAt: true, submissionSnapshot: true } }),
      prisma.attemptAnswer.findMany({ where: { attempt: { homeworkId: fx.quiz.id } }, orderBy: { id: "asc" }, select: { id: true, selectedOptionId: true, isCorrect: true, answeredAt: true } }),
      prisma.arenaWallet.findMany({ where: { userId: { in: fx.students.map((s) => s.id) } }, orderBy: { userId: "asc" } }),
      prisma.arenaPointsTransaction.findMany({ where: { userId: { in: fx.students.map((s) => s.id) } }, orderBy: { id: "asc" } }),
    ]);
    return JSON.stringify({ attempts, answers, wallet, tx });
  };
  await check("student quiz report: every question + option, the student's OWN choice marked - never the answer key", async () => {
    before = await academicState();
    const r = await get(sA.cookies, studentQuizUrl(fx.quiz.id));
    assertPdf(r, "A");
    timings.push(r.ms);
    const ex = extractPdfText(r.buf);
    const t = flat(ex.text);
    assert(t.includes("QUIZ SUBMISSION REPORT"), "kicker");
    assert(t.includes(A.firstName) && t.includes(A.lastName) && t.includes(A.username), "identity missing");
    // Q1 correct (A), Q2 wrong: picked C although B is correct, Q3 skipped, Q4 correct (D).
    assert(t.includes("A. opt 1.1 B. opt 1.2 C. opt 1.3 D. opt 1.4 Submitted answer: A. opt 1.1"), "Q1 options + answer");
    assert(t.includes("D. opt 2.4 Submitted answer: C. opt 2.3"), "Q2 answer is the student's (wrong) choice, not the key");
    assert(t.includes("D. opt 3.4 Submitted answer: Not answered"), "Q3 not answered");
    assert(t.includes("Submitted answer: D. opt 4.4"), "Q4 answer");
    for (const q of fx.questions) assert(t.includes(q.text), `question "${q.text}" missing`);
    for (const o of fx.questions.flatMap((q) => q.options.map((x) => x.text))) assert(t.includes(o), `option "${o}" missing`);
    assert((t.match(/Submitted answer/g) ?? []).length === 4, "one submitted-answer line per question");
    assert(!/Correct answer|Success rate|correct|score/i.test(t), "answer key / score wording leaked");
    // The only marks on options are the student's selections: the answer key is
    // not in the report data at all (types.ts), so a correct-but-unchosen option
    // (Q2's B) cannot be marked. Bold text is the only text-level mark: check it.
    const boldOptions = boldTexts(r.buf).filter((s) => /^opt \d\.\d$/.test(s));
    assert(boldOptions.join() === "opt 1.1,opt 2.3,opt 4.4", `bold (marked) options: ${boldOptions.join()}`);
    for (const s of [B, C, D, fx.outsider].filter(Boolean)) assert(!t.includes(s.username), "another student's data printed");
    assert(!ex.info.includes(A.username) && !ex.info.includes(A.firstName), "student identity in PDF metadata");
  });
  await check("student quiz report: repeated + concurrent downloads change nothing (attempts, answers, ArenaPoints)", async () => {
    const rs = await Promise.all(Array.from({ length: 6 }, () => get(sA.cookies, studentQuizUrl(fx.quiz.id))));
    for (const r of rs) assertPdf(r, "repeat");
    await get(sL1.cookies, lecturerQuizUrl(fx.quiz.id));
    assert((await academicState()) === before, "academic state changed by downloading reports");
  });
  await check("student quiz report: unfinished (IN_PROGRESS) and FAILED attempts -> 409, never a PDF", async () => {
    // B starts the quiz for real and stops; C's attempt is the anti-cheat
    // auto-fail outcome (fixture row: the 3-tab-switch path itself is covered
    // by the anti-cheat suites).
    const { forms } = await ssrForms(sB.cookies, quizPath);
    await postForm(sB.cookies, quizPath, findForm(forms, /Enter Arena/).fields);
    assert((await prisma.quizAttempt.findFirst({ where: { studentId: B.id, homeworkId: fx.quiz.id } }))?.status === "IN_PROGRESS", "B not in progress");
    await prisma.quizAttempt.create({ data: { studentId: C.id, homeworkId: fx.quiz.id, status: "FAILED", score: 0, totalQuestions: 4, tabSwitchCount: 3, failureReason: "TAB_SWITCH", completedAt: new Date() } });
    const rb = await get(sB.cookies, studentQuizUrl(fx.quiz.id));
    const rc = await get(sC.cookies, studentQuizUrl(fx.quiz.id));
    assertRefused(rb, "B in progress", [409]);
    assertRefused(rc, "C failed", [409]);
  });
  await check("student quiz report: no attempt / another program-group student -> 404; staff and signed-out never get it", async () => {
    if (sOut) assertRefused(await get(sOut.cookies, studentQuizUrl(fx.quiz.id)), "outsider", [404]);
    assertRefused(await get(sA.cookies, studentQuizUrl("does-not-exist")), "unknown");
    assertRefused(await get(sL1.cookies, studentQuizUrl(fx.quiz.id)), "staff", [307, 404]);
    assertRefused(await get(null, studentQuizUrl(fx.quiz.id)), "anon", [307]);
  });
  await check("student quiz report: legacy attempt (no snapshot) is reconstructed and labelled as such", async () => {
    // An attempt submitted before snapshots existed: COMPLETED, answers stored, no snapshot.
    const at = await prisma.quizAttempt.create({ data: { studentId: D.id, homeworkId: fx.quiz.id, status: "COMPLETED", score: 1, totalQuestions: 4, completedAt: new Date() } });
    const dl = new Date(Date.now() + 100_000);
    await prisma.attemptAnswer.createMany({ data: [
      { attemptId: at.id, questionId: fx.questions[0].id, selectedOptionId: fx.questions[0].options[0].id, isCorrect: true, deadlineAt: dl, answeredAt: new Date() },
      { attemptId: at.id, questionId: fx.questions[1].id, selectedOptionId: fx.questions[1].options[3].id, isCorrect: false, deadlineAt: dl, answeredAt: new Date() },
    ] });
    const r = await get(sD.cookies, studentQuizUrl(fx.quiz.id));
    assertPdf(r, "legacy");
    const t = pdfText(r);
    assert(t.includes("before SkillArena began keeping an exact copy"), "reconstruction note missing");
    assert(t.includes("Submitted answer: A. opt 1.1") && t.includes("Submitted answer: D. opt 2.4"), "legacy answers");
    assert((t.match(/Not answered/g) ?? []).length === 2, "legacy unanswered count");
    assert(!t.includes("Correct answer"), "answer key leaked");
  });
  await check("historical accuracy: editing the quiz after submission does not change the student's report", async () => {
    await prisma.question.update({ where: { id: fx.questions[0].id }, data: { text: `EDITED question ${TAG}` } });
    await prisma.option.update({ where: { id: fx.questions[0].options[0].id }, data: { text: `EDITED option ${TAG}` } });
    const s = pdfText(await get(sA.cookies, studentQuizUrl(fx.quiz.id)));
    assert(s.includes("QA question 1") && s.includes("A. opt 1.1 B. opt 1.2") && s.includes("Submitted answer: A. opt 1.1"), "student report followed the edit");
    assert(!s.includes("EDITED"), "edited wording appears in the historical report");
    const l = pdfText(await get(sL1.cookies, lecturerQuizUrl(fx.quiz.id)));
    assert(l.includes(`EDITED question ${TAG}`) && l.includes(`EDITED option ${TAG}`), "lecturer report should show the current quiz");
  });
  await check("historical accuracy: deleting a question keeps the snapshot report whole; an inconsistent legacy one is refused (409)", async () => {
    await prisma.question.delete({ where: { id: fx.questions[2].id } });
    const a = await get(sA.cookies, studentQuizUrl(fx.quiz.id));
    assertPdf(a, "snapshot after delete");
    const t = pdfText(a);
    assert(t.includes("QA question 3") && t.includes("Not answered"), "deleted question missing from the snapshot report");
    const d = await get(sD.cookies, studentQuizUrl(fx.quiz.id));
    assertRefused(d, "legacy after delete", [409]);
    assert(d.type.startsWith("text/plain"), "409 reason");
  });
  await check("UI: result page button downloads a PDF; failed attempt shows no button; dashboard lists PDF links", async () => {
    const pg = sA.page;
    await pg.goto(`${BASE}${quizPath}/result`);
    const btn = pg.locator(`a[href="${studentQuizUrl(fx.quiz.id)}"]`);
    assert((await btn.count()) === 1, "download button missing on result page");
    const [dl] = await Promise.all([pg.waitForEvent("download", { timeout: 20000 }), btn.click()]);
    assert(/^SkillArena_Quiz_.+\.pdf$/.test(dl.suggestedFilename()), `filename ${dl.suggestedFilename()}`);
    const path = await dl.path();
    const { readFileSync } = await import("node:fs");
    assert(readFileSync(path).subarray(0, 5).toString() === "%PDF-", "downloaded file is not a PDF");
    await sC.page.goto(`${BASE}${quizPath}/result`);
    assert((await sC.page.locator(`a[href="${studentQuizUrl(fx.quiz.id)}"]`).count()) === 0, "failed attempt offers a download");
    await pg.goto(`${BASE}/dashboard`);
    assert((await pg.locator(`a[href="${studentQuizUrl(fx.quiz.id)}"]`).count()) >= 1, "dashboard PDF link missing");
    await sC.page.goto(`${BASE}/dashboard`);
    assert((await sC.page.locator(`a[href="${studentQuizUrl(fx.quiz.id)}"]`).count()) === 0, "dashboard offers a failed attempt's PDF");
  });
  await check("UI: server error -> readable message + 'Try again'; retry succeeds; never saves an error as .pdf", async () => {
    const pg = sA.page;
    await pg.goto(`${BASE}${quizPath}/result`);
    let downloads = 0;
    pg.on("download", () => downloads++);
    await pg.route(`**${studentQuizUrl(fx.quiz.id)}`, (route) => route.fulfill({ status: 500, contentType: "text/html", body: "<html>boom</html>" }));
    const btn = pg.locator(`a[href="${studentQuizUrl(fx.quiz.id)}"]`);
    await btn.click();
    await pg.locator(".sa-dl-error", { hasText: "Unable to generate the report" }).waitFor({ timeout: 10000 });
    assert((await btn.innerText()).includes("Try again"), "button did not switch to Try again");
    assert(downloads === 0, "an error response was saved");
    await pg.unroute(`**${studentQuizUrl(fx.quiz.id)}`);
    const [dl] = await Promise.all([pg.waitForEvent("download", { timeout: 20000 }), btn.click()]);
    assert(dl.suggestedFilename().endsWith(".pdf"), "retry did not download");
    assert((await pg.locator(".sa-dl-error").innerText()).trim() === "", "error text not cleared after retry");
  });
  await check("UI: admin quiz page shows 'Download Quiz Report' to its lecturer", async () => {
    await sL1.page.goto(`${BASE}/admin/quizzes/${fx.quiz.id}`);
    assert((await sL1.page.locator(`a[href="${lecturerQuizUrl(fx.quiz.id)}"]`).count()) === 1, "quiz report button missing");
  });

  // ============================================================ 2 + 4. HootArena
  const pin = async () => {
    for (;;) {
      const p = String(100000 + Math.floor(Math.random() * 899999));
      if (!(await prisma.hootGame.findUnique({ where: { pin: p } }))) return p;
    }
  };
  const opts = (texts, correct) => ({ create: texts.map((text, i) => ({ text, order: i, isCorrect: correct.includes(i) })) });
  const game = await prisma.hootGame.create({
    data: {
      title: `HootArena ტესტი ${TAG}`, pin: await pin(), hostId: L1.id,
      questions: { create: [
        { order: 0, type: "SINGLE_CHOICE", text: "H1 Which command lists files?", options: opts(["pwd", "mkdir", "ls", "touch"], [2]) },
        { order: 1, type: "MULTIPLE_CHOICE", text: "H2 Which commands change files?", options: opts(["rm", "ls", "touch", "pwd"], [0, 2]) },
        { order: 2, type: "TRUE_FALSE", text: "H3 Git is distributed.", options: opts(["True", "False"], [0]) },
        { order: 3, type: "SINGLE_CHOICE", text: "H4 What does cd do?", options: opts(["Changes directory", "Copies"], [0]) },
        { order: 4, type: "SINGLE_CHOICE", text: "H5 Never presented question", options: opts(["x1", "x2"], [0]) },
      ] },
    },
    include: { questions: { orderBy: { order: "asc" }, include: { options: { orderBy: { order: "asc" } } } } },
  });
  gameIds.push(game.id);
  const HQ = game.questions;
  const optId = (q, i) => HQ[q].options[i].id;

  const browser = await getBrowser();
  const joinVia = async (page, nickname) => {
    await page.goto(`${BASE}/hootarena/join/${game.pin}`);
    await page.fill('input[name="username"]', nickname);
    await Promise.all([page.waitForURL(/\/hootarena\/play\//, { timeout: 20000 }), page.locator('button[type="submit"]').first().click()]);
    await page.goto("about:blank"); // drop the page's own player socket; the test drives answers itself
  };
  await check("HootArena: a signed-in student's player is linked to the account; an anonymous player is not", async () => {
    await joinVia(sA.page, `Nick-${TAG}`);
    const anonCtx = await browser.newContext();
    await joinVia(await anonCtx.newPage(), `Anon-${TAG}`);
    await anonCtx.close();
    const linked = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, userId: A.id } });
    const anon = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, username: `Anon-${TAG}` } });
    assert(linked && linked.username === `Nick-${TAG}`, "student player not linked");
    assert(anon && anon.userId === null, "anonymous player got an account link");
  });
  await check("HootArena: the same account joining from a second device resumes its one player", async () => {
    const second = await login(A.username, QA_PW);
    await joinVia(second.page, `Other-${TAG}`);
    await second.ctx.close();
    const mine = await prisma.hootPlayer.findMany({ where: { gameId: game.id, userId: A.id } });
    assert(mine.length === 1, `players for account: ${mine.length}`);
    assert(!(await prisma.hootPlayer.findFirst({ where: { gameId: game.id, username: `Other-${TAG}` } })), "second player created");
  });
  // Extra anonymous players created directly (as the concurrency suite does).
  const extra = [];
  for (let i = 0; i < 4; i++) extra.push(await prisma.hootPlayer.create({ data: { gameId: game.id, username: `P${i}-${TAG}`, clientToken: `tok-${i}-${TAG}-${Math.random().toString(36).slice(2)}` } }));
  const playerA = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, userId: A.id } });
  const playerAnon = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, username: `Anon-${TAG}` } });

  const connect = (cookie) => new Promise((resolve, reject) => {
    const s = io(`${BASE}/hootarena`, { path: "/socket.io", transports: ["websocket"], forceNew: true, ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}) });
    const t = setTimeout(() => reject(new Error("socket connect timeout")), 20000);
    s.on("connect", () => { clearTimeout(t); resolve(s); });
    s.on("connect_error", (e) => { clearTimeout(t); reject(e); });
  });
  const ack = (s, ev, p) => new Promise((resolve) => s.emit(ev, p, (okFlag, err) => resolve({ okFlag, err })));
  const waitDb = async (pred, label, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
      const g = await prisma.hootGame.findUnique({ where: { id: game.id } });
      if (pred(g)) return g;
      if (Date.now() > end) throw new Error(`timeout waiting for ${label} (status ${g.status}, q ${g.currentQuestionIndex})`);
      await sleep(100);
    }
  };
  const sockets = [];
  const joinSocket = async (p) => {
    const s = await connect();
    sockets.push(s);
    const r = await ack(s, "player:join", { gameId: game.id, playerId: p.id, clientToken: p.clientToken });
    assert(r.okFlag === true, `player:join failed: ${r.err}`);
    return s;
  };
  const answered = (s) => new Promise((resolve) => s.once("answer:you", resolve));
  const answerQ = async (s, q, idxs) => {
    const got = answered(s);
    s.emit("player:answer", { gameId: game.id, questionId: HQ[q].id, selectedOptionIds: idxs.map((i) => optId(q, i)) });
    await Promise.race([got, sleep(8000).then(() => { throw new Error(`no answer:you for q${q}`); })]);
  };
  const next = async (status, q) => {
    host.emit("host:next", { gameId: game.id });
    await waitDb((g) => g.status === status && (q === undefined || g.currentQuestionIndex === q), `${status} ${q ?? ""}`);
  };

  const host = await connect(cookieHeader(sL1.cookies));
  sockets.push(host);
  let late;
  let sLate;
  await check("HootArena: live session over Socket.IO stamps presentedAt and records answers", async () => {
    const hj = await ack(host, "host:join", { gameId: game.id });
    assert(hj.okFlag === true, `host:join failed: ${hj.err}`);
    const sA_ = await joinSocket(playerA);
    const sAnon = await joinSocket(playerAnon);
    const sx = await Promise.all(extra.map(joinSocket));
    await sleep(600);
    host.emit("host:start", { gameId: game.id });
    await waitDb((g) => g.status === "QUESTION" && g.currentQuestionIndex === 0, "Q1");
    // Q1 (single): A, P0, P1 correct; Anon, P2 wrong; P3 silent -> 3 of 5 = 60%.
    await Promise.all([answerQ(sA_, 0, [2]), answerQ(sAnon, 0, [0]), answerQ(sx[0], 0, [2]), answerQ(sx[1], 0, [2]), answerQ(sx[2], 0, [1])]);
    // A duplicate (changed) answer from A is ignored: the first answer stands.
    sA_.emit("player:answer", { gameId: game.id, questionId: HQ[0].id, selectedOptionIds: [optId(0, 0)] });
    await sleep(500);
    const dup = await prisma.hootResponse.findMany({ where: { questionId: HQ[0].id, playerId: playerA.id } });
    assert(dup.length === 1 && dup[0].selectedOptionIds[0] === optId(0, 2), "duplicate answer changed the stored response");
    const q1 = await prisma.hootQuestion.findUnique({ where: { id: HQ[0].id } });
    assert(q1.presentedAt, "presentedAt not stamped for Q1");
    assert((await prisma.hootQuestion.count({ where: { gameId: game.id, presentedAt: { not: null } } })) === 1, "only Q1 should be stamped");

    // Reports are refused while the session runs.
    assertRefused(await get(sL1.cookies, lecturerHootUrl(game.id)), "lecturer during session", [409]);
    assertRefused(await get(sA.cookies, studentHootUrl(game.id)), "student during session", [409]);

    // A second student joins only after Q1's answer window has closed.
    const closeAt = q1.presentedAt.getTime() + HOOT_QUESTION_SECONDS * 1000 + 1500;
    await waitDb((g) => g.status === "REVEAL", "auto-reveal after the 20s timer", HOOT_QUESTION_SECONDS * 1000 + 8000);
    await sleep(Math.max(0, closeAt - Date.now()));
    sLate = await login(B.username, QA_PW);
    await joinVia(sLate.page, `Late-${TAG}`);
    late = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, userId: B.id } });
    assert(late, "late student not linked");
    const sL = await joinSocket(late);

    await next("LEADERBOARD");
    await next("QUESTION", 1);
    // Q2 (multi, all-or-nothing): A, P0, P1, P2, Late correct; Anon picks only one -> 5 of 6 = 83%.
    await Promise.all([answerQ(sA_, 1, [0, 2]), answerQ(sAnon, 1, [0]), answerQ(sx[0], 1, [0, 2]), answerQ(sx[1], 1, [2, 0]), answerQ(sx[2], 1, [0, 2]), answerQ(sL, 1, [0, 2])]);
    await next("REVEAL");
    await next("LEADERBOARD");
    await next("QUESTION", 2); // Q3: nobody answers -> N/A
    await next("REVEAL");
    await next("LEADERBOARD");
    await next("QUESTION", 3); // Q4: only A answers (correct) -> 100%
    await answerQ(sA_, 3, [0]);
    await next("REVEAL");
    host.emit("host:end", { gameId: game.id }); // Q5 is never presented
    const g = await waitDb((x) => x.status === "FINISHED", "FINISHED");
    assert(g.finishedAt, "finishedAt missing");
    const stamped = await prisma.hootQuestion.findMany({ where: { gameId: game.id }, orderBy: { order: "asc" }, select: { presentedAt: true } });
    assert(stamped.map((q) => !!q.presentedAt).join() === "true,true,true,true,false", `presentedAt stamps ${stamped.map((q) => !!q.presentedAt)}`);
  });
  for (const s of sockets) s.disconnect();

  await check("lecturer HootArena report: success rates computed from stored responses (60%, 83%, N/A, 100%); unpresented question omitted", async () => {
    const r = await get(sL1.cookies, lecturerHootUrl(game.id));
    assertPdf(r, "lecturer hoot");
    timings.push(r.ms);
    const t = pdfText(r);
    assert(t.includes("HOOTARENA SESSION REPORT"), "kicker");
    assert(t.includes(`PIN ${game.pin}`), "PIN missing");
    assert(t.includes("4 of 5 questions presented"), "presented count");
    assert(t.includes("Success rate: 60% · 3 of 5 participants answered correctly"), "Q1 rate");
    assert(t.includes("Success rate: 83% · 5 of 6 participants answered correctly"), "Q2 rate");
    assert(t.includes("Success rate: N/A — No responses"), "Q3 N/A");
    assert(!/Success rate: 0%/.test(t), "0% printed for a question without responses");
    assert(t.includes("Success rate: 100% · 1 of 1 participants answered correctly") || t.includes("Success rate: 100% · 1 of 1 participant answered correctly"), "Q4 rate");
    assert(t.includes("Correct answers: A. rm; C. touch"), "multi-answer key");
    assert(!t.includes("H5 Never presented"), "unpresented question printed");
    for (const p of [playerA, playerAnon, late, ...extra]) assert(!t.includes(p.username), `player identity "${p.username}" printed`);
    assert(!t.includes(A.username) && !t.includes(B.username), "student identity printed");
    assert(!/points|rank/i.test(t), "points/rankings printed");
  });
  await check("lecturer HootArena report: host + super admin only (other lecturer, captains, success manager, students -> refused)", async () => {
    assertPdf(await get(superCookie, lecturerHootUrl(game.id)), "super admin");
    for (const [label, s] of [["L2", sL2], ["MC", sMC], ["JC", sJC], ["SM", sSM]]) assertRefused(await get(s.cookies, lecturerHootUrl(game.id)), label);
    assertRefused(await get(sA.cookies, lecturerHootUrl(game.id)), "student", [307, 404]);
    assertRefused(await get(null, lecturerHootUrl(game.id)), "anon", [307]);
  });
  await check("student HootArena report: own answers, 'Not answered', multi-answers; no key, no other players", async () => {
    const r = await get(sA.cookies, studentHootUrl(game.id));
    assertPdf(r, "A hoot");
    timings.push(r.ms);
    const ex = extractPdfText(r.buf);
    const t = flat(ex.text);
    assert(t.includes("HOOTARENA SUBMISSION REPORT") && t.includes(A.username) && t.includes(A.firstName), "header/identity");
    assert(t.includes("H1 Which command lists files? A. pwd B. mkdir C. ls D. touch Submitted answer: C. ls"), "Q1 own answer (first answer, not the duplicate)");
    assert(t.includes("Submitted answers: A. rm; C. touch"), "Q2 multi answers");
    assert(t.includes("H3 Git is distributed. A. True B. False Submitted answer: Not answered"), "Q3 not answered");
    assert(t.includes("Submitted answer: A. Changes directory"), "Q4");
    assert(!t.includes("H5 Never presented"), "unpresented question printed");
    assert(!t.includes("Not presented"), "A joined before every question - nothing is 'not presented'");
    assert(!/Correct answer|Success rate/.test(t), "answer key leaked");
    const bold = boldTexts(r.buf);
    for (const o of ["pwd", "mkdir", "ls", "rm", "touch", "True", "Changes directory"]) {
      const want = ["ls", "rm", "touch", "Changes directory"].includes(o);
      assert(bold.includes(o) === want, `option "${o}" ${want ? "should" : "must not"} be marked`);
    }
    for (const p of [playerAnon, late, ...extra]) assert(!t.includes(p.username), "another player's data printed");
    assert(!ex.info.includes(A.username), "identity in metadata");
  });
  await check("student HootArena report: late joiner gets 'Not presented' only where the record proves it", async () => {
    const r = await get(sLate.cookies, studentHootUrl(game.id));
    assertPdf(r, "late");
    const t = pdfText(r);
    assert(t.includes("D. touch Submitted answer: Not presented"), "Q1 should be not presented for the late joiner");
    assert(t.includes("Submitted answers: A. rm; C. touch"), "late Q2 answers");
    assert((t.match(/Not answered/g) ?? []).length === 2, "late Q3/Q4 should be not answered");
  });
  await check("student HootArena report: non-participant student -> 404; staff + signed-out never get it; survives logout", async () => {
    assertRefused(await get(sD.cookies, studentHootUrl(game.id)), "non-participant");
    assertRefused(await get(sL1.cookies, studentHootUrl(game.id)), "staff", [307, 404]);
    assertRefused(await get(null, studentHootUrl(game.id)), "anon", [307]);
    // Sign out everywhere (fresh login = new session) and download again.
    const again = await login(A.username, QA_PW);
    assertPdf(await get(again.cookies, studentHootUrl(game.id)), "after re-login");
    await again.ctx.close();
  });
  await check("separate sessions are isolated: another finished session's responses never mix in", async () => {
    const g2 = await prisma.hootGame.create({
      data: {
        title: `Second ${TAG}`, pin: await pin(), hostId: L1.id, status: "FINISHED", currentQuestionIndex: 0, startedAt: new Date(), finishedAt: new Date(),
        questions: { create: [{ order: 0, type: "SINGLE_CHOICE", text: "H1 Which command lists files?", presentedAt: new Date(), options: opts(["pwd", "ls"], [1]) }] },
      },
      include: { questions: { include: { options: { orderBy: { order: "asc" } } } } },
    });
    gameIds.push(g2.id);
    const q = g2.questions[0];
    const p1 = await prisma.hootPlayer.create({ data: { gameId: g2.id, username: `G2a-${TAG}`, clientToken: `g2a-${TAG}` } });
    const p2 = await prisma.hootPlayer.create({ data: { gameId: g2.id, username: `G2b-${TAG}`, clientToken: `g2b-${TAG}` } });
    await prisma.hootResponse.createMany({ data: [
      { gameId: g2.id, questionId: q.id, playerId: p1.id, selectedOptionIds: [q.options[1].id], isCorrect: true },
      { gameId: g2.id, questionId: q.id, playerId: p2.id, selectedOptionIds: [q.options[0].id], isCorrect: false },
    ] });
    const t2 = pdfText(await get(sL1.cookies, lecturerHootUrl(g2.id)));
    assert(t2.includes("Success rate: 50% · 1 of 2"), "second session rate");
    const t1 = pdfText(await get(sL1.cookies, lecturerHootUrl(game.id)));
    assert(t1.includes("Success rate: 60% · 3 of 5"), "first session rate changed");
  });
  await check("downloading HootArena reports changes no scores or responses", async () => {
    const snap = async () => JSON.stringify(await prisma.hootPlayer.findMany({ where: { gameId: game.id }, orderBy: { id: "asc" }, select: { id: true, score: true, responses: { orderBy: { id: "asc" }, select: { id: true, isCorrect: true, pointsAwarded: true, selectedOptionIds: true } } } }));
    const b = await snap();
    await Promise.all([get(sL1.cookies, lecturerHootUrl(game.id)), get(sA.cookies, studentHootUrl(game.id)), get(sLate.cookies, studentHootUrl(game.id))]);
    assert((await snap()) === b, "hoot data changed");
  });
  await check("UI: completed-sessions list, session page and the finished join screen offer the right downloads", async () => {
    await sL1.page.goto(`${BASE}/admin/hootarena`);
    assert((await sL1.page.locator(`a[href="${lecturerHootUrl(game.id)}"]`).count()) >= 1, "completed sessions list link missing");
    await sL1.page.goto(`${BASE}/admin/hootarena/${game.id}`);
    assert((await sL1.page.locator(`a[href="${lecturerHootUrl(game.id)}"]`).count()) >= 1, "session page link missing");
    // A browser without this game's player cookie lands on the finished join screen.
    const fresh = await login(A.username, QA_PW);
    await fresh.page.goto(`${BASE}/hootarena/join/${game.pin}`);
    assert((await fresh.page.locator(`a[href="${studentHootUrl(game.id)}"]`).count()) === 1, "finished join screen: participant download missing");
    await fresh.ctx.close();
    // The device that played is sent back to its play screen, whose finished view offers it too.
    await sA.page.goto(`${BASE}/hootarena/join/${game.pin}`);
    await sA.page.locator(`a[href="${studentHootUrl(game.id)}"]`).waitFor({ timeout: 15000 });
    await sD.page.goto(`${BASE}/hootarena/join/${game.pin}`);
    assert((await sD.page.locator(`a[href="${studentHootUrl(game.id)}"]`).count()) === 0, "non-participant offered a download");
    await sA.page.goto(`${BASE}/dashboard`);
    assert((await sA.page.locator(`a[href="${studentHootUrl(game.id)}"]`).count()) === 1, "dashboard HootArena section link missing");
  });

  // ============================================================ load + rate limiting
  await check("concurrent downloads: 48 parallel across 4 viewers all succeed with valid PDFs", async () => {
    const jobs = [
      ...Array.from({ length: 12 }, () => [superCookie, lecturerQuizUrl(draft.id)]),
      ...Array.from({ length: 12 }, () => [superCookie, lecturerHootUrl(game.id)]),
      ...Array.from({ length: 12 }, () => [cookieHeader(sLate.cookies), studentHootUrl(game.id)]),
      ...Array.from({ length: 12 }, () => [cookieHeader(sC.cookies), lecturerQuizUrl(fx.quiz.id)]), // refused fast (proxy)
    ];
    const t0 = performance.now();
    const rs = await Promise.all(jobs.map(([c, u]) => get(c, u)));
    const wall = performance.now() - t0;
    const pdfs = rs.slice(0, 36);
    for (const r of pdfs) assertPdf(r, "parallel");
    const ms = pdfs.map((r) => r.ms).sort((a, b) => a - b);
    console.log(`   parallel x36 PDFs: wall ${wall.toFixed(0)}ms, per-request min ${ms[0].toFixed(0)} / median ${ms[18].toFixed(0)} / max ${ms[35].toFixed(0)}ms`);
    assert(rs.slice(36).every((r) => !r.isPdf), "student received an admin report under load");
  });
  await check("rate limit: a viewer is capped at 30 reports per minute with a readable 429", async () => {
    // 32 sequential requests from one viewer: once the cap is hit, every later
    // one is a 429 with a text reason (earlier requests in the window count too).
    const rs = [];
    for (let i = 0; i < 32; i++) rs.push(await get(sD.cookies, studentHootUrl("nonexistent")));
    const codes = rs.map((r) => r.status);
    const first429 = codes.indexOf(429);
    const limited = rs.filter((r) => r.status === 429);
    assert(first429 > 0 && first429 <= 30, `statuses ${codes.join(",")}`);
    assert(codes.slice(0, first429).every((c) => c === 404) && codes.slice(first429).every((c) => c === 429), `statuses ${codes.join(",")}`);
    assert(limited[0].type.startsWith("text/plain"), "429 should be a short text reason");
  });
  if (timings.length) {
    const s = [...timings].sort((a, b) => a - b);
    console.log(`   single-request timings (ms): ${s.map((x) => x.toFixed(0)).join(", ")}`);
  }
} finally {
  await prisma.hootGame.deleteMany({ where: { id: { in: gameIds } } });
  await prisma.homework.deleteMany({ where: { id: { in: quizIds } } });
  await dropFixture(fx);
  await prisma.user.deleteMany({ where: { id: { in: staffIds } } });
}
await finish();
