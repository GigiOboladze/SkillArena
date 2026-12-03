import "server-only";
import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import {
  hasArtwork,
  MASTERED_LEVEL,
  petImage,
  type OwnedPetView,
  type PetDefinitionView,
  type PetRarityKey,
  type UpgradeTierView,
} from "@/lib/arenapets/catalog";

/*
 * ArenaPets economy - the only module that writes to arena_wallets,
 * arena_points_transactions and student_pets.
 *
 * Two numbers, one currency:
 *   - Total ArenaPoints (academic): computed live from quiz_attempts by
 *     lib/quiz.ts for leaderboards and stats. Nothing here ever writes to
 *     quiz_attempts, so spending can never lower it.
 *   - Available ArenaPoints (spendable): arena_wallets.balance, a cached SUM
 *     of the append-only ledger arena_points_transactions.
 *
 * Earning: each COMPLETED quiz attempt with a positive score is copied into
 * the ledger exactly once (QUIZ_REWARD, unique quizAttemptId), lazily, inside
 * the same locked transaction that reads or spends the balance. One attempt
 * per (student, quiz) is already a DB guarantee (quiz_attempts unique), so a
 * retake can never be credited twice. HootArena and Algorithms do not create
 * QuizAttempts, so they never reach this ledger. Historical attempts are
 * picked up by the same sync the first time a student opens ArenaPets - no
 * backfill script, nothing fabricated, nothing granted twice.
 *
 * Concurrency: every operation that reads-then-writes the balance runs in one
 * database transaction that first locks the student's wallet row
 * (SELECT ... FOR UPDATE). Two requests from the same student (double click,
 * two tabs, a network retry) are therefore serialized: the second one sees the
 * first one's result. On top of that the database itself enforces
 * balance >= 0, one row per (student, pet), one equipped pet per student,
 * level 1..5, and one ledger row per (student, idempotency key).
 */

// ---------------------------------------------------------------------------
// Results

export type ArenaErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_PET"
  | "UNAVAILABLE"
  | "ALREADY_OWNED"
  | "NOT_OWNED"
  | "INSUFFICIENT_FUNDS"
  | "PRICE_CHANGED"
  | "STALE_STAGE"
  | "ALREADY_MASTERED"
  | "INVALID_REQUEST"
  | "CONFLICT";

export type ArenaFailure = {
  ok: false;
  code: ArenaErrorCode;
  message: string;
  balance?: number;
  /** Server-authoritative price when it differs from what the client showed. */
  price?: number;
  shortfall?: number;
  /** Server-authoritative level when the client's view was stale. */
  level?: number;
};

export type ArenaSuccess = {
  ok: true;
  balance: number;
  pet: OwnedPetView;
  /** true when this was a replay of an already-completed request (same idempotency key). */
  replayed: boolean;
};

export type ArenaResult = ArenaSuccess | ArenaFailure;

class ArenaAbort extends Error {
  constructor(public failure: ArenaFailure) {
    super(failure.code);
  }
}
function abort(code: ArenaErrorCode, message: string, extra: Partial<ArenaFailure> = {}): never {
  throw new ArenaAbort({ ok: false, code, message, ...extra });
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,80}$/;

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Wallet primitives (must run inside a transaction)

/** Creates the wallet if missing, then locks it for the rest of the transaction. Returns the locked balance. */
async function lockWallet(tx: Tx, userId: string): Promise<number> {
  await tx.$executeRaw`
    INSERT INTO "arena_wallets" ("userId", "balance", "updatedAt")
    VALUES (${userId}, 0, CURRENT_TIMESTAMP)
    ON CONFLICT ("userId") DO NOTHING`;
  const rows = await tx.$queryRaw<{ balance: number }[]>`
    SELECT "balance" FROM "arena_wallets" WHERE "userId" = ${userId} FOR UPDATE`;
  return rows[0]?.balance ?? 0;
}

/**
 * Copies any not-yet-credited COMPLETED quiz attempts into the ledger and
 * adds them to the (locked) wallet. Idempotent: the ledger's unique
 * quizAttemptId makes a second run insert nothing. Returns the new balance.
 */
