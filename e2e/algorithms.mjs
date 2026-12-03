// End-to-end: Algorithms (coding challenges), through the real UI, real server
// actions, real database and the real sandbox runner - no mocks.
// Needs: a production-mode app at SMOKE_BASE_URL started with ALGO_RUNNER_URL /
// ALGO_RUNNER_TOKEN pointing at a running runner (runner/server.mjs), the demo
// accounts from e2e/qa-seed.mjs (AUDIT_PW) and the Super Admin (ADMIN_USERNAME /
// ADMIN_PASSWORD). LOCAL DATABASE ONLY.
// Optional: RUNNER_STOP_CMD / RUNNER_START_CMD to also test a runner outage.
import { execSync } from "node:child_process";
import { prisma, getBrowser, login, ssrForms, postForm, check, assert, finish, BASE } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";

const TAG = "al" + Date.now().toString(36);
const PW = "qa-pass-123456";
const AUDIT = process.env.AUDIT_PW;
const HIDDEN_OUT = `9137${Date.now() % 100000}`; // distinctive hidden expected output
const HIDDEN_IN = `${HIDDEN_OUT} 4 77`; // distinctive hidden input
const REF_MARK = `REFERENCE_${TAG}`;
const CORRECT = `const fs = require("fs");
const lines = fs.readFileSync(0, "utf8").trim().split("\\n");
const nums = lines[1].trim().split(/\\s+/).map(Number);
console.log(Math.max(...nums));`;
const REFERENCE = `// ${REF_MARK}\n${CORRECT}`;
const WRONG = `const fs = require("fs");
const lines = fs.readFileSync(0, "utf8").trim().split("\\n");
console.log(lines[1].trim().split(/\\s+/)[0]);`; // prints the first number

// ---------- fixture: one subject, two groups, students in/out of scope ----------
const subject = await prisma.subject.findFirst({ where: { programId: "program_frontend_dev", groups: { some: {} } }, include: { groups: { orderBy: { order: "asc" } } }, orderBy: { order: "asc" } });
const [G1, G2] = subject.groups;
const hash = await hashPassword(PW);
const mkStudent = (suffix, programId, subjectGroups) =>
  prisma.user.create({ data: { username: `qa-${TAG}-${suffix}`, firstName: "Algo", lastName: suffix, role: "STUDENT", programId, passwordHash: hash, subjectGroups: subjectGroups ? { create: subjectGroups } : undefined } });
const A = await mkStudent("a", subject.programId, [{ subjectId: subject.id, groupId: G1.id }]);
const B = await mkStudent("b", subject.programId, [{ subjectId: subject.id, groupId: G1.id }]);
const O = await mkStudent("o", subject.programId, [{ subjectId: subject.id, groupId: G2.id }]);
const N = await mkStudent("n", "program_networks", null);
let challengeId = null;

