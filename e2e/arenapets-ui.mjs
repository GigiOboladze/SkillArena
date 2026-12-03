// ArenaPets end-to-end UI + access checks against a running app.
// LOCAL / DISPOSABLE DATABASE ONLY. Needs: running app at SMOKE_BASE_URL
// (default http://localhost:3000), a migrated DB, and the qa demo staff
// accounts from e2e/qa-seed.mjs (AUDIT_PW) for the role checks.
//   AUDIT_PW=... tsx e2e/arenapets-ui.mjs
import { BASE, prisma, check, assert, login, getBrowser, finish } from "./qa-lib.mjs";
import { hashPassword } from "../src/lib/password.ts";

const TAG = `zzap${Date.now().toString(36)}`;
const PW = "ArenaPets#Test1";
const AUDIT_PW = process.env.AUDIT_PW;

const program = await prisma.program.findFirst({ orderBy: { order: "asc" }, include: { subjects: true } });
const subject = program.subjects[0];
async function mkStudent(name, points) {
  const u = await prisma.user.create({
    data: { firstName: name, lastName: TAG, username: `${TAG}-${name}`.toLowerCase(), passwordHash: await hashPassword(PW), role: "STUDENT", programId: program.id },
  });
  let left = points, i = 0;
  while (left > 0) {
    const s = Math.min(12, left); left -= s; i++;
    const h = await prisma.homework.create({ data: { title: `${TAG} ${name} quiz ${i}`, mode: "QUIZ", status: "CLOSED", joinCode: `${TAG}${name}${i}`.slice(0, 30), subjectId: subject.id } });
    await prisma.quizAttempt.create({ data: { studentId: u.id, homeworkId: h.id, score: s, totalQuestions: 12, status: "COMPLETED", completedAt: new Date() } });
  }
  return u;
}
const rich = await mkStudent("Rich", 185);
const poor = await mkStudent("Poor", 5);
const balanceOf = async (page) => Number((await page.textContent('[data-testid="ap-balance"]')).replace(/[^\d]/g, ""));

