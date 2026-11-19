// QA: HootArena join-form edge cases (anonymous, real UI).
import { prisma, getBrowser, check, assert, finish, BASE } from "./qa-lib.mjs";
const TAG = "hj" + Date.now().toString(36);
const host = await prisma.user.findUnique({ where: { username: process.env.ADMIN_USERNAME } });
const pin = String(400000 + Math.floor(Math.random() * 99999));
const game = await prisma.hootGame.create({ data: { title: `QA join ${TAG}`, pin, hostId: host.id, questions: { create: { order: 0, type: "SINGLE_CHOICE", text: "Q", options: { create: [0, 1].map((o) => ({ text: `o${o}`, order: o, isCorrect: o === 0 })) } } } } });
const b = await getBrowser();
async function join(name) {
  const ctx = await b.newContext(); const pg = await ctx.newPage(); const errs = [];
  pg.on("pageerror", (e) => errs.push(String(e))); pg.on("dialog", (d) => { errs.push("DIALOG " + d.message()); d.dismiss(); });
  await pg.goto(`${BASE}/hootarena/join/${pin}`);
  await pg.evaluate(() => document.querySelectorAll("input").forEach((i) => { i.removeAttribute("required"); i.removeAttribute("maxlength"); }));
  await pg.fill('input[name="username"]', name);
  await Promise.all([pg.waitForURL((u) => u.pathname.startsWith("/hootarena/play") || u.searchParams.has("error"), { timeout: 15000 }).catch(() => {}), pg.locator('main button[type="submit"]').click()]);
  return { pg, ctx, url: new URL(pg.url()), errs };
}
try {
  await check("empty / whitespace-only nickname is rejected with a message", async () => {
    for (const n of ["", "    "]) { const r = await join(n); assert(r.url.searchParams.get("error") === "name", `"${n}" -> ${r.url.href}`); await r.ctx.close(); }
  });
  await check("over-long nickname is truncated to 40 characters, not an error", async () => {
    const r = await join("L".repeat(80) + TAG); assert(r.url.pathname.startsWith("/hootarena/play"), r.url.href);
    const p = await prisma.hootPlayer.findFirst({ where: { gameId: game.id, username: { startsWith: "LLLL" } } }); assert(p.username.length === 40, `len ${p.username.length}`); await r.ctx.close();
  });
  await check("HTML/script nickname is stored literally and rendered escaped (no script execution) for player and host", async () => {
    const evil = `<img src=x onerror=alert(1)>`;
    const r = await join(evil); assert(r.url.pathname.startsWith("/hootarena/play"), r.url.href);
    await r.pg.waitForTimeout(1500);
    assert(!r.errs.some((e) => e.startsWith("DIALOG")), "script executed for player");
    const { login } = await import("./qa-lib.mjs"); const h = await login(process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
    const herrs = []; h.page.on("dialog", (d) => { herrs.push(d.message()); d.dismiss(); });
    await h.page.goto(`${BASE}/admin/hootarena/${game.id}/host`); await h.page.waitForTimeout(2500);
    assert(!herrs.length, "script executed on host screen"); assert((await h.page.locator("main").innerText()).includes(evil), "nickname not shown literally on host lobby");
    await r.ctx.close(); await h.ctx.close();
  });
  await check("unicode / emoji nickname works", async () => { const r = await join(`ნინო 🦉 ${TAG.slice(-4)}`); assert(r.url.pathname.startsWith("/hootarena/play"), r.url.href); await r.ctx.close(); });
  await check("malformed PINs on the PIN page are rejected with a message (no crash)", async () => {
    for (const p of ["", "12345", "abcdef", "1234567", "12 34 56"]) {
      const ctx = await b.newContext(); const pg = await ctx.newPage(); await pg.goto(`${BASE}/hootarena`);
      await pg.evaluate(() => document.querySelectorAll("input").forEach((i) => { i.removeAttribute("required"); i.removeAttribute("pattern"); i.removeAttribute("maxlength"); i.removeAttribute("minlength"); }));
      await pg.fill('input[name="pin"]', p);
      const [res] = await Promise.all([pg.waitForNavigation({ timeout: 8000 }).catch(() => null), pg.locator('main button[type="submit"]').click()]);
      const u = new URL(pg.url()); assert(!u.pathname.startsWith("/hootarena/join/") || /^\/hootarena\/join\/\d{6}$/.test(u.pathname), `pin "${p}" -> ${u.href}`);
      assert(!(await pg.locator("h1").allInnerTexts()).join().includes("Something went wrong"), "error page"); void res; await ctx.close();
    }
  });
  await check("joining a game that is already in progress follows the existing rule (allowed until FINISHED)", async () => {
    await prisma.hootGame.update({ where: { id: game.id }, data: { status: "QUESTION" } });
    const r = await join(`late-${TAG}`); assert(r.url.pathname.startsWith("/hootarena/play"), r.url.href); await r.ctx.close();
    await prisma.hootGame.update({ where: { id: game.id }, data: { status: "FINISHED" } });
    const ctx = await b.newContext(); const pg = await ctx.newPage(); await pg.goto(`${BASE}/hootarena/join/${pin}`);
    assert((await pg.locator('input[name="username"]').count()) === 0, "finished game still offers a nickname form");
    assert(/ended|finished/i.test(await pg.locator("main").innerText()), "no 'ended' message"); await ctx.close();
  });
} finally { await prisma.hootGame.delete({ where: { id: game.id } }); }
await finish();
