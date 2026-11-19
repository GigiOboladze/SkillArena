// Shared helpers for the pre-demo QA suites (e2e/qa-*.mjs).
// LOCAL / DISPOSABLE DATABASE ONLY: these suites create and delete real rows,
// stop on nothing, and expect the demo accounts from e2e/qa-seed.mjs.
// Requires a running production-mode app at SMOKE_BASE_URL.
import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client.ts";
{
  // Hard stop: these suites write and delete rows. Only a database on this machine.
  let local = false;
  try {
    const u = new URL((process.env.DATABASE_URL || "").replace(/^postgres(ql)?:/, "http:"));
    const host = u.searchParams.get("host") || u.hostname;
    local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.startsWith("/");
  } catch {}
  if (!local) { console.error("qa-* suites refuse to run: DATABASE_URL is not a local database."); process.exit(1); }
}
import { chromium } from "playwright";
export const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000";
export const prisma = new PrismaClient();
export const results = [];
export const ok = (n) => { results.push({ n, pass: true }); console.log("PASS:", n); };
export const fail = (n, e) => { results.push({ n, pass: false, e: String(e) }); console.log("FAIL:", n, "-", e); };
export async function check(name, fn) { try { await fn(); ok(name); } catch (e) { fail(name, e?.message || e); } }
export function assert(c, m) { if (!c) throw new Error(m); }
let browser;
export async function getBrowser() { return (browser ||= await chromium.launch()); }
export async function login(username, password, { js = true } = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({ javaScriptEnabled: true });
  const pg = await ctx.newPage();
  await pg.goto(BASE + "/login");
  await pg.fill('input[name="username"]', username); await pg.fill('input[name="password"]', password);
  await Promise.all([pg.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), pg.click('button[type="submit"]')]);
  const cookies = await ctx.cookies(); await ctx.close();
  const c2 = await b.newContext({ javaScriptEnabled: js }); await c2.addCookies(cookies);
  return { ctx: c2, cookies, page: await c2.newPage() };
}
/** Server-rendered (no-JS) forms on a page: their progressive-enhancement fields, replayable as plain POSTs. */
export async function ssrForms(cookies, path) {
  const b = await getBrowser();
  const ctx = await b.newContext({ javaScriptEnabled: false }); await ctx.addCookies(cookies);
  const pg = await ctx.newPage(); const res = await pg.goto(BASE + path);
  const forms = await pg.$$eval("form", (fs) => fs.map((f) => ({ text: (f.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80), action: f.getAttribute("action"), method: f.method, fields: [...new FormData(f).entries()].filter(([, v]) => typeof v === "string") })));
  await ctx.close();
  return { status: res.status(), forms };
}
/** POST a form's fields (optionally overridden) to `path` as the given user. Returns {status, location}. */
export async function postForm(cookies, path, fields, override = {}) {
  const fd = new FormData();
  const seen = new Set();
  for (const [k, v] of fields) { if (k in override) { if (!seen.has(k)) { fd.append(k, override[k]); seen.add(k); } } else fd.append(k, v); }
  for (const [k, v] of Object.entries(override)) if (!seen.has(k) && !fields.some(([f]) => f === k)) fd.append(k, v);
  const res = await fetch(BASE + path, { method: "POST", body: fd, redirect: "manual", headers: { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; "), origin: BASE } });
  const body = await res.text();
  return { status: res.status, location: res.headers.get("location"), body };
}
export async function finish() {
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) { console.log("FAILURES:"); for (const f of failed) console.log(" -", f.n, "::", f.e); }
  await browser?.close(); await prisma.$disconnect();
  process.exit(failed.length ? 1 : 0);
}