async function syncQuizCredits(tx: Tx, userId: string, lockedBalance: number): Promise<number> {
  const inserted = await tx.$queryRaw<{ amount: number }[]>`
    INSERT INTO "arena_points_transactions" ("id", "userId", "type", "amount", "quizAttemptId", "quizTitle", "createdAt")
    SELECT 'qr_' || qa."id", qa."studentId", 'QUIZ_REWARD'::"ArenaPointsTxType", qa."score", qa."id", h."title",
           COALESCE(qa."completedAt", CURRENT_TIMESTAMP)
    FROM "quiz_attempts" qa
    JOIN "homeworks" h ON h."id" = qa."homeworkId"
    JOIN "users" u ON u."id" = qa."studentId"
    WHERE qa."studentId" = ${userId}
      AND qa."status" = 'COMPLETED'
      AND qa."score" > 0
      AND u."role" = 'STUDENT'
    ON CONFLICT DO NOTHING
    RETURNING "amount"`;
  const earned = inserted.reduce((sum, r) => sum + Number(r.amount), 0);
  if (earned === 0) return lockedBalance;
  await tx.$executeRaw`
    UPDATE "arena_wallets" SET "balance" = "balance" + ${earned}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId}`;
  return lockedBalance + earned;
}

/** Deducts from the locked wallet. The WHERE + CHECK constraint make an overdraft impossible even if a caller is wrong. */
async function debit(tx: Tx, userId: string, amount: number): Promise<number> {
  const rows = await tx.$queryRaw<{ balance: number }[]>`
    UPDATE "arena_wallets" SET "balance" = "balance" - ${amount}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = ${userId} AND "balance" >= ${amount}
    RETURNING "balance"`;
  if (rows.length !== 1) abort("INSUFFICIENT_FUNDS", "Not enough ArenaPoints.");
  return rows[0].balance;
}

/** Runs `fn` in a transaction, retrying a bounded number of times on serialization/deadlock errors. */
async function inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { maxWait: 5000, timeout: 15000 });
    } catch (e) {
      const code = e instanceof Prisma.PrismaClientKnownRequestError ? e.code : null;
      const pgCode = String((e as { meta?: { code?: string } })?.meta?.code ?? "");
      const retryable = code === "P2034" || pgCode === "40001" || pgCode === "40P01";
      if (retryable && attempt < 3) continue;
      throw e;
    }
  }
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

// ---------------------------------------------------------------------------
// Views

const petDefinitionSelect = {
  id: true,
  slug: true,
  name: true,
  species: true,
  element: true,
  description: true,
  rarity: true,
  price: true,
  isAvailable: true,
  isListed: true,
  acquisition: true,
} satisfies Prisma.PetDefinitionSelect;

type PetDefinitionRow = Prisma.PetDefinitionGetPayload<{ select: typeof petDefinitionSelect }>;

/** Purchasable right now: listed + available + a purchase pet with a price + complete artwork. */
function isPurchasable(d: PetDefinitionRow): d is PetDefinitionRow & { price: number } {
  return d.isListed && d.isAvailable && d.acquisition === "PURCHASE" && d.price !== null && hasArtwork(d.slug);
}

function toDefinitionView(d: PetDefinitionRow): PetDefinitionView {
  return {
    id: d.id,
    slug: d.slug,
    name: d.name,
    species: d.species,
    element: d.element,
    description: d.description,
    rarity: d.rarity as PetRarityKey,
    price: d.price,
    isAvailable: isPurchasable(d),
  };
}

const ownedSelect = {
  id: true,
  level: true,
  isEquipped: true,
  acquiredAt: true,
  petDefinition: { select: petDefinitionSelect },
} satisfies Prisma.StudentPetSelect;

type OwnedRow = Prisma.StudentPetGetPayload<{ select: typeof ownedSelect }>;

function toOwnedView(p: OwnedRow): OwnedPetView {
  return {
    id: p.id,
    level: p.level,
    isEquipped: p.isEquipped,
    acquiredAt: p.acquiredAt.toISOString(),
    pet: toDefinitionView(p.petDefinition),
  };
}

// ---------------------------------------------------------------------------
// Reads

/**
 * The student's spendable balance, after crediting any newly completed
 * quizzes. Cached per server render so the ArenaPets layout and page share
 * one round trip. (Server actions always get a fresh value.)
 */
export const getAvailableArenaPoints = cache(async (userId: string): Promise<number> => {
  return inTransaction(async (tx) => syncQuizCredits(tx, userId, await lockWallet(tx, userId)));
});