const b = await getBrowser();
const desk = { width: 1366, height: 900 };
const phone = { width: 390, height: 844 };
async function session(user, pw, viewport = desk) {
  const ctx = await b.newContext({ viewport, ...(viewport.width < 760 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("dialog", (d) => d.accept());
  await page.goto(BASE + "/login");
  await page.fill('input[name="username"]', user); await page.fill('input[name="password"]', pw);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login")), page.click('button[type="submit"]')]);
  return { ctx, page, problems, cookies: await ctx.cookies() };
}
const settle = (p) => p.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
const h1 = async (p) => (await p.locator("h1").allInnerTexts()).join(" | ");

/** Captures the next server-action POST a page makes (for replaying it as someone else). */
function captureAction(page) {
  return new Promise((resolve) => {
    const on = (req) => {
      if (req.method() === "POST" && req.headers()["next-action"]) {
        page.off("request", on);
        resolve({ url: req.url(), action: req.headers()["next-action"], body: req.postData() });
      }
    };
    page.on("request", on);
  });
}
async function replayAction(cap, cookies, body = cap.body) {
  const res = await fetch(cap.url, {
    method: "POST",
    headers: { "next-action": cap.action, "content-type": "text/plain;charset=UTF-8", accept: "text/x-component", cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "), origin: BASE },
    body,
  });
  return { status: res.status, text: await res.text() };
}

try {
  // ======================= Super Admin authoring =======================
  const sa = await session(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
  await check("Super Admin sees Algorithms in the sidebar and an empty-or-listed management page", async () => {
    await sa.page.goto(BASE + "/admin/algorithms"); await settle(sa.page);
    assert((await sa.page.locator("aside.sa-sidebar").innerText()).includes("Algorithms"), "nav item missing");
    assert((await h1(sa.page)).includes("Algorithms"), await h1(sa.page));
  });

  await check("Super Admin creates a challenge (title, subject, difficulty)", async () => {
    const p = sa.page;
    await p.goto(BASE + `/admin/algorithms/new?program=${subject.programId}`); await settle(p);
    await p.fill('input[name="title"]', `Largest number ${TAG}`);
    await p.selectOption('select[name="subjectId"]', subject.id);
    await p.locator('label.sa-al-seg-opt:has(input[name="difficulty"][value="MEDIUM"])').click();
    await Promise.all([p.waitForURL((u) => /\/admin\/algorithms\/[a-z0-9]{20,}$/.test(u.pathname)), p.getByRole("button", { name: "Create challenge" }).click()]);
    challengeId = new URL(p.url()).pathname.split("/").pop();
    const c = await prisma.algorithmChallenge.findUnique({ where: { id: challengeId }, include: { revisions: true } });
    assert(c.status === "DRAFT" && c.subjectId === subject.id && c.revisions.length === 1 && c.revisions[0].difficulty === "MEDIUM", JSON.stringify(c));
  });

  const saved = (p) => p.getByText("All changes saved").waitFor({ timeout: 15000 });
  const builderUrl = (id, step = "") => `${BASE}/admin/algorithms/${id}${step ? `#${step}` : ""}`;

  await check("Step 1: description, groups and starter code save automatically - there are no Save buttons", async () => {
    const p = sa.page; // still on the builder right after "Create challenge"
    assert(new URL(p.url()).searchParams.get("created") === "1", p.url());
    assert((await p.getByRole("button", { name: /^Save/ }).count()) === 0, "a Save button is shown");
    await p.fill('textarea[name="description"]', "Read **N** numbers and print the largest one.\n\n<script>window.__xss = 1</script> `code` sample");
    await p.locator(".sa-al-b-chip", { hasText: G1.name }).first().click();
    await p.getByText("Advanced settings").click();
    await p.getByPlaceholder("The first line contains N. The second line contains N numbers.").fill("Line 1: N. Line 2: N integers separated by spaces.");
    await p.getByPlaceholder("Print one number: the largest.").fill("The largest integer.");
    await p.getByPlaceholder("- 1 ≤ N ≤ 1000").fill("- 1 ≤ N ≤ 1000");
    await saved(p);
    const rev = await prisma.algorithmRevision.findFirst({ where: { challengeId } });
    const tg = await prisma.algorithmTargetGroup.findMany({ where: { challengeId } });
    assert(rev.description.includes("largest") && rev.inputFormat.startsWith("Line 1") && rev.constraints.includes("1000"), "statement not saved");
    assert(rev.starterCode.includes('readFileSync(0, "utf8")'), "default starter code missing");
    assert(tg.length === 1 && tg[0].groupId === G1.id, "group not saved");
  });

  await check("Step 2: test cases are added, edited, duplicated, removed and saved automatically", async () => {
    const p = sa.page;
    await p.getByRole("button", { name: /Next: Test cases/ }).click();
    const cards = p.locator(".sa-al-b-case");
    const add = async (input, expected, hidden) => {
      await p.getByRole("button", { name: "Add test case" }).click();
      const c = cards.last();
      await c.locator('textarea[name="input"]').fill(input);
      await c.locator('textarea[name="expectedOutput"]').fill(expected);
      await c.locator(`input[value="${hidden ? "hidden" : "visible"}"]`).check({ force: true });
      return c;
    };
    const first = await add("3\n1 5 2", "5", false);
    await first.getByText("More options").click();
    await first.getByPlaceholder("50 is the largest of the five numbers.").fill("5 is the largest of 1, 5 and 2.");
    await add("4\n-3 -1 -7 -2", "-1", true);
    await add(`3\n${HIDDEN_IN}`, HIDDEN_OUT, true);
    await cards.nth(2).getByRole("button", { name: "Duplicate Test 3" }).click();
    assert((await cards.count()) === 4, "duplicate not added");
    await cards.nth(3).getByRole("button", { name: "Remove Test 4" }).click();
    assert((await cards.count()) === 3, "remove failed");
    await saved(p);
    const rev = await prisma.algorithmRevision.findFirst({ where: { challengeId }, include: { testCases: { orderBy: { order: "asc" } } } });
    const tc = rev.testCases;
    assert(tc.length === 3 && tc.filter((c) => c.isHidden).length === 2 && !tc[0].isHidden, `cases ${JSON.stringify(tc.map((c) => [c.input, c.isHidden]))}`);
    assert(tc[0].explanation.startsWith("5 is the largest") && tc[2].expectedOutput === HIDDEN_OUT, "case content not saved");
  });

  await check("moving between steps keeps everything, and a reload restores it from the saved draft", async () => {
    const p = sa.page;
    await p.getByRole("button", { name: "Back" }).click();
    assert((await p.inputValue('textarea[name="description"]')).includes("largest one"), "description lost going back");
    await p.locator(".sa-al-b-step", { hasText: "Test cases" }).click();
    assert((await p.locator(".sa-al-b-case").count()) === 3, "cases lost");
    await p.reload(); await settle(p);
    await p.locator(".sa-al-b-case").nth(2).waitFor({ timeout: 10000 }).catch(() => {});
    assert((await p.locator(".sa-al-b-case").count()) === 3, "reload did not restore the Test cases step");
  });

  await check("Step 3: the correct solution is written in the phone layout (plain editor) and saved automatically", async () => {
    const m = await session(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD, phone);
    await m.page.goto(builderUrl(challengeId, "review")); await settle(m.page);
    await m.page.locator('textarea[aria-label="Your correct solution"]').fill(REFERENCE);
    await saved(m.page);
    await m.ctx.close();
    assert((await prisma.algorithmRevision.findFirst({ where: { challengeId } })).referenceSolution.includes(REF_MARK), "solution not saved");
  });

  await check("the desktop editor is Monaco, loaded from SkillArena's own /monaco path", async () => {
    const p = sa.page; const reqs = [];
    p.on("request", (r) => { if (r.url().includes("monaco")) reqs.push(r.url()); });
    await p.goto(builderUrl(challengeId, "review")); await settle(p);
    await p.locator(".sa-al-b .monaco-editor").first().waitFor({ timeout: 20000 });
    assert(reqs.length > 0 && reqs.every((u) => u.startsWith(BASE)), `monaco loaded from: ${reqs.filter((u) => !u.startsWith(BASE)).slice(0, 2)}`);
  });

  await check("“Check challenge” runs the solution in the sandbox and every test passes", async () => {
    const p = sa.page;
    assert(await p.getByRole("button", { name: "Publish challenge" }).isDisabled(), "publish enabled before the check");
    await p.getByRole("button", { name: "Check challenge" }).click();
    await p.getByText("All 3 tests passed").waitFor({ timeout: 60000 });
    assert((await prisma.algorithmRevision.findFirst({ where: { challengeId } })).validatedAt, "validatedAt not set");
  });

  await check("publishing freezes revision 1 and makes the challenge live", async () => {
    const p = sa.page;
    await p.getByRole("button", { name: "Publish challenge" }).click();
    await p.getByText("Published!").waitFor({ timeout: 60000 });
    const c = await prisma.algorithmChallenge.findUnique({ where: { id: challengeId }, include: { publishedRevision: true } });
    assert(c.status === "PUBLISHED" && c.publishedRevision?.number === 1 && c.publishedRevision.frozen, JSON.stringify({ s: c.status, r: c.publishedRevision?.number }));
    assert(await p.locator(".sa-al-b-banner.is-live").isVisible(), "live banner missing");
  });

  let broken; let builderActions = {};
  await check("a wrong solution is explained in plain language and the challenge can't be published", async () => {
    broken = await prisma.algorithmChallenge.create({
      data: { programId: subject.programId, subjectId: subject.id, status: "DRAFT", targetGroups: { create: { groupId: G1.id } },
        revisions: { create: { number: 1, title: `Broken ${TAG}`, description: "x", referenceSolution: WRONG, testCases: { create: [{ order: 0, input: "2\n1 9", expectedOutput: "9", isHidden: false }, { order: 1, input: "2\n3 4", expectedOutput: "4", isHidden: true }] } } } },
    });
    const p = sa.page;
    await p.goto(builderUrl(broken.id, "review")); await settle(p);
    const publishBtn = p.getByRole("button", { name: "Publish challenge" });
    assert(await publishBtn.isDisabled(), "publish enabled without a check");
    const cap = captureAction(p);
    await p.getByRole("button", { name: "Check challenge" }).click();
    builderActions.check = await cap;
    await p.getByText("0 of 2 tests passed. Test 1 returned a different result.").waitFor({ timeout: 60000 });
    assert(await publishBtn.isDisabled(), "publish enabled after a failing check");
    assert((await prisma.algorithmChallenge.findUnique({ where: { id: broken.id } })).status === "DRAFT", "broken challenge published");
    // capture an autosave for the replay test below
    await p.locator(".sa-al-b-step", { hasText: "Challenge" }).click();
    const cap2 = captureAction(p);
    await p.fill('input[name="title"]', `Broken ${TAG} edited`);
    builderActions.save = await cap2;
    await saved(p);
  });

  await check("a change made in another tab is detected instead of silently overwritten", async () => {
    const p = sa.page;
    const other = await sa.ctx.newPage();
    other.on("dialog", (d) => d.accept());
    await other.goto(builderUrl(broken.id)); await settle(other);
    await other.fill('input[name="title"]', `Other tab ${TAG}`);
    await saved(other);
    await p.fill('input[name="title"]', `This tab ${TAG}`);
    await p.getByText(/changed somewhere else/).first().waitFor({ timeout: 15000 });
    assert((await prisma.algorithmRevision.findFirst({ where: { challengeId: broken.id } })).title === `Other tab ${TAG}`, "the other tab's change was overwritten");
    await other.close();
  });
  // ======================= Visibility =======================
  const sA = await session(A.username, PW, phone);
  await check("students in the target group see it; another group, another program and other staff don't", async () => {
    await sA.page.goto(BASE + "/dashboard/algorithms"); await settle(sA.page);
    assert((await sA.page.locator("main").innerText()).includes(`Largest number ${TAG}`), "A doesn't see it");
    for (const u of [O, N]) {
      const s = await session(u.username, PW);
      await s.page.goto(BASE + "/dashboard/algorithms"); await settle(s.page);
      assert(!(await s.page.locator("main").innerText()).includes(TAG), `${u.username} sees it`);
      await s.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(s.page);
      assert((await h1(s.page)).includes("Not found"), `${u.username} can open it directly`);
      await s.ctx.close();
    }
  });

  await check("the student page contains no hidden input/output, reference solution or internal notes", async () => {
    await sA.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(sA.page);
    const html = await (await fetch(`${BASE}/dashboard/algorithms/${challengeId}`, { headers: { cookie: sA.cookies.map((c) => `${c.name}=${c.value}`).join("; ") } })).text();
    for (const secret of [HIDDEN_IN, REF_MARK, "-3 -1 -7 -2"]) assert(!html.includes(secret), `page leaks "${secret}"`);
    assert(html.includes("3\\n1 5 2") || html.includes("1 5 2"), "public example missing");
  });

  await check("problem text is rendered safely (a <script> in the description is inert text)", async () => {
    const txt = await sA.page.locator(".sa-al-ws-problem").innerText();
    assert(txt.includes("<script>window.__xss = 1</script>"), "script text not shown literally");
    assert(!(await sA.page.evaluate(() => window.__xss)), "script executed");
  });

  // ======================= Run / Submit =======================
  const editor = sA.page.locator("textarea.sa-al-textarea");
  await check("Run code (public tests only) reports a wrong answer with expected vs actual output", async () => {
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await editor.fill(WRONG);
    await sA.page.getByRole("button", { name: "Run code" }).click();
    await sA.page.getByText("0 of 1 public tests passed").waitFor({ timeout: 30000 });
    const t = await sA.page.locator(".sa-al-ws-out").innerText();
    assert(/Wrong answer/i.test(t) && /Expected output/i.test(t) && /Your output/i.test(t) && !t.includes(HIDDEN_IN), t.slice(0, 300));
    assert((await prisma.algorithmSubmission.count({ where: { studentId: A.id } })) === 0, "Run created a submission");
  });

  let wrongSubmissionId;
  await check("Submit grades every case: wrong code is Partially passed, hidden cases show only a verdict", async () => {
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await sA.page.getByRole("button", { name: "Submit" }).click();
    await sA.page.getByText(/of 3 tests passed/).waitFor({ timeout: 30000 });
    const t = await sA.page.locator(".sa-al-ws-out").innerText();
    const s = await prisma.algorithmSubmission.findFirst({ where: { studentId: A.id }, orderBy: { createdAt: "desc" }, include: { results: true } });
    wrongSubmissionId = s.id;
    // WRONG prints the first number: case 1 "1" (wrong), case 2 "-3" (wrong), case 3 first number == HIDDEN_OUT (right).
    assert(s.status === "PARTIALLY_PASSED" && s.passedCount === 1 && s.totalCount === 3 && s.results.length === 3, `${s.status} ${s.passedCount}/${s.totalCount}`);
    assert(/Hidden tests/i.test(t) && !t.includes(HIDDEN_IN) && !t.includes(HIDDEN_OUT), "hidden data shown");
    const html = await sA.page.content();
    assert(!html.includes(HIDDEN_OUT), "hidden expected output present in the page DOM");
  });

  await check("a correct solution is Accepted and no ArenaPoints change", async () => {
    const before = await prisma.quizAttempt.aggregate({ where: { studentId: A.id }, _sum: { score: true }, _count: true });
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await editor.fill(CORRECT);
    await sA.page.getByRole("button", { name: "Submit" }).click();
    await sA.page.getByText("Solved! Every test case passed.").waitFor({ timeout: 30000 });
    const after = await prisma.quizAttempt.aggregate({ where: { studentId: A.id }, _sum: { score: true }, _count: true });
    assert(JSON.stringify(before) === JSON.stringify(after), "quiz attempts / ArenaPoints changed");
    const s = await prisma.algorithmSubmission.findFirst({ where: { studentId: A.id }, orderBy: { createdAt: "desc" } });
    assert(s.status === "ACCEPTED" && s.passedCount === 3, s.status);
  });

  await check("submission history lists both attempts and the list page shows Solved", async () => {
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Results" }).click();
    await sA.page.locator(".sa-al-out-tabs").getByRole("tab", { name: "Submissions" }).click();
    await sA.page.locator(".sa-al-history button").nth(1).waitFor({ timeout: 10000 });
    assert((await sA.page.locator(".sa-al-history button").count()) === 2, "history count");
    await sA.page.goto(BASE + "/dashboard/algorithms"); await settle(sA.page);
    const card = sA.page.locator(".sa-al-card", { hasText: TAG });
    assert((await card.innerText()).includes("Solved"), await card.innerText());
  });

  await check("draft code is autosaved and restored after a reload", async () => {
    await sA.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(sA.page);
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await editor.fill(`// draft ${TAG}\n${CORRECT}`);
    await sA.page.getByText("All changes saved").waitFor({ timeout: 10000 });
    await sA.page.reload(); await settle(sA.page);
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    assert((await editor.inputValue()).includes(`// draft ${TAG}`), "draft not restored");
  });

  // ======================= Security =======================
  const sB = await session(B.username, PW, phone);
  await check("a student cannot read another student's submission by replaying the request with their id", async () => {
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Results" }).click();
    await sA.page.locator(".sa-al-out-tabs").getByRole("tab", { name: "Submissions" }).click();
    await sA.page.locator(".sa-al-history button").first().waitFor();
    const cap = captureAction(sA.page);
    await sA.page.locator(".sa-al-history button").last().click();
    const c = await cap;
    assert(c.body.includes(wrongSubmissionId), `captured body ${c.body}`);
    const asA = await replayAction(c, sA.cookies);
    assert(asA.text.includes("lines[1].trim().split"), "control: A can read own submission");
    const asB = await replayAction(c, sB.cookies);
    assert(asB.status < 500 && !asB.text.includes("lines[1].trim().split"), "B read A's code");
  });

  await check("submit/run requests for a challenge the student can't access are refused", async () => {
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    const cap = captureAction(sA.page);
    await sA.page.getByRole("button", { name: "Run code" }).click();
    const c = await cap;
    const sO = await session(O.username, PW);
    const r = await replayAction(c, sO.cookies);
    assert(r.text.includes("isn't available to you") && !r.text.includes("Expected"), r.text.slice(0, 300));
    await sO.ctx.close();
    await sA.page.getByText(/public tests passed/).waitFor({ timeout: 30000 });
  });

  await check("no other role can open Algorithms management or its pages", async () => {
    for (const u of ["aud-admin", "aud-lecturer", "aud-junior", "aud-middle", "aud-senior", "aud-success"]) {
      const s = await session(u, AUDIT);
      assert(!(await s.page.locator("aside.sa-sidebar").innerText()).includes("Algorithms"), `${u} sees the nav item`);
      for (const r of ["/admin/algorithms", "/admin/algorithms/new", `/admin/algorithms/${challengeId}`, `/admin/algorithms/${challengeId}/submissions`, `/admin/algorithms/${challengeId}/preview`]) {
        await s.page.goto(BASE + r); await settle(s.page);
        assert((await h1(s.page)).includes("Not found"), `${u} can open ${r}`);
      }
      await s.ctx.close();
    }
  });

  await check("Super Admin builder and menu actions replayed by a student, a lecturer and a legacy admin change nothing", async () => {
    const snap = async () => JSON.stringify(await prisma.algorithmChallenge.findMany({ where: { id: { in: [challengeId, broken.id] } }, orderBy: { id: "asc" }, include: { revisions: { include: { testCases: true } }, targetGroups: true } }));
    const before = await snap();
    const count = await prisma.algorithmChallenge.count();
    const forms = [...(await ssrForms(sa.cookies, `/admin/algorithms/${challengeId}`)).forms, ...(await ssrForms(sa.cookies, "/admin/algorithms/new")).forms].filter((f) => f.fields.some(([k]) => k.startsWith("$ACTION")));
    assert(forms.length >= 3, `only ${forms.length} forms`);
    assert(builderActions.save && builderActions.check, "builder actions not captured");
    for (const [u, pw] of [[A.username, PW], ["aud-lecturer", AUDIT], ["aud-admin", AUDIT]]) {
      const s2 = await login(u, pw);
      for (const f of forms) {
        const r = await postForm(s2.cookies, `/admin/algorithms/${challengeId}`, f.fields.map(([k, v]) => [k, k === "title" ? "PWNED" : v]));
        assert(r.status < 500, `${u}: ${f.text} -> ${r.status}`);
      }
      for (const [name, cap] of Object.entries(builderActions)) {
        const r = await replayAction(cap, s2.cookies, cap.body.replaceAll(`Broken ${TAG} edited`, "PWNED"));
        assert(r.status < 500 && !r.text.includes('"ok":true'), `${u}: ${name} -> ${r.status} ${r.text.slice(0, 200)}`);
      }
      await s2.ctx.close();
    }
    assert(before === (await snap()) && count === (await prisma.algorithmChallenge.count()), "replayed actions changed data");
    await prisma.algorithmChallenge.delete({ where: { id: broken.id } });
  });

  // ======================= Revisions / unpublish =======================
  await check("editing a published challenge creates revision 2; old submissions keep their revision and result", async () => {
    const p = sa.page;
    await p.goto(builderUrl(challengeId)); await settle(p);
    assert(await p.locator('input[name="title"]').isDisabled(), "live version is editable");
    await p.getByRole("button", { name: "Edit challenge" }).click();
    await p.getByText("You're editing a copy of a live challenge.").waitFor({ timeout: 15000 });
    await p.locator(".sa-al-b-step", { hasText: "Test cases" }).click();
    await p.getByRole("button", { name: "Add test case" }).click();
    const c = p.locator(".sa-al-b-case").last();
    await c.locator('textarea[name="input"]').fill("1\n42");
    await c.locator('textarea[name="expectedOutput"]').fill("42");
    await saved(p);
    await p.locator(".sa-al-b-step", { hasText: "Review" }).click();
    await p.getByRole("button", { name: "Check challenge" }).click();
    await p.getByText("All 4 tests passed").waitFor({ timeout: 60000 });
    await p.getByRole("button", { name: "Publish changes" }).click();
    await p.getByText("Published!").waitFor({ timeout: 60000 });
    const revs = await prisma.algorithmRevision.findMany({ where: { challengeId }, orderBy: { number: "asc" }, include: { _count: { select: { testCases: true } } } });
    assert(revs.length === 2 && revs[0]._count.testCases === 3 && revs[1]._count.testCases === 4 && revs.every((r) => r.frozen), "revisions");
    const old = await prisma.algorithmSubmission.findMany({ where: { studentId: A.id }, include: { revision: true } });
    assert(old.every((s) => s.revision.number === 1) && old.some((s) => s.status === "ACCEPTED" && s.totalCount === 3), "history rewritten");
  });

  await check("“Discard changes” throws away an unpublished copy and keeps the live version", async () => {
    const p = sa.page;
    await p.goto(builderUrl(challengeId)); await settle(p);
    await p.getByRole("button", { name: "Edit challenge" }).click();
    await p.getByText("You're editing a copy of a live challenge.").waitFor({ timeout: 15000 });
    await p.fill('input[name="title"]', `Throwaway ${TAG}`);
    await saved(p);
    assert((await prisma.algorithmRevision.count({ where: { challengeId } })) === 3, "no copy made");
    await p.getByRole("button", { name: "Discard changes" }).click();
    await p.locator(".sa-al-b-banner.is-live").waitFor({ timeout: 15000 });
    const revs = await prisma.algorithmRevision.findMany({ where: { challengeId } });
    assert(revs.length === 2 && !revs.some((r) => r.title.includes("Throwaway")), "copy not discarded");
  });

  await check("new submissions are graded against the new revision", async () => {
    await sB.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(sB.page);
    await sB.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await sB.page.locator("textarea.sa-al-textarea").fill(CORRECT);
    await sB.page.getByRole("button", { name: "Submit" }).click();
    await sB.page.getByText("Solved! Every test case passed.").waitFor({ timeout: 30000 });
    const s = await prisma.algorithmSubmission.findFirst({ where: { studentId: B.id }, include: { revision: true } });
    assert(s.revision.number === 2 && s.totalCount === 4, `rev ${s.revision.number} total ${s.totalCount}`);
  });

  await check("unpublishing hides the challenge and refuses new submissions; history is kept", async () => {
    const p = sa.page;
    await p.goto(`${BASE}/admin/algorithms/${challengeId}`); await settle(p);
    const cap = captureAction(sB.page);
    await p.getByText("Actions", { exact: true }).click();
    await Promise.all([p.waitForURL(/saved=unpublished/), p.getByRole("menuitem", { name: "Unpublish" }).click()]);
    await sB.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await sB.page.getByRole("button", { name: "Run code" }).click(); // page still open from before
    await cap;
    await sB.page.getByText(/isn't available to you/).waitFor({ timeout: 15000 });
    await sB.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(sB.page);
    assert((await h1(sB.page)).includes("Not found"), "still open");
    assert((await prisma.algorithmSubmission.count({ where: { challengeId } })) >= 3, "history lost");
    await p.goto(builderUrl(challengeId, "review")); await settle(p);
    await p.getByRole("button", { name: "Publish again" }).click();
    await p.getByText("Published!").waitFor({ timeout: 30000 });
    assert((await prisma.algorithmChallenge.findUnique({ where: { id: challengeId } })).status === "PUBLISHED", "not republished");
  });

  await check("a challenge with submissions can't be deleted (only archived)", async () => {
    const forms = (await ssrForms(sa.cookies, `/admin/algorithms/${challengeId}`)).forms;
    assert(!forms.some((f) => /Delete/.test(f.text)), "delete offered");
    assert(await prisma.algorithmChallenge.findUnique({ where: { id: challengeId } }), "deleted");
  });

  // ======================= Idempotency + concurrency =======================
  await check("the same submit replayed concurrently (same idempotency key) is graded once", async () => {
    await sA.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(sA.page);
    await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
    await sA.page.locator("textarea.sa-al-textarea").fill(CORRECT);
    const cap = captureAction(sA.page);
    const before = await prisma.algorithmSubmission.count({ where: { studentId: A.id } });
    await sA.page.getByRole("button", { name: "Submit" }).click();
    const c = await cap;
    await sA.page.getByText(/tests passed|Solved/).first().waitFor({ timeout: 30000 });
    const rs = await Promise.all(Array.from({ length: 4 }, () => replayAction(c, sA.cookies)));
    assert(rs.every((r) => r.status < 500), "5xx");
    assert((await prisma.algorithmSubmission.count({ where: { studentId: A.id } })) === before + 1, "duplicate submissions");
  });

  await check("8 students submitting at the same moment are all graded correctly", async () => {
    const studs = await Promise.all(Array.from({ length: 8 }, (_, i) => mkStudent(`c${i}`, subject.programId, [{ subjectId: subject.id, groupId: G1.id }])));
    const sessions = await Promise.all(studs.map((s) => session(s.username, PW, phone)));
    await Promise.all(sessions.map(async (s, i) => {
      await s.page.goto(`${BASE}/dashboard/algorithms/${challengeId}`); await settle(s.page);
      await s.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
      await s.page.locator("textarea.sa-al-textarea").fill(i % 2 ? CORRECT : WRONG);
    }));
    await Promise.all(sessions.map((s) => s.page.getByRole("button", { name: "Submit" }).click()));
    await Promise.all(sessions.map((s) => s.page.getByText(/of 4 tests passed|Solved/).first().waitFor({ timeout: 60000 })));
    const subs = await prisma.algorithmSubmission.findMany({ where: { studentId: { in: studs.map((s) => s.id) } } });
    assert(subs.length === 8, `submissions ${subs.length}`);
    for (const [i, s] of studs.entries()) {
      const sub = subs.find((x) => x.studentId === s.id);
      assert(i % 2 ? sub.status === "ACCEPTED" : sub.status !== "ACCEPTED" && sub.status !== "INTERNAL_ERROR", `student ${i}: ${sub.status}`);
    }
    await Promise.all(sessions.map((s) => s.ctx.close()));
    await prisma.user.deleteMany({ where: { id: { in: studs.map((s) => s.id) } } });
  });

  // ======================= Runner outage =======================
  if (process.env.RUNNER_STOP_CMD && process.env.RUNNER_START_CMD) {
    await check("with the runner down: Run says unavailable, Submit is recorded as a grading error (never Wrong answer)", async () => {
      execSync(process.env.RUNNER_STOP_CMD, { shell: "/bin/bash" });
      try {
        await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
        await sA.page.getByRole("button", { name: "Run code" }).click();
        await sA.page.getByText(/temporarily unavailable/).waitFor({ timeout: 30000 });
        await sA.page.locator(".sa-al-mtabs").getByRole("tab", { name: "Code" }).click();
        await sA.page.getByRole("button", { name: "Submit" }).click();
        await sA.page.getByText(/doesn't count/).waitFor({ timeout: 40000 });
        const s = await prisma.algorithmSubmission.findFirst({ where: { studentId: A.id }, orderBy: { createdAt: "desc" } });
        assert(s.status === "INTERNAL_ERROR", s.status);
      } finally {
        execSync(process.env.RUNNER_START_CMD, { shell: "/bin/bash" });
      }
    });
  }

  await check("no page errors in any session", async () => {
    const all = [...sa.problems, ...sA.problems, ...sB.problems];
    assert(!all.length, all.slice(0, 3).join(" | "));
  });
} finally {
  if (challengeId) await prisma.algorithmChallenge.deleteMany({ where: { id: challengeId } });
  await prisma.algorithmChallenge.deleteMany({ where: { revisions: { some: { title: { contains: TAG } } } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: `qa-${TAG}` } } });
}
await finish();
