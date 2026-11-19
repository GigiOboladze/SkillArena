// QA: quiz attempt integrity under duplicate/concurrent/tampered requests.
// Deterministic fixture (known correct options), real server, real DB rows.
import { prisma, login, ssrForms, postForm, check, assert, finish, BASE } from "./qa-lib.mjs";
import { makeQuizFixture, dropFixture, QA_PW } from "./qa-fixture.mjs";
const TAG = "qi" + Date.now().toString(36);
const fx = await makeQuizFixture(TAG, { students: 3, questions: 3 });
const [A, B, C] = fx.students;
const quizPath = `/quiz/${fx.quiz.id}`;
const sA = await login(A.username, QA_PW);
const sB = await login(B.username, QA_PW);
const sC = await login(C.username, QA_PW);
const findForm = (forms, re) => forms.find((f) => re.test(f.text));
const status5xx = (rs) => rs.filter((r) => r.status >= 500);
try {
  await check("concurrent 'Enter Arena' x6 creates exactly one attempt and no server errors", async () => {
    const { forms } = await ssrForms(sA.cookies, quizPath);
    const f = findForm(forms, /Enter Arena/); assert(f, "start form missing");
    const rs = await Promise.all(Array.from({ length: 6 }, () => postForm(sA.cookies, quizPath, f.fields)));
    const bad = status5xx(rs); assert(!bad.length, `${bad.length} x 5xx: ${bad[0]?.body.match(/<title>[^<]*/)?.[0]}`);
    const n = await prisma.quizAttempt.count({ where: { studentId: A.id, homeworkId: fx.quiz.id } });
    assert(n === 1, `attempts=${n}`);
  });

  // Answer questions: A answers Q1 correct, Q2 wrong, Q3 correct -> expected 2.
  const answer = async (s, qi, oi) => {
    const path = `${quizPath}/q/${qi}`;
    const { forms } = await ssrForms(s.cookies, path);
    const opt = fx.questions[qi].options[oi];
    const f = forms.find((x) => x.fields.some(([, v]) => v.includes(opt.id)));
    assert(f, `answer form for q${qi} o${oi} missing (forms: ${forms.map((x) => x.text).join(" | ")})`);
    return { path, f };
  };
  await check("concurrent duplicate answer submissions x5 do not error and store one row", async () => {
    const { path, f } = await answer(sA, 0, 0);
    const rs = await Promise.all(Array.from({ length: 5 }, () => postForm(sA.cookies, path, f.fields)));
    const bad = status5xx(rs); assert(!bad.length, `${bad.length} x 5xx`);
    const rows = await prisma.attemptAnswer.count({ where: { attempt: { studentId: A.id, homeworkId: fx.quiz.id }, questionId: fx.questions[0].id } });
    assert(rows === 1, `rows=${rows}`);
  });
  await check("changing an answer before submit keeps only the latest choice", async () => {
    let x = await answer(sA, 1, 2); await postForm(sA.cookies, x.path, x.f.fields); // wrong first
    x = await answer(sA, 1, 1); await postForm(sA.cookies, x.path, x.f.fields); // correct
    x = await answer(sA, 1, 3); await postForm(sA.cookies, x.path, x.f.fields); // wrong final
    const row = await prisma.attemptAnswer.findFirst({ where: { attempt: { studentId: A.id, homeworkId: fx.quiz.id }, questionId: fx.questions[1].id } });
    assert(row.selectedOptionId === fx.questions[1].options[3].id, "latest selection not stored");
  });
  await check("tampered answer (option from another question) is rejected without 5xx and not stored", async () => {
    const { path, f } = await answer(sA, 2, 2);
    const foreign = fx.questions[0].options[0].id;
    const tampered = f.fields.map(([k, v]) => [k, v.replace(fx.questions[2].options[2].id, foreign)]);
    const r = await postForm(sA.cookies, path, tampered);
    assert(r.status < 500, `status ${r.status}`);
    const row = await prisma.attemptAnswer.findFirst({ where: { attempt: { studentId: A.id, homeworkId: fx.quiz.id }, questionId: fx.questions[2].id } });
    assert(!row?.selectedOptionId || row.selectedOptionId !== foreign, "foreign option stored");
    const x = await answer(sA, 2, 2); await postForm(sA.cookies, x.path, x.f.fields); // correct answer for q3
  });
  let submitForm;
  await check("concurrent submit x6: one completion, score = independently computed 2/3", async () => {
    const path = `${quizPath}/review`;
    const { forms } = await ssrForms(sA.cookies, path);
    submitForm = findForm(forms, /Submit|Finish|დასრულ/i); assert(submitForm, "submit form missing: " + forms.map((x) => x.text).join(" | "));
    const rs = await Promise.all(Array.from({ length: 6 }, () => postForm(sA.cookies, path, submitForm.fields)));
    const bad = status5xx(rs); assert(!bad.length, `${bad.length} x 5xx`);
    const at = await prisma.quizAttempt.findFirst({ where: { studentId: A.id, homeworkId: fx.quiz.id } });
    assert(at.status === "COMPLETED", `status ${at.status}`);
    assert(at.score === 2 && at.totalQuestions === 3, `score ${at.score}/${at.totalQuestions}`);
  });
  await check("re-submitting / re-starting a completed quiz never changes the score", async () => {
    const r1 = await postForm(sA.cookies, `${quizPath}/review`, submitForm.fields);
    const { forms } = await ssrForms(sA.cookies, quizPath);
    const startF = findForm(forms, /Enter Arena/);
    if (startF) await postForm(sA.cookies, quizPath, startF.fields);
    const at = await prisma.quizAttempt.findMany({ where: { studentId: A.id, homeworkId: fx.quiz.id } });
    assert(at.length === 1 && at[0].score === 2, `attempts ${at.length}, score ${at[0]?.score}`);
    assert(r1.status < 500, "5xx on resubmit");
  });
  await check("leaderboard total for the student equals the sum of stored attempt scores", async () => {
    const pg = sA.page; await pg.goto(`${BASE}/dashboard/leaderboard`);
    const sum = (await prisma.quizAttempt.aggregate({ where: { studentId: A.id, status: { in: ["COMPLETED", "FAILED"] } }, _sum: { score: true } }))._sum.score;
    const row = pg.locator("li.is-you"); const txt = await row.innerText();
    assert(txt.replace(/\s+/g, " ").includes(String(sum)), `row "${txt}" lacks ${sum}`);
  });
  await check("zero answered questions -> submit gives 0, not an error", async () => {
    const { forms } = await ssrForms(sB.cookies, quizPath); await postForm(sB.cookies, quizPath, findForm(forms, /Enter Arena/).fields);
    const sf = findForm((await ssrForms(sB.cookies, `${quizPath}/review`)).forms, /Submit|Finish/i);
    assert(sf, "no submit form for B"); const r = await postForm(sB.cookies, `${quizPath}/review`, sf.fields); assert(r.status < 500, `status ${r.status}`);
    const at = await prisma.quizAttempt.findFirst({ where: { studentId: B.id, homeworkId: fx.quiz.id } });
    assert(at.status === "COMPLETED" && at.score === 0, `${at.status} ${at.score}`);
  });
  await check("student cannot submit/answer using another student's attempt (bound quiz id tampering is scoped to own session)", async () => {
    // C has no attempt; replaying A's submit form as C must not complete anything for C or touch A.
    const r = await postForm(sC.cookies, `${quizPath}/review`, submitForm.fields);
    assert(r.status < 500, `status ${r.status}`);
    const cAt = await prisma.quizAttempt.count({ where: { studentId: C.id } });
    assert(cAt === 0, "attempt created for C by replay");
  });
  if (fx.outsider) await check("student outside the targeted group cannot start the quiz via replay", async () => {
    const sO = await login(fx.outsider.username, QA_PW);
    const { forms } = await ssrForms(sA.cookies, quizPath).catch(() => ({ forms: [] }));
    const start = (await ssrForms(sC.cookies, quizPath)).forms.find((f) => /Enter Arena/.test(f.text));
    const r = await postForm(sO.cookies, quizPath, start.fields);
    assert(r.status < 500, `status ${r.status}`);
    const n = await prisma.quizAttempt.count({ where: { studentId: fx.outsider.id } });
    assert(n === 0, "outsider got an attempt");
    void forms;
  });
  await check("staff session cannot start a student quiz", async () => {
    const st = await login("aud-admin", process.env.AUDIT_PW);
    const start = (await ssrForms(sC.cookies, quizPath)).forms.find((f) => /Enter Arena/.test(f.text));
    const r = await postForm(st.cookies, quizPath, start.fields);
    assert(r.status < 500, `status ${r.status}`);
    assert(!(await prisma.quizAttempt.count({ where: { homeworkId: fx.quiz.id, student: { role: { not: "STUDENT" } } } })), "staff attempt");
  });
} finally {
  await dropFixture(fx);
}
await finish();
