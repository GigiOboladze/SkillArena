import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { QUIZ_MAX_TAB_SWITCHES, QUIZ_TAB_SWITCH_FAILURE_REASON } from "@/lib/quiz-constants";

/**
 * Server-authoritative quiz anti-cheat (tab-switch) bookkeeping.
 *
 * Every change to an attempt's violation count goes through ONE interactive
 * transaction that first takes a row lock on the attempt
 * (`SELECT ... FOR UPDATE`). Inside that lock the event insert, the counter
 * increment and - on the violation that crosses the limit - the FAILED
 * transition all commit together or not at all. So:
 *
 * - Atomic: there is no window in which the count is over the limit but the
 *   attempt is still IN_PROGRESS (the previous implementation did this in four
 *   separate statements; a crash between them left exactly that state).
 * - Idempotent: the client stamps every departure with a random id; the
 *   unique (attemptId, clientEventId) index plus ON CONFLICT DO NOTHING means
 *   a retried, duplicated or replayed report is counted once.
 * - Race-safe against submit: submitQuizAttempt's conditional
 *   `UPDATE ... WHERE status = 'IN_PROGRESS'` blocks on the same row lock and
 *   re-checks the status after it, so exactly one of "completed" or "failed"
 *   can win, never both, and a FAILED attempt is never reactivated.
 * - Self-healing: any IN_PROGRESS attempt found with a count already over the
 *   limit (legacy data from the old non-atomic code) is failed on sight.
 *
 * The rules themselves are unchanged: QUIZ_MAX_TAB_SWITCHES (2) switches are
 * tolerated, the next one fails the attempt with score 0.
 */

export type AttemptIntegrityState = {
  status: "NONE" | "IN_PROGRESS" | "COMPLETED" | "FAILED";
  tabSwitchCount: number;
  failed: boolean;
};

type LockedAttempt = { id: string; status: "IN_PROGRESS" | "COMPLETED" | "FAILED"; tabSwitchCount: number };
type Tx = Prisma.TransactionClient;

/** Client-generated event ids: crypto.randomUUID() or a fallback of the same alphabet. */
export const CLIENT_EVENT_ID = /^[A-Za-z0-9_-]{8,80}$/;

function snapshot(a: LockedAttempt | undefined): AttemptIntegrityState {
  if (!a) return { status: "NONE", tabSwitchCount: 0, failed: false };
  return { status: a.status, tabSwitchCount: a.tabSwitchCount, failed: a.status === "FAILED" };
}

async function lockAttempt(tx: Tx, studentId: string, quizId: string): Promise<LockedAttempt | undefined> {
  const rows = await tx.$queryRaw<LockedAttempt[]>`
    SELECT "id", "status"::text AS "status", "tabSwitchCount"
    FROM "quiz_attempts"
    WHERE "studentId" = ${studentId} AND "homeworkId" = ${quizId}
    FOR UPDATE`;
  return rows[0];
}

/** Fails the (locked, IN_PROGRESS) attempt with score 0 and records the FAILED event, in the caller's transaction. */
async function failLocked(tx: Tx, a: LockedAttempt, tabSwitchCount: number): Promise<AttemptIntegrityState> {
  await tx.$executeRaw`
    UPDATE "quiz_attempts"
    SET "status" = 'FAILED'::"QuizAttemptStatus", "score" = 0, "tabSwitchCount" = ${tabSwitchCount},
        "failureReason" = ${QUIZ_TAB_SWITCH_FAILURE_REASON}, "completedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${a.id} AND "status" = 'IN_PROGRESS'::"QuizAttemptStatus"`;
  await tx.$executeRaw`
    INSERT INTO "quiz_attempt_events" ("id", "attemptId", "type", "at")
    VALUES (${randomUUID()}, ${a.id}, 'FAILED'::"QuizAttemptEventType", CURRENT_TIMESTAMP)`;
  return { status: "FAILED", tabSwitchCount, failed: true };
}

async function healLocked(tx: Tx, a: LockedAttempt | undefined): Promise<AttemptIntegrityState> {
  if (a && a.status === "IN_PROGRESS" && a.tabSwitchCount > QUIZ_MAX_TAB_SWITCHES) {
    return failLocked(tx, a, a.tabSwitchCount);
  }
  return snapshot(a);
}

