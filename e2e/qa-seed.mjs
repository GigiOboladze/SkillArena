// Demo/QA data for the e2e/qa-*.mjs suites: ~40 "aud-*" students across two
// programs, one account per staff role (aud-admin, aud-lecturer, aud-junior,
// aud-middle, aud-senior, aud-success), schedules, notes, INCO and bug reports.
// All accounts share the password in AUDIT_PW.
//
// LOCAL DATABASE ONLY. Refuses to run unless DATABASE_URL points at this
// machine AND QA_SEED_CONFIRM=1 is set. Never run it against production.
import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client.ts";
{
  const url = process.env.DATABASE_URL || "";
  let local = false;
  try {
    const u = new URL(url.replace(/^postgres(ql)?:/, "http:"));
    const host = u.searchParams.get("host") || u.hostname; // ?host=/path = unix socket on this machine
    local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.startsWith("/");
  } catch {}
  if (!local || process.env.QA_SEED_CONFIRM !== "1" || !process.env.AUDIT_PW) {
    console.error("Refusing to seed: needs a localhost DATABASE_URL, QA_SEED_CONFIRM=1 and AUDIT_PW.");
    process.exit(1);
  }
}
import { hashPassword } from "../src/lib/password.ts";
const prisma = new PrismaClient();
const PW = process.env.AUDIT_PW;
const hash = await hashPassword(PW);
const programs = await prisma.program.findMany({ orderBy: { order: "asc" }, include: { subjects: { orderBy: { order: "asc" }, include: { groups: { orderBy: { order: "asc" } } } } } });
const [A, B] = programs;
const superAdmin = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" } });
if (await prisma.user.findUnique({ where: { username: "aud-student" } })) { console.log("already seeded"); process.exit(0); }
const first = ["Nino","Giorgi","Ana","Luka","Mariam","Saba","Elene","Dato","Tamar","Levan","Keti","Nika","Salome","Irakli","Sopo","Beka","Lika","Gvantsa","Tornike","Natia","Zura","Anano","Lasha","Mako","Rati","Teona","Vako","Mari","Sandro","Eka","Gio","Nutsa","Shota","Barbare","Temo","Khatia","Dima","Lizi","Aleko","Maia"];
const last = ["Beridze","Kapanadze","Maisuradze","Gelashvili","Lomidze","Tsiklauri","Abashidze","Dolidze","Kvaratskhelia","Japaridze-Mchedlishvili"];
const subj = A.subjects.filter((s) => s.groups.length);
const students = [];
for (let i = 0; i < first.length; i++) {
  const prog = i < 34 ? A : B;
  const subjects = prog === A ? subj.slice(0, 3) : B.subjects.slice(0, 2);
  const u = await prisma.user.create({ data: {
    firstName: first[i], lastName: last[i % last.length], username: i === 0 ? "aud-student" : `aud-st-${i}`, passwordHash: hash, role: "STUDENT", programId: prog.id,
    hobby: ["Football", "Chess", "Gaming", "Music", null][i % 5], communicationSkill: i % 3 ? 3.5 + (i % 3) * 0.5 : null, motivation: [85, 60, 30, 92, null][i % 5],
    subjectGroups: { create: subjects.map((s, k) => ({ subjectId: s.id, groupId: s.groups[(i + k) % s.groups.length].id })) },
  } });
  students.push(u);
}
const me = students[0];
// schedule for main student
const days = [[1,2,3,4],[2,4],[5],[1,3]];
const titles = ["HTML/CSS", "JavaScript Fundamentals", "English B2", "Git & GitHub"];
for (let i = 0; i < 4; i++) await prisma.scheduleEntry.create({ data: { studentId: me.id, title: titles[i], days: days[i], startTime: ["10:00","14:00","18:00","12:30"][i], endTime: ["12:00","16:00","19:30","14:00"][i], room: ["N303 Auditory","Lab 2","Room 104",null][i], tone: ["violet","blue","amber","green"][i], icon: ["code","code","book","book"][i], sortOrder: i } });
// quizzes
const qTexts = ["Which HTML element creates a hyperlink?", "What does CSS stand for?", "Which method adds an item to the end of an array?", "Which command stages all changes in Git?", "What is the correct way to declare a constant in JavaScript, given that the value must never be reassigned during the lifetime of the program?"];
const quizzes = [];
for (let qi = 0; qi < 7; qi++) {
  const s = subj[qi % subj.length];
  const hw = await prisma.homework.create({ data: {
    title: ["HTML Basics Check", "CSS Selectors & Specificity", "Arrays and Loops", "Git Branching Workflow", "Flexbox Layout Challenge", "DOM Events", "Week 6 Recap: Async JavaScript and Promises"][qi],
    description: qi % 2 ? "Answer every question before the timer runs out." : null,
    mode: "QUIZ", status: qi === 6 ? "DRAFT" : "OPEN", joinCode: `AUD${qi}${Date.now().toString(36).slice(-4)}`, ownerUserId: superAdmin.id, subjectId: s.id,
    targetGroups: { create: s.groups.map((g) => ({ groupId: g.id })) },
    questions: { create: qTexts.map((t, k) => ({ order: k, type: "MULTIPLE_CHOICE", text: t, timeLimitSec: 100, options: { create: ["Option one", "The correct option", "Another option", "None of these"].map((o, j) => ({ text: k === 4 && j === 1 ? "const VALUE = 42; — declared once and never reassigned" : o, order: j, isCorrect: j === 1 })) } })) },
  } });
  quizzes.push(hw);
}
// attempts: first 3 quizzes completed by many students (not me for quiz 2 so I have available quizzes)
for (const [qi, hw] of quizzes.slice(0, 4).entries()) {
  for (const [si, st] of students.entries()) {
    if (st.programId !== A.id) continue;
    if (si === 0 && qi >= 2) continue;
    if ((si + qi) % 4 === 0 && si !== 0) continue;
    const score = (si * 7 + qi * 3) % 6;
    await prisma.quizAttempt.create({ data: { studentId: st.id, homeworkId: hw.id, status: si % 13 === 5 ? "FAILED" : "COMPLETED", score: Math.min(score, 5), totalQuestions: 5, startedAt: new Date(Date.now() - (qi + 1) * 86400000), completedAt: new Date(Date.now() - (qi + 1) * 86400000 + 600000), failureReason: si % 13 === 5 ? "Left the quiz tab" : null } });
  }
}
// staff
const mk = (username, role, programId, extra = {}) => prisma.user.create({ data: { firstName: username.split("-")[1].replace(/^./, (c) => c.toUpperCase()), lastName: "Auditor", username, passwordHash: hash, role, programId, ...extra } });
const lect = await mk("aud-lecturer", "LECTURER", A.id);
await prisma.lecturerAssignment.create({ data: { userId: lect.id, subjectId: subj[0].id, groupId: subj[0].groups[0].id } });
const junior = await mk("aud-junior", "JUNIOR_CAPTAIN", A.id);
for (const st of students.slice(1, 9)) await prisma.captainStudent.create({ data: { captainId: junior.id, studentId: st.id } });
const cohort = await prisma.cohort.create({ data: { name: "Autumn 2026 Cohort", programId: A.id, members: { create: students.slice(9, 22).map((s) => ({ studentId: s.id })) } } });
await prisma.cohort.create({ data: { name: "Spring 2026 Cohort", programId: A.id, members: { create: students.slice(22, 30).map((s) => ({ studentId: s.id })) } } });
const middle = await mk("aud-middle", "MIDDLE_CAPTAIN", A.id);
await prisma.cohortCaptain.create({ data: { cohortId: cohort.id, captainId: middle.id } });
const senior = await mk("aud-senior", "SENIOR_CAPTAIN", A.id);
await prisma.captainSupervision.create({ data: { seniorId: senior.id, captainId: junior.id } });
await prisma.captainSupervision.create({ data: { seniorId: senior.id, captainId: middle.id } });
await mk("aud-success", "SUCCESS_MANAGER", A.id);
await mk("aud-admin", "ADMIN", A.id);
// notes
const kinds = ["COMMENT", "PROGRESS", "ISSUE", "ACADEMIC", "FOLLOW_UP", "FEEDBACK", "COMMUNICATION"];
for (const [i, st] of students.slice(1, 12).entries()) for (let n = 0; n < 3; n++) await prisma.studentNote.create({ data: { studentId: st.id, authorId: junior.id, authorName: "Junior Auditor", authorRole: "Junior Captain", kind: kinds[(i + n) % kinds.length], body: ["Missed two lectures this week; checked in and the student plans to catch up with the recordings.", "Great progress on the Flexbox assignment.", "Follow up about the upcoming group project and team roles."][n], followUpAt: n === 2 ? new Date(Date.now() + (i - 3) * 86400000) : null, createdAt: new Date(Date.now() - (i * 3 + n) * 3600000) } });
// inco + bugs
const cats = ["ACADEMIC", "COMPLAINT", "SUGGESTION", "LECTURER", "OTHER"];
for (let i = 0; i < 8; i++) await prisma.incoSubmission.create({ data: { category: cats[i % 5], message: ["The lecture room projector has not worked for two weeks, so we can't see the slides from the back rows.", "Could quizzes stay open a bit longer on weekends?", "I am struggling to keep up with the JavaScript pace and would like extra practice material.", "Thank you for the new schedule page!"][i % 4], status: ["NEW", "IN_PROGRESS", "RESOLVED"][i % 3], response: i % 3 === 2 ? "Thanks - we've fixed this." : null, codeHash: `aud-inco-${i}-${Date.now()}`, programId: i < 6 ? A.id : B.id } });
for (let i = 0; i < 6; i++) await prisma.bugReport.create({ data: { studentId: students[i].id, description: ["The leaderboard doesn't load on my phone when I'm on mobile data.", "After submitting a quiz the result page showed 0 points for a second.", "Dark mode text in the schedule card is hard to read.", "Profile picture upload button does nothing on Safari."][i % 4], status: ["OPEN", "IN_PROGRESS", "RESOLVED"][i % 3], priority: ["LOW", "MEDIUM", "HIGH", "CRITICAL"][i % 4] } });
// hoot games
for (let i = 0; i < 4; i++) {
  const g = await prisma.hootGame.create({ data: { title: ["Chapter 3 Review", "Friday Fun Quiz", "CSS Grid Showdown", "Git Basics Warm-up"][i], pin: String(700000 + i * 1111), hostId: i === 3 ? lect.id : superAdmin.id, status: i === 1 ? "FINISHED" : "LOBBY", finishedAt: i === 1 ? new Date() : null } });
  for (let k = 0; k < 3; k++) await prisma.hootQuestion.create({ data: { gameId: g.id, order: k, type: k === 2 ? "TRUE_FALSE" : "SINGLE_CHOICE", text: ["Which tag creates a link?", "Which unit is relative to the root font size?", "Flexbox is one-dimensional."][k], options: { create: (k === 2 ? ["True", "False"] : ["<a>", "<link>", "<href>", "<url>"]).map((t, j) => ({ text: k === 1 ? ["rem", "em", "px", "vh"][j] : t, order: j, isCorrect: j === 0 })) } } });
}
console.log("seeded", students.length, "students");
await prisma.$disconnect();
