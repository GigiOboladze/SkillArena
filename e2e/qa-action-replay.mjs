// QA: server actions enforce authorization independently of the UI.
// Every POST form the Super Admin sees on pages for disposable Networks-program
// targets is replayed (with filled-in text fields) as each lower-privileged FE
// role and as a student. The database snapshot of every target must not change.
// A positive control proves replays do mutate when the caller IS authorized.
import { prisma, login, ssrForms, postForm, check, assert, finish } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";
const TAG = "ar" + Date.now().toString(36);
const NET = "program_networks";
const KIND = (await prisma.studentNote.findFirst({ select: { kind: true } }))?.kind ?? "GENERAL";
const hash = await hashPassword("qa-pass-123456");
const sa = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
const saUser = await prisma.user.findUnique({ where: { username: process.env.ADMIN_USERNAME } });
const netSubject = await prisma.subject.findFirst({ where: { programId: NET }, include: { groups: true } });
// ---- disposable targets (Networks program) ----
const student = await prisma.user.create({ data: { username: `qa-${TAG}-st`, firstName: "Target", lastName: "Student", role: "STUDENT", programId: NET, passwordHash: hash, subjectGroups: netSubject ? { create: { subjectId: netSubject.id, groupId: netSubject.groups[0]?.id } } : undefined } });
await prisma.studentNote.create({ data: { studentId: student.id, authorId: saUser.id, authorName: "SA", authorRole: "SUPER_ADMIN", kind: KIND, body: "seed note" } });
await prisma.scheduleEntry.create({ data: { studentId: student.id, title: "Seed", days: [1], startTime: "10:00", endTime: "11:00" } });
const quiz = await prisma.homework.create({ data: { title: `QA target quiz ${TAG}`, mode: "QUIZ", status: "DRAFT", joinCode: `AR${Date.now().toString(36)}`.toUpperCase(), subjectId: netSubject?.id, ownerUserId: saUser.id, questions: { create: { order: 0, type: "MULTIPLE_CHOICE", text: "Target Q", options: { create: [0, 1, 2, 3].map((o) => ({ text: `o${o}`, order: o, isCorrect: o === 0 })) } } } } });
const game = await prisma.hootGame.create({ data: { title: `QA target game ${TAG}`, pin: String(300000 + Math.floor(Math.random() * 99999)), hostId: saUser.id, questions: { create: { order: 0, type: "SINGLE_CHOICE", text: "Target HQ", options: { create: [0, 1, 2, 3].map((o) => ({ text: `h${o}`, order: o, isCorrect: o === 0 })) } } } } });
const staff = await prisma.user.create({ data: { username: `qa-${TAG}-jc`, firstName: "Target", lastName: "Captain", role: "JUNIOR_CAPTAIN", programId: NET, passwordHash: hash } });
const cohort = await prisma.cohort.create({ data: { name: `QA cohort ${TAG}`, programId: NET } });
const inco = await prisma.incoSubmission.create({ data: { category: (await prisma.incoSubmission.findFirst())?.category ?? "OTHER", message: `QA target INCO ${TAG}`, codeHash: `qa-${TAG}`, programId: NET } });
const bug = await prisma.bugReport.findFirst({ orderBy: { createdAt: "desc" } });
const snapshot = async () => JSON.stringify({
  student: await prisma.user.findUnique({ where: { id: student.id }, select: { username: true, firstName: true, lastName: true, passwordHash: true, sessionVersion: true, programId: true, motivation: true, hobby: true } }),
  notes: await prisma.studentNote.count({ where: { studentId: student.id } }),
  sched: await prisma.scheduleEntry.findMany({ where: { studentId: student.id }, select: { id: true, title: true, days: true } }),
  quiz: await prisma.homework.findUnique({ where: { id: quiz.id }, select: { title: true, status: true, subjectId: true, _count: { select: { questions: true, targetGroups: true } } } }),
  qopts: await prisma.option.findMany({ where: { question: { homeworkId: quiz.id } }, select: { text: true, isCorrect: true }, orderBy: { order: "asc" } }),
  game: await prisma.hootGame.findUnique({ where: { id: game.id }, select: { title: true, _count: { select: { questions: true } } } }),
  staff: await prisma.user.findUnique({ where: { id: staff.id }, select: { role: true, isActive: true, passwordHash: true, sessionVersion: true, programId: true, firstName: true } }),
  cohort: await prisma.cohort.findUnique({ where: { id: cohort.id }, select: { name: true, _count: { select: { members: true } } } }),
  inco: await prisma.incoSubmission.findUnique({ where: { id: inco.id }, select: { status: true, response: true } }),
  bug: bug ? await prisma.bugReport.findUnique({ where: { id: bug.id }, select: { status: true } }) : null,
  netSubjects: await prisma.subject.count({ where: { programId: NET } }),
  programs: await prisma.program.count(),
  staffCount: await prisma.user.count({ where: { role: { not: "STUDENT" } } }),
  netStudents: await prisma.user.count({ where: { role: "STUDENT", programId: NET } }),
  quizzes: await prisma.homework.count({ where: { mode: "QUIZ" } }),
  // createHootGame by a hoot.host role legitimately creates a game owned by THAT caller; only games
  // attributed to anyone else (e.g. the Super Admin) would indicate a forged write.
  games: await prisma.hootGame.count({ where: { hostId: saUser.id } }),
  quizzesOwnedBySA: await prisma.homework.count({ where: { ownerUserId: saUser.id } }),
  cohorts: await prisma.cohort.count(),
});
const PAGES = [
  `/admin/students/${student.id}`, `/admin/students/${student.id}?tab=schedule`, `/admin/students/${student.id}/edit`, "/admin/students/new",
  `/admin/quizzes/${quiz.id}`, "/admin/quizzes/new",
  `/admin/hootarena/${game.id}`, "/admin/hootarena/new",
  `/admin/team/${staff.id}`, "/admin/team/new",
  `/admin/cohorts/${cohort.id}`, "/admin/cohorts",
  `/admin/programs/${NET}`, "/admin/programs",
  `/admin/inco/${inco.id}`,
  ...(bug ? [`/admin/bug-reports/${bug.id}`] : []),
  `/admin/my-students/${student.id}`,
];
const FILL = /^(title|name|body|note|firstName|lastName|username|password|confirmPassword|response|message|subject|room|text|description|hobby|option\d*|options?\[\d*\]|reason)$/;
const forms = [];
for (const path of PAGES) {
  const { forms: fs } = await ssrForms(sa.cookies, path);
  for (const f of fs) {
    if (f.method !== "post" || !f.fields.some(([k]) => k.startsWith("$ACTION"))) continue;
    if (/log ?out/i.test(f.text)) continue;
    const fields = f.fields.map(([k, v]) => [k, FILL.test(k) && !v ? (k.toLowerCase().includes("password") ? "qa-pwned-123456" : `qa-pwned ${TAG}`) : v]);
    forms.push({ path: path.split("?")[0], label: `${path.split("?")[0].replace(/[a-z0-9]{20,}/g, ":id")} [${f.text.slice(0, 40)}]`, fields });
  }
}
console.log(`collected ${forms.length} action forms from ${PAGES.length} pages`);
const ATTACKERS = [["student", "aud-st-1", process.env.AUDIT_PW], ["FE admin", "aud-admin", process.env.AUDIT_PW], ["lecturer", "aud-lecturer", process.env.AUDIT_PW], ["junior captain", "aud-junior", process.env.AUDIT_PW], ["middle captain", "aud-middle", process.env.AUDIT_PW], ["senior captain", "aud-senior", process.env.AUDIT_PW], ["success manager", "aud-success", process.env.AUDIT_PW], ["anonymous", null, null]];
try {
  await check(`collected a meaningful set of action forms (>= 25)`, async () => assert(forms.length >= 25, `only ${forms.length}`));
  for (const [label, u, pw] of ATTACKERS) {
    const before = await snapshot();
    await check(`${label}: replaying all ${forms.length} Super-Admin action forms changes nothing and never 5xx`, async () => {
      const cookies = u ? (await login(u, pw)).cookies : [];
      const errs = [];
      for (const f of forms) { const r = await postForm(cookies, f.path, f.fields); if (r.status >= 500) errs.push(`${f.label} -> ${r.status}`); }
      const after = await snapshot();
      if (after !== before) {
        const a = JSON.parse(after), b = JSON.parse(before);
        errs.push("DB CHANGED: " + Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: ${JSON.stringify(b[k])} -> ${JSON.stringify(a[k])}`).join("; "));
      }
      assert(!errs.length, errs.join(" | "));
    });
  }
  await check("positive control: the same replay mechanism DOES mutate when the caller is authorized (Super Admin renames the cohort)", async () => {
    const f = forms.find((x) => x.path.startsWith("/admin/cohorts/") && x.fields.some(([k]) => k === "name"));
    assert(f, "no cohort rename form");
    const r = await postForm(sa.cookies, f.path, f.fields.map(([k, v]) => [k, k === "name" ? `QA renamed ${TAG}` : v]));
    const c = await prisma.cohort.findUnique({ where: { id: cohort.id } });
    assert(c.name === `QA renamed ${TAG}`, `rename did not apply (status ${r.status}) - replay harness is not exercising actions`);
  });
} finally {
  await prisma.homework.deleteMany({ where: { id: quiz.id } });
  await prisma.hootGame.deleteMany({ where: { id: game.id } });
  await prisma.incoSubmission.deleteMany({ where: { id: inco.id } });
  await prisma.cohort.deleteMany({ where: { id: cohort.id } });
  await prisma.user.deleteMany({ where: { id: { in: [student.id, staff.id] } } });
  await prisma.user.deleteMany({ where: { username: { contains: "qa-pwned" } } });
  await prisma.homework.deleteMany({ where: { title: { contains: "qa-pwned" } } });
  await prisma.hootGame.deleteMany({ where: { title: { contains: "qa-pwned" } } });
  await prisma.cohort.deleteMany({ where: { name: { contains: "qa-pwned" } } });
}
await finish();