function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 });
}

// The dedup column arrives with migration 20261202120000_quiz_event_dedup,
// which `npm start` applies before the server boots. Should that migration
// ever fail to apply, reporting must still work (a broken report is worse
// than a non-deduplicated one), so the column's presence is probed once and
// the insert falls back to the pre-dedup form without it.
let clientEventIdColumn: Promise<boolean> | null = null;
function hasClientEventIdColumn(): Promise<boolean> {
  clientEventIdColumn ??= prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'quiz_attempt_events' AND column_name = 'clientEventId'
      ) AS "ok"`
    .then((r) => r[0]?.ok === true)
    .catch(() => {
      clientEventIdColumn = null; // transient failure: probe again next time
      return false;
    });
  return clientEventIdColumn;
}

/**
 * Inserts the departure event. Returns false when this clientEventId was
 * already recorded (a duplicate - must not be counted again).
 */
async function insertDeparture(tx: Tx, attemptId: string, clientEventId: string | null): Promise<boolean> {
  if (!clientEventId) {
    await tx.$executeRaw`
      INSERT INTO "quiz_attempt_events" ("id", "attemptId", "type", "at")
      VALUES (${randomUUID()}, ${attemptId}, 'TAB_HIDDEN'::"QuizAttemptEventType", CURRENT_TIMESTAMP)`;
    return true;
  }
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO "quiz_attempt_events" ("id", "attemptId", "type", "at", "clientEventId")
    VALUES (${randomUUID()}, ${attemptId}, 'TAB_HIDDEN'::"QuizAttemptEventType", CURRENT_TIMESTAMP, ${clientEventId})
    ON CONFLICT ("attemptId", "clientEventId") DO NOTHING
    RETURNING "id"`;
  return inserted.length === 1;
}

/**
 * Records one detected tab/window departure for the student's attempt on
 * this quiz. `clientEventId` makes the call idempotent; pass null only from
 * legacy callers that have no id (each such call counts).
 */
export async function recordTabSwitch(
  studentId: string,
  quizId: string,
  clientEventId: string | null
): Promise<AttemptIntegrityState> {
  if (clientEventId !== null && !CLIENT_EVENT_ID.test(clientEventId)) {
    throw new Error("invalid clientEventId");
  }
  // Probed BEFORE the transaction opens: run inside it, the probe would need
  // a second pooled connection while this one is held, and enough concurrent
  // reports could exhaust the pool and stall every one of them.
  const dedupId = clientEventId !== null && (await hasClientEventIdColumn()) ? clientEventId : null;
  return inTx(async (tx) => {
    const a = await lockAttempt(tx, studentId, quizId);
    if (!a || a.status !== "IN_PROGRESS") return snapshot(a);

    const isNew = await insertDeparture(tx, a.id, dedupId);
    if (!isNew) return healLocked(tx, a);

    const count = a.tabSwitchCount + 1;
    if (count > QUIZ_MAX_TAB_SWITCHES) return failLocked(tx, a, count);

    await tx.$executeRaw`UPDATE "quiz_attempts" SET "tabSwitchCount" = ${count} WHERE "id" = ${a.id}`;
    return { status: "IN_PROGRESS", tabSwitchCount: count, failed: false };
  });
}

/**
 * Current server state of the student's attempt, healing a legacy
 * over-the-limit IN_PROGRESS attempt into FAILED on the way. Used by the
 * client to reconcile after a refresh, a return to the tab, or a report
 * whose response was lost.
 */
export async function getAttemptIntegrityState(studentId: string, quizId: string): Promise<AttemptIntegrityState> {
  const plain = await prisma.quizAttempt.findUnique({
    where: { studentId_homeworkId: { studentId, homeworkId: quizId } },
    select: { id: true, status: true, tabSwitchCount: true },
  });
  // Fast path: nothing to heal, no lock needed.
  if (!plain || plain.status !== "IN_PROGRESS" || plain.tabSwitchCount <= QUIZ_MAX_TAB_SWITCHES) {
    return snapshot(plain ?? undefined);
  }
  return inTx(async (tx) => healLocked(tx, await lockAttempt(tx, studentId, quizId)));
}
