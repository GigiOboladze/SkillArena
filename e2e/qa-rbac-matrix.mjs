// QA: role x route access matrix (direct URL navigation) + object-level isolation.
// Expectations derive from src/lib/authz.ts capabilities and each page's guard.
import { prisma, login, check, assert, finish, BASE } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";
const PW = process.env.AUDIT_PW;
const TAG = "rb" + Date.now().toString(36);
const CAP = {
  SUPER_ADMIN: ["staff", "programs", "students", "full", "view", "quizzes", "hoot", "lb", "inco", "arenapets"],
  ADMIN: ["students", "full", "view", "quizzes", "hoot", "lb"],
  LECTURER: ["view", "quizzes", "hoot"],
  JUNIOR_CAPTAIN: ["view", "lb"],
  MIDDLE_CAPTAIN: ["view", "lb", "quizzes", "hoot"],
  SENIOR_CAPTAIN: ["view", "lb", "quizzes", "hoot", "supervise"],
  SUCCESS_MANAGER: ["view", "lb", "inco"],
};
const fe = "program_frontend_dev";
const feStudent = await prisma.user.findFirst({ where: { role: "STUDENT", programId: fe, username: { startsWith: "aud-st-" } } });
const feAttempt = await prisma.quizAttempt.findFirst({ where: { studentId: feStudent.id } }) || await prisma.quizAttempt.findFirst({ where: { student: { programId: fe } } });
const feQuiz = await prisma.homework.findFirst({ where: { mode: "QUIZ", subject: { programId: fe } } });
const game = await prisma.hootGame.findFirst({ where: { host: { role: "SUPER_ADMIN" } }, orderBy: { createdAt: "desc" } });
const inco = await prisma.incoSubmission.findFirst({ where: { programId: fe } });
const cohort = await prisma.cohort.findFirst({ where: { programId: fe } });
const bug = await prisma.bugReport.findFirst();
const staffMember = await prisma.user.findFirst({ where: { username: "aud-junior" } });
// route -> required capability ("any" = any staff)
const ROUTES = [
  ["/admin", "any"], ["/admin/profile", "any"],
  ["/admin/students", "full"], ["/admin/students/new", "full"], [`/admin/students/${feStudent.id}`, "full"], [`/admin/students/${feStudent.id}/edit`, "full"],
  ...(feAttempt ? [[`/admin/students/${feAttempt.studentId}/attempts/${feAttempt.id}`, "full"]] : []),
  ["/admin/bug-reports", "full"], ["/admin/bug-reports/new", "full"], ...(bug ? [[`/admin/bug-reports/${bug.id}`, "full"]] : []),
  ["/admin/cohorts", "programs"], ...(cohort ? [[`/admin/cohorts/${cohort.id}`, "programs"]] : []),
  ["/admin/programs", "programs"], [`/admin/programs/${fe}`, "programs"],
  ["/admin/team", "staff"], ["/admin/team/new", "staff"], [`/admin/team/${staffMember.id}`, "staff"],
  ["/admin/hootarena", "hoot"], ["/admin/hootarena/new", "hoot"],
  ["/admin/inco", "inco"], ...(inco ? [[`/admin/inco/${inco.id}`, "inco"]] : []),
  ["/admin/leaderboard", "lb"],
  ["/admin/arenapets", "arenapets"],
  ["/admin/my-students", "view"],
  ["/admin/quizzes", "quizzes"], ["/admin/quizzes/new", "quizzes"],
  ["/admin/supervision", "supervise"],
];
const ROLE_USERS = { SUPER_ADMIN: [process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD], ADMIN: ["aud-admin", PW], LECTURER: ["aud-lecturer", PW], JUNIOR_CAPTAIN: ["aud-junior", PW], MIDDLE_CAPTAIN: ["aud-middle", PW], SENIOR_CAPTAIN: ["aud-senior", PW], SUCCESS_MANAGER: ["aud-success", PW] };
async function probe(page, path) {
  const res = await page.goto(BASE + path, { waitUntil: "load" });
  // Pages stream behind a loading skeleton; a guard's redirect()/notFound()
  // can land inside that stream (HTTP 200 + client-side redirect / inline 404).
  await page.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
  const u = new URL(page.url());
  const status = res?.status() ?? 0;
  const h1 = (await page.locator("h1").allInnerTexts().catch(() => [])).join(" | ");
  const notFound = status === 404 || /^Not found$/m.test(h1) || h1.includes("Not found");
  const err = status >= 500 || h1.includes("Something went wrong");
  return { status, final: u.pathname, allowed: !err && status < 400 && u.pathname === path.split("?")[0] && !notFound, err, h1 };
}
const matrix = {};
// Anonymous + student first.
await check("anonymous: every /admin route redirects to login (no 5xx)", async () => {
  const b = (await import("./qa-lib.mjs")).getBrowser; const ctx = await (await b()).newContext(); const pg = await ctx.newPage();
  const bad = [];
  for (const [r] of ROUTES) { const p = await probe(pg, r); if (p.allowed || p.err || !p.final.startsWith("/login")) bad.push(`${r}->${p.status} ${p.final}`); }
  for (const r of ["/dashboard", "/dashboard/leaderboard", "/dashboard/profile", `/quiz/${feQuiz.id}`]) { const p = await probe(pg, r); if (p.allowed || p.err) bad.push(`${r}->${p.status} ${p.final}`); }
  await ctx.close(); assert(!bad.length, bad.join(", "));
});
await check("student: every /admin route is denied (no 5xx)", async () => {
  const s = await login(feStudent.username, PW); const bad = [];
  for (const [r] of ROUTES) { const p = await probe(s.page, r); if (p.allowed || p.err) bad.push(`${r}->${p.status} ${p.final}`); }
  await s.ctx.close(); assert(!bad.length, bad.join(", "));
});
for (const [role, [u, pw]] of Object.entries(ROLE_USERS)) {
  await check(`${role}: route access matches capability matrix (${ROUTES.length} routes, no 5xx)`, async () => {
    const s = await login(u, pw); const bad = []; matrix[role] = {};
    for (const [r, need] of ROUTES) {
      const p = await probe(s.page, r);
      // Full admins are sent from "My students" to the full directory by design.
      if (r === "/admin/my-students" && CAP[role].includes("full") && p.final === "/admin/students" && !p.err) p.allowed = true;
      const expect = need === "any" || CAP[role].includes(need);
      matrix[role][r] = p.allowed ? "Y" : "-";
      if (p.err) bad.push(`${r} 5xx`); else if (p.allowed !== expect) bad.push(`${r} expected ${expect ? "allow" : "deny"} got ${p.status} ${p.final} [${p.h1.slice(0,40)}]`);
    }
    // staff must not land in the student area
    const d = await probe(s.page, "/dashboard"); if (d.allowed) bad.push("/dashboard allowed for staff");
    await s.ctx.close(); assert(!bad.length, bad.join("; "));
  });
}
// ---------- Object-level / cross-program isolation with disposable Networks staff ----------
const hash = await hashPassword("qa-pass-123456");
const mk = (role, programId) => prisma.user.create({ data: { username: `qa-${TAG}-${role.toLowerCase()}`, firstName: "QA", lastName: role, role, programId, passwordHash: hash } });
const netSM = await mk("SUCCESS_MANAGER", "program_networks");
const netLect = await mk("LECTURER", "program_networks");
const netAdmin = await mk("ADMIN", "program_networks");
try {
  await check("Networks Success Manager cannot open a Front-end INCO message or see it listed", async () => {
    if (!inco) return;
    const s = await login(netSM.username, "qa-pass-123456");
    const p = await probe(s.page, `/admin/inco/${inco.id}`); assert(!p.allowed && !p.err, `got ${p.status} ${p.final}`);
    await s.page.goto(BASE + "/admin/inco"); const t = await s.page.locator("main").innerText();
    assert(!t.includes(inco.message.slice(0, 30)), "FE INCO message listed");
    await s.ctx.close();
  });
  await check("Networks staff cannot open Front-end student profiles via my-students/[id]", async () => {
    const s = await login(netSM.username, "qa-pass-123456");
    const p = await probe(s.page, `/admin/my-students/${feStudent.id}`); assert(!p.allowed && !p.err, `got ${p.status} ${p.final}`);
    await s.page.goto(BASE + "/admin/leaderboard"); const t = await s.page.locator("main").innerText();
    assert(!t.includes(`${feStudent.firstName} ${feStudent.lastName}`), "FE student on Networks SM leaderboard");
    await s.ctx.close();
  });
  await check("Networks lecturer cannot open a Front-end quiz or its results", async () => {
    const s = await login(netLect.username, "qa-pass-123456");
    for (const r of [`/admin/quizzes/${feQuiz.id}`, `/admin/quizzes/${feQuiz.id}/results`]) { const p = await probe(s.page, r); assert(!p.allowed && !p.err, `${r} got ${p.status} ${p.final}`); }
    await s.ctx.close();
  });
  await check("Networks admin cannot open a Front-end student, attempt, or edit page", async () => {
    const s = await login(netAdmin.username, "qa-pass-123456");
    const rs = [`/admin/students/${feStudent.id}`, `/admin/students/${feStudent.id}/edit`]; if (feAttempt) rs.push(`/admin/students/${feAttempt.studentId}/attempts/${feAttempt.id}`);
    for (const r of rs) { const p = await probe(s.page, r); assert(!p.allowed && !p.err, `${r} got ${p.status} ${p.final}`); }
    await s.page.goto(BASE + "/admin/students"); const t = await s.page.locator("main").innerText();
    assert(!t.includes(`@${feStudent.username}`), "FE student listed for Networks admin");
    await s.ctx.close();
  });
  await check("non-owner hoot.host staff cannot open/host another host's HootArena game", async () => {
    if (!game) return;
    const s = await login(netLect.username, "qa-pass-123456");
    for (const r of [`/admin/hootarena/${game.id}`, `/admin/hootarena/${game.id}/host`]) { const p = await probe(s.page, r); assert(!p.allowed && !p.err, `${r} got ${p.status} ${p.final}`); }
    await s.ctx.close();
  });
  await check("junior captain cannot open an unassigned student's profile", async () => {
    const assigned = await prisma.captainAssignment?.findMany?.({ where: { captainId: staffMember.id } }).catch(() => null);
    const s = await login("aud-junior", PW);
    await s.page.goto(BASE + "/admin/my-students"); const html = await s.page.content();
    const visibleIds = new Set([...html.matchAll(/\/admin\/my-students\/([a-z0-9]{20,})/g)].map((m) => m[1]));
    const other = await prisma.user.findFirst({ where: { role: "STUDENT", programId: fe, id: { notIn: [...visibleIds] } } });
    const p = await probe(s.page, `/admin/my-students/${other.id}`);
    assert(!p.allowed && !p.err, `unassigned student ${other.username} -> ${p.status} ${p.final} (visible ${visibleIds.size}, assignments ${assigned?.length})`);
    await s.ctx.close();
  });
  await check("malformed / unknown ids return a not-found page, never a 5xx", async () => {
    const s = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD); const bad = [];
    for (const r of ["/admin/students/nope", "/admin/students/x/attempts/y", "/admin/quizzes/nope", "/admin/quizzes/nope/results", "/admin/hootarena/nope", "/admin/inco/nope", "/admin/team/nope", "/admin/programs/nope", "/admin/cohorts/nope", "/admin/bug-reports/nope", "/admin/my-students/nope", "/admin/quizzes/nope/questions/x/edit", "/admin/hootarena/nope/questions/x/edit", "/attachments/nope", "/admin/student-files/nope"]) {
      const res = await s.page.goto(BASE + r); if ((res?.status() ?? 0) >= 500) bad.push(`${r} ${res.status()}`);
    }
    const st = await login(feStudent.username, PW);
    for (const r of ["/quiz/nope", "/quiz/nope/result", "/quiz/nope/q/0", "/quiz/nope/answers", "/quiz/nope/review", `/quiz/${feQuiz.id}/q/999`, `/quiz/${feQuiz.id}/q/-1`, `/quiz/${feQuiz.id}/q/abc`, "/hootarena/join/000000", "/hootarena/join/abc", "/hootarena/play/nope", "/join/NOPE", "/play/nope", "/homeworks/nope", "/inco/status"]) {
      const res = await st.page.goto(BASE + r); if ((res?.status() ?? 0) >= 500) bad.push(`${r} ${res.status()}`);
    }
    await s.ctx.close(); await st.ctx.close(); assert(!bad.length, bad.join(", "));
  });
} finally {
  await prisma.user.deleteMany({ where: { id: { in: [netSM.id, netLect.id, netAdmin.id] } } });
  const fs = await import("node:fs"); fs.writeFileSync((await import("node:path")).join((await import("node:os")).tmpdir(), "qa-rbac-matrix.json"), JSON.stringify(matrix, null, 1));
}
await finish();