/** Pets the student owns (any availability - owners keep pets that were later disabled). */
export const getOwnedPets = cache(async (userId: string): Promise<OwnedPetView[]> => {
  const rows = await prisma.studentPet.findMany({
    where: { userId },
    select: ownedSelect,
    orderBy: [{ isEquipped: "desc" }, { level: "desc" }, { acquiredAt: "asc" }],
  });
  return rows.map(toOwnedView);
});

/** Marketplace catalog: every listed pet that has artwork, in display order. */
export const getMarketplaceCatalog = cache(async (): Promise<PetDefinitionView[]> => {
  const rows = await prisma.petDefinition.findMany({
    where: { isListed: true, acquisition: "PURCHASE" },
    select: petDefinitionSelect,
    orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
  });
  return rows.filter((d) => hasArtwork(d.slug)).map(toDefinitionView);
});

/** Number of pets a student could ever collect right now (for "collection completion"). */
export const getCollectibleCount = cache(async (): Promise<number> => (await getMarketplaceCatalog()).length);

export const getUpgradeTiers = cache(async (): Promise<UpgradeTierView[]> => {
  const rows = await prisma.petUpgradeTier.findMany({ orderBy: { toLevel: "asc" } });
  return rows.map((t) => ({ toLevel: t.toLevel, name: t.name, price: t.price }));
});

export type EquippedPetAvatar = { src: string; name: string; level: number; rarity: PetRarityKey };

/**
 * Equipped companions for many students in ONE query (leaderboards, student
 * lists). The image path is derived from the pet's slug and CURRENT level, so
 * an evolution shows up everywhere immediately - nothing is copied onto
 * profiles or leaderboard rows that could go stale.
 */
export async function getEquippedPetAvatars(userIds: string[]): Promise<Map<string, EquippedPetAvatar>> {
  const map = new Map<string, EquippedPetAvatar>();
  if (userIds.length === 0) return map;
  const rows = await prisma.studentPet.findMany({
    where: { userId: { in: userIds }, isEquipped: true },
    select: { userId: true, level: true, petDefinition: { select: { slug: true, name: true, rarity: true } } },
  });
  for (const r of rows) {
    const src = petImage(r.petDefinition.slug, r.level, "sm");
    if (src) map.set(r.userId, { src, name: r.petDefinition.name, level: r.level, rarity: r.petDefinition.rarity as PetRarityKey });
  }
  return map;
}

/** Same as getEquippedPetAvatars, as a plain object that can be passed to client components. */
export async function getEquippedPetRecord(userIds: string[]): Promise<Record<string, EquippedPetAvatar>> {
  return Object.fromEntries(await getEquippedPetAvatars(userIds));
}

/** Recent ledger entries for the student's own history panel. */
export async function getRecentTransactions(userId: string, take = 8) {
  return prisma.arenaPointsTransaction.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      type: true,
      amount: true,
      quizTitle: true,
      fromLevel: true,
      toLevel: true,
      createdAt: true,
      petDefinition: { select: { name: true } },
    },
  });
}

// ---------------------------------------------------------------------------
// Writes

function validKey(key: unknown): key is string {
  return typeof key === "string" && IDEMPOTENCY_KEY.test(key);
}

async function replayIfDone(
  tx: Tx,
  userId: string,
  key: string,
  expect: { type: "PET_PURCHASE" | "PET_EVOLUTION" | "PET_MASTERY"; petDefinitionId?: string; studentPetId?: string },
  balance: number
): Promise<ArenaSuccess | null> {
  const prior = await tx.arenaPointsTransaction.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
    select: { type: true, petDefinitionId: true, studentPetId: true },
  });
  if (!prior) return null;
  const sameOp =
    (expect.petDefinitionId === undefined || prior.petDefinitionId === expect.petDefinitionId) &&
    (expect.studentPetId === undefined || prior.studentPetId === expect.studentPetId) &&
    (prior.type === expect.type || (expect.type !== "PET_PURCHASE" && prior.type !== "PET_PURCHASE"));
  if (!sameOp || !prior.studentPetId) abort("CONFLICT", "This request was already used for a different action. Please refresh and try again.");
  const pet = await tx.studentPet.findUnique({ where: { id: prior.studentPetId }, select: ownedSelect });
  if (!pet) abort("CONFLICT", "Please refresh and try again.");
  return { ok: true, balance, pet: toOwnedView(pet), replayed: true };
}