try {
  const R = await login(rich.username, PW);
  const p = R.page;

  await check("ArenaPets is in the student sidebar and My Collection is the default tab", async () => {
    await p.goto(BASE + "/dashboard");
    await p.click('nav a[href="/dashboard/arenapets"] >> nth=0');
    await p.waitForURL("**/dashboard/arenapets");
    await p.waitForSelector('a.ap-tab.is-active:has-text("My Collection")', { timeout: 15000 });
  });

  await check("new student: empty collection state, no free pet, historical quiz points are spendable", async () => {
    await p.goto(BASE + "/dashboard/arenapets");
    await p.waitForSelector("text=Your journey begins here.", { timeout: 15000 });
    assert((await balanceOf(p)) === 185, "balance " + (await balanceOf(p)));
    assert((await prisma.studentPet.count({ where: { userId: rich.id } })) === 0, "no pets");
  });

  await check("deep links + refresh work for all three pages", async () => {
    for (const path of ["/dashboard/arenapets", "/dashboard/arenapets/marketplace", "/dashboard/arenapets/evolution"]) {
      const res = await p.goto(BASE + path);
      assert(res.status() === 200, path + " " + res.status());
      await p.reload();
      await p.waitForSelector('[data-testid="ap-balance"]', { timeout: 15000 });
    }
  });

  await check("Marketplace: confirmation dialog shows balance, price and remaining; purchase updates balance + collection", async () => {
    await p.goto(BASE + "/dashboard/arenapets/marketplace");
    await p.click('button[aria-label^="Nyx"]');
    await p.click('button:has-text("Buy Nyx")');
    const dialog = await p.textContent("dialog");
    assert(dialog.includes("185 AP") && dialog.includes("100 AP") && dialog.includes("85 AP"), "summary: " + dialog);
    await p.click('dialog button:has-text("Confirm")');
    await p.waitForSelector("text=Nyx joined your collection!");
    await p.click('dialog a:has-text("View Collection")');
    await p.waitForURL("**/dashboard/arenapets");
    assert((await balanceOf(p)) === 85, "balance after purchase");
    await p.waitForSelector('h2.ap-feature-name:has-text("Nyx")', { timeout: 15000 });
  });

  await check("academic leaderboard total unchanged by the purchase", async () => {
    await p.goto(BASE + "/dashboard/leaderboard");
    const row = await p.textContent(`li:has-text("${rich.firstName} ${TAG}")`).catch(() => "");
    assert(row.includes("185"), "leaderboard row: " + row.slice(0, 120));
  });

  await check("owned pet shows Owned / View in Collection, never a second Buy", async () => {
    await p.goto(BASE + "/dashboard/arenapets/marketplace?pet=nyx");
    await p.waitForSelector("text=Already in your collection", { timeout: 15000 });
    assert(!(await p.isVisible('button:has-text("Buy Nyx")')), "buy hidden");
  });

  await check("insufficient funds shows the exact shortfall and disables purchase", async () => {
    await p.goto(BASE + "/dashboard/arenapets/marketplace?pet=astra");
    assert(await p.isVisible("text=You need 0 more") === false, "no zero shortfall");
    // 85 available, Astra costs 80 -> affordable; Bolt 60 also. Use the poor student instead:
    const P = await login(poor.username, PW);
    await P.page.goto(BASE + "/dashboard/arenapets/marketplace?pet=kiro");
    await P.page.waitForSelector("text=You need 35 more ArenaPoints.", { timeout: 15000 });
    assert(await P.page.isDisabled('button:has-text("Not enough ArenaPoints")'), "disabled");
    await P.ctx.close();
  });

  await check("equip updates the profile avatar and the leaderboard avatar", async () => {
    await p.goto(BASE + "/dashboard/arenapets");
    await p.click('button[aria-label="Equip Nyx"] >> nth=0');
    await p.waitForSelector("text=Equipped companion");
    await p.goto(BASE + "/dashboard/profile");
    await p.waitForSelector('img[alt="Nyx (companion)"]', { timeout: 15000 });
    await p.goto(BASE + "/dashboard/leaderboard");
    assert((await p.locator('img[alt="Nyx (companion)"]').count()) > 0, "leaderboard avatar");
  });

  await check("Evolution: explicit confirm, 50 AP, Stage II everywhere, balance consistent across pages", async () => {
    await p.goto(BASE + "/dashboard/arenapets/evolution");
    await p.waitForSelector("text=Confirm Upgrade · 50 AP", { timeout: 15000 });
    await p.click('button:has-text("Confirm Upgrade")');
    await p.waitForSelector("text=evolved to Stage II", { timeout: 15000 });
    await p.goto(BASE + "/dashboard/arenapets");
    assert((await balanceOf(p)) === 35, "balance 35");
    await p.waitForSelector("text=Stage II · Ascension", { timeout: 15000 });
    await p.goto(BASE + "/dashboard/profile");
    assert((await p.getAttribute('img[alt="Nyx (companion)"]', "src")).includes("stage-2"), "profile shows Stage II art");
    const pet = await prisma.studentPet.findFirst({ where: { userId: rich.id } });
    assert(pet.level === 2, "db level");
  });

  await check("a ?pet= id belonging to another student is ignored on Evolution (no IDOR)", async () => {
    const other = await prisma.studentPet.findFirst({ where: { userId: { not: rich.id } } });
    if (!other) return; // nothing to probe in this database
    await p.goto(BASE + `/dashboard/arenapets/evolution?pet=${other.id}`);
    const heading = await p.textContent(".ap-stagebox-head h2");
    assert(heading === "Nyx", "showed someone else's pet: " + heading);
  });

  await check("balances are private per student (no cross-account caching)", async () => {
    const P = await login(poor.username, PW);
    await P.page.goto(BASE + "/dashboard/arenapets");
    assert((await balanceOf(P.page)) === 5, "poor sees own balance");
    await p.goto(BASE + "/dashboard/arenapets");
    assert((await balanceOf(p)) === 35, "rich sees own balance");
    await P.ctx.close();
  });

  await check("no horizontal overflow on phone width for all three pages", async () => {
    await p.setViewportSize({ width: 375, height: 800 });
    for (const path of ["/dashboard/arenapets", "/dashboard/arenapets/marketplace", "/dashboard/arenapets/evolution"]) {
      await p.goto(BASE + path);
      const [sw, cw] = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(sw <= cw, `${path}: ${sw} > ${cw}`);
    }
  });

  await check("students are kept out of the Super Admin catalog page", async () => {
    const res = await p.goto(BASE + "/admin/arenapets");
    assert(!p.url().includes("/admin/arenapets") || res.status() === 404, "student reached admin page: " + p.url());
  });

  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
    await check("Super Admin: price edit is logged and applies to the NEXT purchase; a stale price must be re-confirmed", async () => {
      const zen = await prisma.petDefinition.findUnique({ where: { slug: "zen" } });
      const A = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
      // Student opens the confirmation at the old price...
      await p.setViewportSize({ width: 1366, height: 768 });
      await p.goto(BASE + "/dashboard/arenapets/marketplace?pet=zen");
      await p.click('button:has-text("Buy Zen")');
      await p.waitForSelector(`dialog >> text=${zen.price} AP`);
      // ...the Super Admin changes it meanwhile...
      try {
        await A.page.goto(BASE + "/admin/arenapets");
        const form = A.page.locator("form", { has: A.page.locator('button:has-text("Save Zen")') });
        await form.locator('input[name="price"]').fill(String(zen.price + 5));
        await form.locator('button:has-text("Save Zen")').click();
        await A.page.waitForURL("**saved=zen**");
        const log = await prisma.petCatalogChange.findFirst({ where: { target: "pet:zen" }, orderBy: { createdAt: "desc" } });
        assert(log?.summary.includes(`price: ${zen.price} -> ${zen.price + 5}`), "change log: " + log?.summary);
        // ...so the student's confirm is refused with the new price, nothing charged.
        const before = await balanceOf(p);
        await p.click('dialog button:has-text("Confirm")');
        await p.waitForSelector(`dialog >> text=now ${zen.price + 5} ArenaPoints`);
        assert((await prisma.studentPet.count({ where: { userId: rich.id, petDefinition: { slug: "zen" } } })) === 0, "bought at stale price");
        await p.waitForSelector(`dialog >> text=Confirm · ${zen.price + 5} AP`);
        await p.click('dialog button:has-text("Confirm")');
        await p.waitForSelector("text=Zen joined your collection!");
        const tx = await prisma.arenaPointsTransaction.findFirst({ where: { userId: rich.id, type: "PET_PURCHASE", petDefinitionId: zen.id } });
        assert(tx.amount === -(zen.price + 5), "charged new price " + tx.amount);
        assert(before - (zen.price + 5) >= 0, "balance math");
      } finally {
        await prisma.petDefinition.update({ where: { id: zen.id }, data: { price: zen.price } });
        await A.ctx.close();
      }
    });

    await check("Super Admin: a pet without artwork (Atlas) cannot be listed or sold", async () => {
      const A = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
      // The checkboxes are disabled in the UI, so forge the post the way a tampered client would.
      await A.page.goto(BASE + "/admin/arenapets");
      const form = A.page.locator("form", { has: A.page.locator('button:has-text("Save Atlas")') });
      await form.evaluate((f) => { for (const n of ["isListed", "isAvailable"]) { const i = f.querySelector(`input[name="${n}"]`); i.disabled = false; i.checked = true; } });
      await form.locator('button:has-text("Save Atlas")').click();
      await A.page.waitForURL("**error=**");
      const after = await prisma.petDefinition.findUnique({ where: { slug: "atlas" } });
      assert(!after.isListed && !after.isAvailable, "atlas got listed");
      await A.ctx.close();
    });
  }

  if (AUDIT_PW) {
    await check("only the Super Admin can open /admin/arenapets (other staff get 404)", async () => {
      for (const u of ["aud-admin", "aud-lecturer", "aud-junior", "aud-middle", "aud-senior", "aud-success"]) {
        const exists = await prisma.user.findUnique({ where: { username: u } });
        if (!exists) continue;
        const S = await login(u, AUDIT_PW);
        const res = await S.page.goto(BASE + "/admin/arenapets", { waitUntil: "load" });
        // Pages stream behind a loading skeleton, so notFound() can arrive as an inline 404 inside a 200.
        await S.page.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
        const h1 = (await S.page.locator("h1").allInnerTexts()).join(" | ");
        assert(res.status() === 404 || h1.includes("Not found"), `${u} got ${res.status()} / ${h1}`);
        assert(!(await S.page.isVisible("text=Evolution & Mastery prices")), `${u} sees the catalog`);
        await S.ctx.close();
      }
    });
  }
  await R.ctx.close();
} finally {
  const ids = [rich.id, poor.id];
  await prisma.arenaPointsTransaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.studentPet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.arenaWallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.homework.deleteMany({ where: { title: { startsWith: TAG } } });
  await (await getBrowser()).close();
}
await finish();
