// ArenaPets economy - integration tests against a real local Postgres, through
// the real economy module (src/lib/arenapets/economy.ts). No mocks, no server.
//
// LOCAL / DISPOSABLE DATABASE ONLY: creates its own program/students/quizzes
// (prefixed "zz-arenapets-") and removes them at the end.
// Run with the react-server condition so "server-only" loads:
//   node --conditions=react-server --import tsx e2e/arenapets-economy.mjs
import "dotenv/config";
{
  let local = false;
  try {
    const u = new URL((process.env.DATABASE_URL || "").replace(/^postgres(ql)?:/, "http:"));
    const host = u.searchParams.get("host") || u.hostname;
    local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.startsWith("/");
  } catch {}
  if (!local) { console.error("arenapets-economy refuses to run: DATABASE_URL is not a local database."); process.exit(1); }
}

const econ = await import("../src/lib/arenapets/economy.ts");
const { prisma } = await import("../src/lib/prisma.ts");
const { getCumulativeLeaderboard, getStudentCumulativeTotal } = await import("../src/lib/quiz.ts");

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push({ name, pass: true }); console.log("PASS:", name); }
  catch (e) { results.push({ name, pass: false, e: e?.message || String(e) }); console.log("FAIL:", name, "-", e?.message || e); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const eq = (a, b, m) => assert(a === b, `${m}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
let k = 0;
const key = () => `test_${Date.now()}_${++k}_${Math.random().toString(36).slice(2, 8)}`;
const TAG = `zz-arenapets-${Date.now()}`;

// ---- fixture -------------------------------------------------------------
const program = await prisma.program.create({ data: { name: `${TAG} program` } });
const program2 = await prisma.program.create({ data: { name: `${TAG} program 2` } });
const subject = await prisma.subject.create({ data: { name: "Git", programId: program.id } });
const subject2 = await prisma.subject.create({ data: { name: "JavaScript", programId: program2.id } });
let joinN = 0;
async function quiz(subjectId, title) {
  return prisma.homework.create({ data: { title: `${TAG} ${title}`, mode: "QUIZ", status: "OPEN", joinCode: `${TAG}-${++joinN}`.slice(-24) + joinN, subjectId } });
}
async function student(name) {
  return prisma.user.create({ data: { firstName: name, lastName: TAG, username: `${TAG}-${name}`.toLowerCase(), passwordHash: "x", role: "STUDENT", programId: program.id } });
}
async function attempt(userId, homeworkId, score, status = "COMPLETED") {
  return prisma.quizAttempt.create({ data: { studentId: userId, homeworkId, score, totalQuestions: 12, status, completedAt: new Date() } });
}
const pets = Object.fromEntries((await prisma.petDefinition.findMany()).map((p) => [p.slug, p]));
const tiers = Object.fromEntries((await prisma.petUpgradeTier.findMany()).map((t) => [t.toLevel, t.price]));
const buy = (uid, slug, price = pets[slug].price, k2 = key()) => econ.purchasePet(uid, { petDefinitionId: pets[slug].id, expectedPrice: price, idempotencyKey: k2 });
const evolve = (uid, sp, level, price = tiers[level + 1], k2 = key()) => econ.upgradePet(uid, { studentPetId: sp, expectedLevel: level, expectedPrice: price, idempotencyKey: k2 });

const q = [];
for (let i = 0; i < 8; i++) q.push(await quiz(subject.id, `quiz ${i}`));
const jsQuiz = await quiz(subject2.id, "js quiz");

try {
  // ---- catalog ------------------------------------------------------------
  await check("catalog: initial prices and rarities are as specified", async () => {
    const want = { zen: [20, "COMMON"], kiro: [40, "RARE"], frost: [40, "RARE"], bolt: [60, "EPIC"], fenrir: [60, "EPIC"], astra: [80, "MYTHIC"], atlas: [80, "MYTHIC"], nyx: [100, "LEGENDARY"] };
    for (const [slug, [price, rarity]] of Object.entries(want)) { eq(pets[slug].price, price, slug + " price"); eq(pets[slug].rarity, rarity, slug + " rarity"); }
    eq(tiers[2], 50, "stage II"); eq(tiers[3], 100, "stage III"); eq(tiers[4], 150, "stage IV"); eq(tiers[5], 200, "mastery");
  });
  await check("catalog: Atlas (no artwork) and AREON (exclusive) are not listed or purchasable", async () => {
    const market = await econ.getMarketplaceCatalog();
    assert(!market.some((p) => p.slug === "atlas" || p.slug === "areon"), "listed");
    assert(market.length === 7, `expected 7 listed pets, got ${market.length}`);
    eq(pets.areon.price, null, "areon has no price");
  });

  // ---- balances -----------------------------------------------------------
  const a = await student("Ana");
  await check("new student owns zero pets and has 0 available", async () => {
    eq((await econ.getOwnedPets(a.id)).length, 0, "pets");
    eq(await econ.getAvailableArenaPoints(a.id), 0, "balance");
  });

  await check("historical completed quiz points become spendable exactly once", async () => {
    await attempt(a.id, q[0].id, 11);
    await attempt(a.id, q[1].id, 9);
    eq(await econ.getAvailableArenaPoints(a.id), 20, "first sync");
    eq(await econ.getAvailableArenaPoints(a.id), 20, "second sync does not duplicate");
    eq(await prisma.arenaPointsTransaction.count({ where: { userId: a.id, type: "QUIZ_REWARD" } }), 2, "two credits");
  });

  await check("FAILED attempts and zero scores grant nothing; HootArena/other systems never reach the ledger", async () => {
    await attempt(a.id, q[2].id, 0, "FAILED");
    await attempt(a.id, q[3].id, 0, "COMPLETED");
    await prisma.quizAttempt.create({ data: { studentId: a.id, homeworkId: q[4].id, score: 7, totalQuestions: 12, status: "IN_PROGRESS" } });
    eq(await econ.getAvailableArenaPoints(a.id), 20, "unchanged");
  });

  await check("a repeated attempt at the same quiz is impossible (DB unique), so it can never be credited twice", async () => {
    let threw = false;
    try { await attempt(a.id, q[0].id, 11); } catch { threw = true; }
    assert(threw, "second attempt was allowed");
  });

  await check("points from another program count toward the spendable balance (progress survives program/subject changes)", async () => {
    await attempt(a.id, jsQuiz.id, 5);
    eq(await econ.getAvailableArenaPoints(a.id), 25, "balance");
  });

  // ---- purchase -----------------------------------------------------------
  await check("insufficient funds: exact shortfall, nothing charged, nothing created", async () => {
    const r = await buy(a.id, "kiro");
    eq(r.ok, false, "ok"); eq(r.code, "INSUFFICIENT_FUNDS", "code"); eq(r.shortfall, 15, "shortfall");
    eq(await econ.getAvailableArenaPoints(a.id), 25, "balance");
    eq((await econ.getOwnedPets(a.id)).length, 0, "pets");
  });

  const totalBefore = await getStudentCumulativeTotal(a.id, program.id);
  const boardBefore = (await getCumulativeLeaderboard(program.id)).map((e) => e.studentId);
  await check("purchase deducts the server price, starts at Stage I, records the transaction", async () => {
    const r = await buy(a.id, "zen");
    assert(r.ok, JSON.stringify(r));
    eq(r.balance, 5, "balance"); eq(r.pet.level, 1, "level"); eq(r.pet.isEquipped, false, "not auto-equipped");
    const tx = await prisma.arenaPointsTransaction.findFirst({ where: { userId: a.id, type: "PET_PURCHASE" } });
    eq(tx.amount, -20, "amount"); eq(tx.toLevel, 1, "toLevel");
  });

  await check("spending never lowers the academic total or the leaderboard", async () => {
    eq(await getStudentCumulativeTotal(a.id, program.id), totalBefore, "academic total");
    eq(JSON.stringify((await getCumulativeLeaderboard(program.id)).map((e) => e.studentId)), JSON.stringify(boardBefore), "ranking");
    eq(await prisma.quizAttempt.count({ where: { studentId: a.id } }), 6, "attempts untouched");
  });

  await check("earning after spending adds on top (195 -> 95 example shape)", async () => {
    await attempt(a.id, q[5].id, 10);
    eq(await econ.getAvailableArenaPoints(a.id), 15, "balance");
  });

  await check("duplicate purchase of the same species is rejected", async () => {
    await attempt(a.id, q[6].id, 12);
    const r = await buy(a.id, "zen");
    eq(r.code, "ALREADY_OWNED", "code");
    eq(await econ.getAvailableArenaPoints(a.id), 27, "balance unchanged");
  });

  await check("a client-supplied price is never charged: a wrong price is refused with the real one", async () => {
    const r = await econ.purchasePet(a.id, { petDefinitionId: pets.kiro.id, expectedPrice: 1, idempotencyKey: key() });
    eq(r.code, "PRICE_CHANGED", "code"); eq(r.price, 40, "real price");
    eq(await econ.getAvailableArenaPoints(a.id), 27, "balance");
  });

  await check("exact balance permits purchase; multiple different pets can be owned", async () => {
    const b = await student("Beka");
    for (let i = 0; i < 3; i++) await attempt(b.id, q[i].id, [12, 12, 16][i]);
    const r = await buy(b.id, "kiro");
    assert(r.ok, JSON.stringify(r)); eq(r.balance, 0, "zero left");
    await attempt(b.id, q[3].id, 20);
    const r2 = await buy(b.id, "zen");
    assert(r2.ok, JSON.stringify(r2));
    eq((await econ.getOwnedPets(b.id)).length, 2, "owns two");
  });

  await check("unavailable / unlisted / exclusive pets cannot be bought", async () => {
    const rich = await student("Rich");
    await attempt(rich.id, q[0].id, 500);
    eq((await buy(rich.id, "atlas")).code, "INVALID_PET", "atlas");
    eq((await econ.purchasePet(rich.id, { petDefinitionId: pets.areon.id, expectedPrice: 0, idempotencyKey: key() })).code, "INVALID_PET", "areon");
    eq((await econ.purchasePet(rich.id, { petDefinitionId: "nope", expectedPrice: 20, idempotencyKey: key() })).code, "INVALID_PET", "bogus");
    await prisma.petDefinition.update({ where: { id: pets.frost.id }, data: { isAvailable: false } });
    try { eq((await buy(rich.id, "frost")).code, "UNAVAILABLE", "disabled frost"); }
    finally { await prisma.petDefinition.update({ where: { id: pets.frost.id }, data: { isAvailable: true } }); }
    eq(await econ.getAvailableArenaPoints(rich.id), 500, "nothing charged");
  });

  // ---- evolution ----------------------------------------------------------
  const ev = await student("Evo");
  await attempt(ev.id, q[0].id, 1000);
  let pet;
  await check("full evolution path: 50 / 100 / 150 / 200, rarity unchanged, Mastered is final", async () => {
    const r = await buy(ev.id, "nyx"); assert(r.ok, JSON.stringify(r)); pet = r.pet; eq(r.balance, 900, "after purchase");
    let bal = 900;
    for (const [from, cost] of [[1, 50], [2, 100], [3, 150], [4, 200]]) {
      const u = await evolve(ev.id, pet.id, from);
      assert(u.ok, JSON.stringify(u)); bal -= cost; eq(u.balance, bal, `balance after ${from}->${from + 1}`); eq(u.pet.level, from + 1, "level");
      eq(u.pet.pet.rarity, "LEGENDARY", "rarity unchanged");
    }
    eq(bal, 400, "total 600 for a Legendary");
    const m = await evolve(ev.id, pet.id, 5, 200);
    eq(m.code, "ALREADY_MASTERED", "no upgrade past Mastered");
    eq(await econ.getAvailableArenaPoints(ev.id), 400, "nothing deducted");
    const types = (await prisma.arenaPointsTransaction.findMany({ where: { userId: ev.id, type: { not: "QUIZ_REWARD" } }, orderBy: { createdAt: "asc" } })).map((t) => `${t.type}:${t.amount}`);
    eq(types.join(","), "PET_PURCHASE:-100,PET_EVOLUTION:-50,PET_EVOLUTION:-100,PET_EVOLUTION:-150,PET_MASTERY:-200", "ledger");
  });

  await check("stages cannot be skipped: a stale expected level is refused", async () => {
    const r = await buy(ev.id, "zen"); assert(r.ok, JSON.stringify(r));
    const bal = r.balance;
    const s = await evolve(ev.id, r.pet.id, 2, 100); // claims Stage II while it is Stage I
    eq(s.code, "STALE_STAGE", "code"); eq(s.level, 1, "real level");
    eq(await econ.getAvailableArenaPoints(ev.id), bal, "nothing deducted");
  });

  await check("insufficient balance prevents evolution with exact shortfall", async () => {
    const poor = await student("Poor");
    await attempt(poor.id, q[0].id, 30);
    const r = await buy(poor.id, "zen"); assert(r.ok, JSON.stringify(r));
    const u = await evolve(poor.id, r.pet.id, 1);
    eq(u.code, "INSUFFICIENT_FUNDS", "code"); eq(u.shortfall, 40, "shortfall");
    eq((await econ.getOwnedPets(poor.id))[0].level, 1, "level unchanged");
  });

  await check("unequipped pets can be upgraded; equipping does not upgrade", async () => {
    const owned = await econ.getOwnedPets(a.id);
    const z = owned.find((p) => p.pet.slug === "zen");
    eq(z.isEquipped, false, "not equipped");
    await attempt(a.id, q[7].id, 30);
    const u = await evolve(a.id, z.id, 1);
    assert(u.ok, JSON.stringify(u)); eq(u.pet.level, 2, "upgraded while unequipped");
    const e = await econ.equipPet(a.id, z.id);
    assert(e.ok, JSON.stringify(e)); eq(e.pet.level, 2, "equip did not change level"); eq(e.balance, u.balance, "equip is free");
  });

  // ---- equip --------------------------------------------------------------
  await check("at most one equipped pet; switching equips the new one and unequips the old", async () => {
    const r = await buy(ev.id, "kiro"); assert(r.ok, JSON.stringify(r));
    const owned = await econ.getOwnedPets(ev.id);
    for (const p of owned) assert((await econ.equipPet(ev.id, p.id)).ok, "equip");
    eq(await prisma.studentPet.count({ where: { userId: ev.id, isEquipped: true } }), 1, "one equipped");
    const last = owned[owned.length - 1];
    eq((await econ.getOwnedPets(ev.id)).find((p) => p.isEquipped).id, last.id, "last one equipped");
    const un = await econ.unequipPet(ev.id, last.id); assert(un.ok, "unequip");
    eq(await prisma.studentPet.count({ where: { userId: ev.id, isEquipped: true } }), 0, "none equipped");
  });

  await check("database refuses two equipped pets even if application code were bypassed", async () => {
    let threw = false;
    try { await prisma.studentPet.updateMany({ where: { userId: ev.id }, data: { isEquipped: true } }); } catch { threw = true; }
    assert(threw, "partial unique index missing");
  });

  // ---- security -----------------------------------------------------------
  await check("students cannot evolve, equip or unequip another student's pet", async () => {
    const victimPet = (await econ.getOwnedPets(ev.id))[0];
    const before = victimPet.level;
    eq((await evolve(a.id, victimPet.id, before)).code, "NOT_OWNED", "evolve");
    eq((await econ.equipPet(a.id, victimPet.id)).code, "NOT_OWNED", "equip");
    eq((await econ.unequipPet(a.id, victimPet.id)).code, "NOT_OWNED", "unequip");
    eq((await econ.getOwnedPets(ev.id))[0].level, before, "victim unchanged");
  });

  await check("database refuses a negative balance and an out-of-range level", async () => {
    let t1 = false, t2 = false;
    try { await prisma.arenaWallet.update({ where: { userId: a.id }, data: { balance: -1 } }); } catch { t1 = true; }
    const p = (await econ.getOwnedPets(a.id))[0];
    try { await prisma.studentPet.update({ where: { id: p.id }, data: { level: 6 } }); } catch { t2 = true; }
    assert(t1 && t2, `balance check ${t1}, level check ${t2}`);
  });

  // ---- idempotency + concurrency -----------------------------------------
  await check("replayed idempotency key returns the original result and spends once", async () => {
    const s = await student("Replay");
    await attempt(s.id, q[0].id, 100);
    const k1 = key();
    const r1 = await buy(s.id, "kiro", 40, k1);
    const r2 = await buy(s.id, "kiro", 40, k1);
    assert(r1.ok && r2.ok, JSON.stringify([r1, r2])); eq(r2.replayed, true, "replayed");
    eq(r2.pet.id, r1.pet.id, "same pet");
    eq(await econ.getAvailableArenaPoints(s.id), 60, "spent once");
    const u1k = key();
    const [u1, u2] = await Promise.all([evolve(s.id, r1.pet.id, 1, 50, u1k), evolve(s.id, r1.pet.id, 1, 50, u1k)]);
    assert(u1.ok && u2.ok, JSON.stringify([u1, u2]));
    eq(await econ.getAvailableArenaPoints(s.id), 10, "evolution spent once");
    eq((await econ.getOwnedPets(s.id))[0].level, 2, "level 2");
  });

  await check("20 simultaneous purchases of DIFFERENT pets cannot overspend", async () => {
    const s = await student("Race");
    await attempt(s.id, q[0].id, 100); // enough for zen+kiro+frost (100) but not more
    const slugs = ["zen", "kiro", "frost", "bolt", "fenrir", "astra", "nyx"];
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => buy(s.id, slugs[i % slugs.length])));
    const bal = await econ.getAvailableArenaPoints(s.id);
    const owned = await econ.getOwnedPets(s.id);
    const spent = owned.reduce((sum, p) => sum + p.pet.price, 0);
    assert(bal >= 0, "negative"); eq(bal + spent, 100, "conservation: balance + spent = earned");
    eq(new Set(owned.map((p) => p.pet.slug)).size, owned.length, "no duplicate species");
    const ledger = await prisma.arenaPointsTransaction.aggregate({ where: { userId: s.id }, _sum: { amount: true } });
    eq(ledger._sum.amount, bal, "wallet == SUM(ledger)");
    assert(rs.filter((r) => r.ok).length === owned.length, "every success created exactly one pet");
  });

  await check("10 simultaneous purchases of the SAME pet create exactly one", async () => {
    const s = await student("Same");
    await attempt(s.id, q[0].id, 1000);
    const rs = await Promise.all(Array.from({ length: 10 }, () => buy(s.id, "nyx")));
    eq(rs.filter((r) => r.ok).length, 1, "one success");
    eq(await prisma.studentPet.count({ where: { userId: s.id } }), 1, "one pet");
    eq(await econ.getAvailableArenaPoints(s.id), 900, "charged once");
  });

  await check("10 simultaneous upgrades of the same pet advance exactly one stage", async () => {
    const s = await student("Upg");
    await attempt(s.id, q[0].id, 1000);
    const r = await buy(s.id, "zen"); assert(r.ok, "buy");
    const rs = await Promise.all(Array.from({ length: 10 }, () => evolve(s.id, r.pet.id, 1)));
    eq(rs.filter((x) => x.ok).length, 1, "one success");
    eq((await econ.getOwnedPets(s.id))[0].level, 2, "level 2 (no skip)");
    eq(await econ.getAvailableArenaPoints(s.id), 1000 - 20 - 50, "charged once");
  });

  await check("concurrent upgrades of DIFFERENT pets + a quiz reward stay consistent", async () => {
    const s = await student("Multi");
    await attempt(s.id, q[0].id, 400);
    const p1 = (await buy(s.id, "zen")).pet, p2 = (await buy(s.id, "kiro")).pet, p3 = (await buy(s.id, "frost")).pet; // 300 left
    const rs = await Promise.all([evolve(s.id, p1.id, 1), evolve(s.id, p2.id, 1), evolve(s.id, p3.id, 1), attempt(s.id, q[1].id, 10).then(() => econ.getAvailableArenaPoints(s.id))]);
    eq(rs.slice(0, 3).filter((x) => x.ok).length, 3, "three upgrades");
    eq(await econ.getAvailableArenaPoints(s.id), 300 - 150 + 10, "balance");
    const ledger = await prisma.arenaPointsTransaction.aggregate({ where: { userId: s.id }, _sum: { amount: true } });
    eq(ledger._sum.amount, 160, "wallet == SUM(ledger)");
  });

  // ---- persistence / admin operations -------------------------------------
  await check("deleting a quiz later does not claw back points already earned", async () => {
    const s = await student("Del");
    const tmp = await quiz(subject.id, "deleted later");
    await attempt(s.id, tmp.id, 12);
    eq(await econ.getAvailableArenaPoints(s.id), 12, "credited");
    await prisma.homework.delete({ where: { id: tmp.id } });
    eq(await econ.getAvailableArenaPoints(s.id), 12, "still there");
    const tx = await prisma.arenaPointsTransaction.findFirst({ where: { userId: s.id, type: "QUIZ_REWARD" } });
    eq(tx.quizAttemptId, null, "link cleared"); assert(tx.quizTitle?.includes("deleted later"), "title snapshot kept");
  });

  await check("disabling a pet keeps existing owners' pets and progression", async () => {
    await prisma.petDefinition.update({ where: { id: pets.nyx.id }, data: { isAvailable: false } });
    try {
      const owned = await econ.getOwnedPets(ev.id);
      const nyx = owned.find((p) => p.pet.slug === "nyx");
      assert(nyx && nyx.level === 5, "nyx kept at Mastered");
    } finally { await prisma.petDefinition.update({ where: { id: pets.nyx.id }, data: { isAvailable: true } }); }
  });

  await check("program/group change keeps pets, level and balance", async () => {
    const before = await econ.getAvailableArenaPoints(ev.id);
    const ownedBefore = JSON.stringify((await econ.getOwnedPets(ev.id)).map((p) => [p.pet.slug, p.level]).sort());
    await prisma.user.update({ where: { id: ev.id }, data: { programId: program2.id } });
    eq(await econ.getAvailableArenaPoints(ev.id), before, "balance");
    eq(JSON.stringify((await econ.getOwnedPets(ev.id)).map((p) => [p.pet.slug, p.level]).sort()), ownedBefore, "pets");
  });

  await check("equipped-pet avatars: one query for many students, current stage artwork", async () => {
    const s = await student("Avatar");
    await attempt(s.id, q[0].id, 300);
    const p = (await buy(s.id, "astra")).pet;
    await econ.equipPet(s.id, p.id);
    let m = await econ.getEquippedPetAvatars([s.id, a.id, ev.id]);
    assert(m.get(s.id)?.src.includes("/astra/stage-1"), m.get(s.id)?.src);
    await evolve(s.id, p.id, 1);
    m = await econ.getEquippedPetAvatars([s.id]);
    assert(m.get(s.id)?.src.includes("/astra/stage-2"), "evolution reflected: " + m.get(s.id)?.src);
    assert(!m.has(ev.id), "student with nothing equipped keeps the default avatar");
  });
} finally {
  // ---- cleanup ------------------------------------------------------------
  const users = await prisma.user.findMany({ where: { lastName: TAG }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await prisma.arenaPointsTransaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.studentPet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.arenaWallet.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.homework.deleteMany({ where: { title: { startsWith: TAG } } });
  await prisma.subject.deleteMany({ where: { programId: { in: [program.id, program2.id] } } });
  await prisma.program.deleteMany({ where: { id: { in: [program.id, program2.id] } } });
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
for (const f of failed) console.log(" -", f.name, "::", f.e);
await prisma.$disconnect();
process.exit(failed.length ? 1 : 0);
