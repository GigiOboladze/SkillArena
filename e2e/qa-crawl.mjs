// QA: every role's pages x viewports x themes x browsers. Records console errors,
// page errors, failed requests, horizontal overflow, broken images, error/404 pages.
import fs from "node:fs";
import { chromium, firefox, webkit } from "playwright";
import { prisma, BASE } from "./qa-lib.mjs";
const PW = process.env.AUDIT_PW;
const fe = "program_frontend_dev";
const st = await prisma.user.findFirst({ where: { username: "aud-st-1" } });
const anyStudent = await prisma.user.findFirst({ where: { role: "STUDENT", programId: fe, username: { startsWith: "aud-st-" } }, orderBy: { username: "asc" } });
const att = await prisma.quizAttempt.findFirst({ where: { studentId: st.id, status: "COMPLETED" } });
const quiz = await prisma.homework.findFirst({ where: { mode: "QUIZ", subject: { programId: fe } }, orderBy: { createdAt: "asc" } });
const game = await prisma.hootGame.findFirst({ where: { host: { role: "SUPER_ADMIN" }, status: "LOBBY" }, orderBy: { createdAt: "desc" } });
const inco = await prisma.incoSubmission.findFirst({ where: { programId: fe } });
const cohort = await prisma.cohort.findFirst({ where: { programId: fe } });
const bug = await prisma.bugReport.findFirst();
const jr = await prisma.user.findFirst({ where: { username: "aud-junior" } });
const jrStudent = await prisma.captainStudent.findFirst({ where: { captainId: jr.id } }).catch(() => null);
const ROLES = {
  student: { u: "aud-st-1", pw: PW, pages: ["/dashboard", "/dashboard/leaderboard", "/dashboard/profile", "/dashboard/news", "/dashboard/inco", "/dashboard/bug-reports", "/dashboard/bug-reports/new", ...(att ? [`/quiz/${att.homeworkId}/result`, `/quiz/${att.homeworkId}/answers`] : [])] },
  super: { u: process.env.ADMIN_USERNAME, pw: process.env.ADMIN_PASSWORD, pages: ["/admin", "/admin/students", `/admin/students/${anyStudent.id}`, `/admin/students/${anyStudent.id}?tab=schedule`, `/admin/students/${anyStudent.id}/edit`, "/admin/students/new", ...(att ? [`/admin/students/${st.id}/attempts/${att.id}`] : []), "/admin/quizzes", `/admin/quizzes/${quiz.id}`, `/admin/quizzes/${quiz.id}/results`, "/admin/quizzes/new", "/admin/hootarena", "/admin/hootarena/new", ...(game ? [`/admin/hootarena/${game.id}`, `/admin/hootarena/${game.id}/host`] : []), "/admin/leaderboard", "/admin/inco", ...(inco ? [`/admin/inco/${inco.id}`] : []), "/admin/bug-reports", ...(bug ? [`/admin/bug-reports/${bug.id}`] : []), "/admin/team", "/admin/team/new", `/admin/team/${jr.id}`, "/admin/programs", `/admin/programs/${fe}`, "/admin/cohorts", ...(cohort ? [`/admin/cohorts/${cohort.id}`] : []), "/admin/profile"] },
  lecturer: { u: "aud-lecturer", pw: PW, pages: ["/admin", "/admin/my-students", "/admin/quizzes", "/admin/hootarena", "/admin/profile"] },
  junior: { u: "aud-junior", pw: PW, pages: ["/admin", "/admin/my-students", ...(jrStudent ? [`/admin/my-students/${jrStudent.studentId}`] : []), "/admin/leaderboard"] },
  middle: { u: "aud-middle", pw: PW, pages: ["/admin", "/admin/my-students", "/admin/quizzes", "/admin/hootarena", "/admin/leaderboard"] },
  senior: { u: "aud-senior", pw: PW, pages: ["/admin", "/admin/supervision", "/admin/my-students", "/admin/leaderboard", "/admin/quizzes"] },
  success: { u: "aud-success", pw: PW, pages: ["/admin", "/admin/my-students", "/admin/inco", "/admin/leaderboard"] },
  public: { u: null, pages: ["/", "/login", "/hootarena", ...(game ? [`/hootarena/join/${game.pin}`] : []), "/inco/status", "/join"] },
};
const VIEWPORTS = { "320x568": [320, 568], "375x667": [375, 667], "390x844": [390, 844], "430x932": [430, 932], "768x1024": [768, 1024], "1024x768": [1024, 768], "1366x768": [1366, 768], "1920x1080": [1920, 1080] };
const COMBOS = [
  ...Object.keys(VIEWPORTS).map((v) => ["chromium", v, "dark"]),
  ["chromium", "390x844", "light"], ["chromium", "1366x768", "light"], ["chromium", "768x1024", "light"],
];
const engines = { chromium, firefox, webkit };
const out = []; const issues = [];
const ONLY = process.env.ONLY_ROLES?.split(",");
for (const [engineName, vp, theme] of COMBOS) {
  const browser = await engines[engineName].launch();
  for (const [role, cfg] of Object.entries(ROLES)) {
    if (ONLY && !ONLY.includes(role)) continue;
    const [w, h] = VIEWPORTS[vp];
    const mobile = w < 768;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...(engineName !== "firefox" ? { isMobile: mobile, hasTouch: mobile } : {}) });
    await ctx.addInitScript((t) => { try { localStorage.setItem("skillarena-theme", t); } catch {} }, theme);
    const page = await ctx.newPage();
    const ev = { console: [], pageerror: [], failed: [] };
    page.on("console", (m) => { if (m.type() === "error") ev.console.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => ev.pageerror.push(String(e).slice(0, 200)));
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) ev.failed.push(`${r.status()} ${r.url().replace(BASE, "").slice(0, 100)}`); });
    page.on("requestfailed", (r) => { const f = r.failure()?.errorText || ""; if (!/ERR_ABORTED|cancelled|NS_BINDING_ABORTED|Load request cancelled/i.test(f)) ev.failed.push(`FAILED ${r.url().replace(BASE, "").slice(0, 100)} ${f}`); });
    if (cfg.u) {
      await page.goto(BASE + "/login"); await page.fill('input[name="username"]', cfg.u); await page.fill('input[name="password"]', cfg.pw);
      await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), page.click('button[type="submit"]')]);
    }
    for (const path of cfg.pages) {
      ev.console.length = 0; ev.pageerror.length = 0; ev.failed.length = 0;
      let status = 0;
      try { const res = await page.goto(BASE + path, { waitUntil: "load", timeout: 30000 }); status = res?.status() ?? 0; } catch (e) { ev.pageerror.push("NAV " + e.message.slice(0, 120)); }
      await page.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await page.waitForTimeout(400);
      const m = await page.evaluate(() => {
        const de = document.documentElement; const vw = window.innerWidth;
        const over = [];
        if (de.scrollWidth > vw + 1) {
          for (const el of document.querySelectorAll("body *")) {
            const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
            if (r.right > vw + 1 || r.left < -1) { const cs = getComputedStyle(el); if (cs.position === "fixed" && cs.visibility === "hidden") continue; let p = el.parentElement, clipped = false; while (p && p !== document.body) { const pc = getComputedStyle(p); if (/(hidden|clip|auto|scroll)/.test(pc.overflowX)) { clipped = true; break; } p = p.parentElement; } if (!clipped) over.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 2).join(".")} r=${Math.round(r.right)}`); }
            if (over.length > 4) break;
          }
        }
        const brokenImgs = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.src).map((i) => i.src.slice(-60));
        const h1 = [...document.querySelectorAll("h1")].map((x) => x.innerText).join(" | ");
        return { scrollW: de.scrollWidth, vw, over, brokenImgs, h1, theme: de.getAttribute("data-theme") };
      });
      const rec = { engineName, vp, theme, role, path, status, ...m, console: [...ev.console], pageerror: [...ev.pageerror], failed: [...ev.failed] };
      out.push(rec);
      const probs = [];
      if (status >= 500 || /Something went wrong/.test(m.h1)) probs.push(`ERROR PAGE (${status})`);
      if (/^Not found/.test(m.h1)) probs.push("NOT FOUND");
      if (m.scrollW > m.vw + 1) probs.push(`h-overflow ${m.scrollW}>${m.vw}: ${m.over.join(", ")}`);
      if (m.brokenImgs.length) probs.push(`broken img ${m.brokenImgs.join(",")}`);
      if (rec.console.length) probs.push(`console: ${rec.console.slice(0, 2).join(" || ")}`);
      if (rec.pageerror.length) probs.push(`pageerror: ${rec.pageerror.slice(0, 2).join(" || ")}`);
      if (rec.failed.length) probs.push(`requests: ${rec.failed.slice(0, 3).join(" || ")}`);
      if (m.theme !== theme) probs.push(`theme ${m.theme} != ${theme}`);
      if (probs.length) { issues.push({ engineName, vp, theme, role, path, probs }); console.log(`ISSUE ${engineName} ${vp} ${theme} ${role} ${path}: ${probs.join(" ; ")}`); }
    }
    await ctx.close();
  }
  await browser.close();
  console.log(`done ${engineName} ${vp} ${theme}: ${out.length} loads, ${issues.length} issues so far`);
}
fs.writeFileSync((await import("node:path")).join((await import("node:os")).tmpdir(), "qa-crawl.json"), JSON.stringify({ out, issues }, null, 1));
console.log(`TOTAL ${out.length} page loads, ${issues.length} with issues`);
await prisma.$disconnect(); process.exit(0);