async function run(fn: (tx: Tx) => Promise<ArenaSuccess>): Promise<ArenaResult> {
  try {
    return await inTransaction(fn);
  } catch (e) {
    if (e instanceof ArenaAbort) return e.failure;
    if (isUniqueViolation(e)) {
      return { ok: false, code: "CONFLICT", message: "That changed in another tab or request. Refresh to see the latest state." };
    }
    // CHECK constraint (e.g. balance >= 0) or anything unexpected: the whole
    // transaction rolled back, so no points were taken. Log, never leak SQL.
    console.error("[arenapets] transaction failed", e);
    return { ok: false, code: "CONFLICT", message: "Something went wrong and nothing was charged. Please try again." };
  }
}

/**
 * Buy a pet. The client sends only the pet id, the price it displayed and an
 * idempotency key; the student comes from the session, the price from the
 * database. Everything happens in one transaction or not at all.
 */
export async function purchasePet(
  userId: string,
  input: { petDefinitionId: unknown; expectedPrice: unknown; idempotencyKey: unknown }
): Promise<ArenaResult> {
  const { petDefinitionId, expectedPrice, idempotencyKey } = input;
  if (typeof petDefinitionId !== "string" || petDefinitionId.length > 64 || !validKey(idempotencyKey)) {
    return { ok: false, code: "INVALID_REQUEST", message: "Invalid request." };
  }
  return run(async (tx) => {
    let balance = await lockWallet(tx, userId);
    balance = await syncQuizCredits(tx, userId, balance);

    const replay = await replayIfDone(tx, userId, idempotencyKey, { type: "PET_PURCHASE", petDefinitionId }, balance);
    if (replay) return replay;

    const def = await tx.petDefinition.findUnique({ where: { id: petDefinitionId }, select: petDefinitionSelect });
    if (!def || !def.isListed || def.acquisition !== "PURCHASE" || !hasArtwork(def.slug)) abort("INVALID_PET", "This pet is not available.");
    if (!isPurchasable(def)) abort("UNAVAILABLE", `${def.name} is not available for purchase right now.`);

    const owned = await tx.studentPet.findUnique({
      where: { userId_petDefinitionId: { userId, petDefinitionId } },
      select: { id: true },
    });
    if (owned) abort("ALREADY_OWNED", `${def.name} is already in your collection.`, { balance });

    const price = def.price;
    if (typeof expectedPrice !== "number" || expectedPrice !== price) {
      abort("PRICE_CHANGED", `The price of ${def.name} is now ${price} ArenaPoints. Please review it and confirm again.`, { price, balance });
    }
    if (balance < price) {
      abort("INSUFFICIENT_FUNDS", `You need ${price - balance} more ArenaPoints.`, { balance, price, shortfall: price - balance });
    }

    balance = await debit(tx, userId, price);
    const pet = await tx.studentPet.create({ data: { userId, petDefinitionId, level: 1 }, select: ownedSelect });
    await tx.arenaPointsTransaction.create({
      data: {
        userId,
        type: "PET_PURCHASE",
        amount: -price,
        petDefinitionId,
        studentPetId: pet.id,
        fromLevel: null,
        toLevel: 1,
        idempotencyKey,
      },
    });
    return { ok: true, balance, pet: toOwnedView(pet), replayed: false };
  });
}

/**
 * Evolve one owned pet by exactly one step (Stage I->II->III->IV->Mastered).
 * `expectedLevel` is the level the student saw; if another tab already
 * evolved it, the request is refused as stale rather than skipping a stage.
 */
export async function upgradePet(
  userId: string,
  input: { studentPetId: unknown; expectedLevel: unknown; expectedPrice: unknown; idempotencyKey: unknown }
): Promise<ArenaResult> {
  const { studentPetId, expectedLevel, expectedPrice, idempotencyKey } = input;
  if (typeof studentPetId !== "string" || studentPetId.length > 64 || !validKey(idempotencyKey) || typeof expectedLevel !== "number") {
    return { ok: false, code: "INVALID_REQUEST", message: "Invalid request." };
  }
  return run(async (tx) => {
    let balance = await lockWallet(tx, userId);
    balance = await syncQuizCredits(tx, userId, balance);

    const replay = await replayIfDone(tx, userId, idempotencyKey, { type: "PET_EVOLUTION", studentPetId }, balance);
    if (replay) return replay;

    // Ownership is part of the lookup: another student's pet id simply isn't found.
    const pet = await tx.studentPet.findFirst({ where: { id: studentPetId, userId }, select: ownedSelect });
    if (!pet) abort("NOT_OWNED", "This pet is not in your collection.");
    if (pet.level >= MASTERED_LEVEL) abort("ALREADY_MASTERED", `${pet.petDefinition.name} is already Mastered.`, { level: pet.level, balance });
    if (pet.level !== expectedLevel) {
      abort("STALE_STAGE", `${pet.petDefinition.name} has already evolved. Refresh to see its current stage.`, { level: pet.level, balance });
    }

    const toLevel = pet.level + 1;
    const tier = await tx.petUpgradeTier.findUnique({ where: { toLevel } });
    if (!tier) abort("UNAVAILABLE", "Evolution is not available right now.");
    if (typeof expectedPrice !== "number" || expectedPrice !== tier.price) {
      abort("PRICE_CHANGED", `This evolution now costs ${tier.price} ArenaPoints. Please review it and confirm again.`, { price: tier.price, balance });
    }
    if (balance < tier.price) {
      abort("INSUFFICIENT_FUNDS", `You need ${tier.price - balance} more ArenaPoints.`, { balance, price: tier.price, shortfall: tier.price - balance });
    }

    balance = await debit(tx, userId, tier.price);
    // Conditional on the level we just validated: a concurrent upgrade can't make this skip a stage.
    const moved = await tx.studentPet.updateMany({ where: { id: pet.id, userId, level: pet.level }, data: { level: toLevel } });
    if (moved.count !== 1) abort("STALE_STAGE", "This pet changed in another tab. Refresh and try again.");
    await tx.arenaPointsTransaction.create({
      data: {
        userId,
        type: toLevel === MASTERED_LEVEL ? "PET_MASTERY" : "PET_EVOLUTION",
        amount: -tier.price,
        petDefinitionId: pet.petDefinition.id,
        studentPetId: pet.id,
        fromLevel: pet.level,
        toLevel,
        idempotencyKey,
      },
    });
    const updated = await tx.studentPet.findUniqueOrThrow({ where: { id: pet.id }, select: ownedSelect });
    return { ok: true, balance, pet: toOwnedView(updated), replayed: false };
  });
}

/** Equip one owned pet (free). Unequips whatever was equipped before. */
export async function equipPet(userId: string, studentPetId: unknown): Promise<ArenaResult> {
  if (typeof studentPetId !== "string" || studentPetId.length > 64) {
    return { ok: false, code: "INVALID_REQUEST", message: "Invalid request." };
  }
  return run(async (tx) => {
    const balance = await lockWallet(tx, userId); // serializes with this student's other pet operations
    const pet = await tx.studentPet.findFirst({ where: { id: studentPetId, userId }, select: { id: true } });
    if (!pet) abort("NOT_OWNED", "This pet is not in your collection.");
    await tx.studentPet.updateMany({ where: { userId, isEquipped: true, NOT: { id: pet.id } }, data: { isEquipped: false } });
    const updated = await tx.studentPet.update({ where: { id: pet.id }, data: { isEquipped: true }, select: ownedSelect });
    return { ok: true, balance, pet: toOwnedView(updated), replayed: false };
  });
}

/** Unequip the given pet (free). A no-op if it wasn't equipped. */
export async function unequipPet(userId: string, studentPetId: unknown): Promise<ArenaResult> {
  if (typeof studentPetId !== "string" || studentPetId.length > 64) {
    return { ok: false, code: "INVALID_REQUEST", message: "Invalid request." };
  }
  return run(async (tx) => {
    const balance = await lockWallet(tx, userId);
    const pet = await tx.studentPet.findFirst({ where: { id: studentPetId, userId }, select: { id: true } });
    if (!pet) abort("NOT_OWNED", "This pet is not in your collection.");
    const updated = await tx.studentPet.update({ where: { id: pet.id }, data: { isEquipped: false }, select: ownedSelect });
    return { ok: true, balance, pet: toOwnedView(updated), replayed: false };
  });
}
