"use server";

import { prisma } from "@/lib/prisma";
import { getCurrentStudent } from "@/lib/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { getStudentChallenge } from "@/lib/algorithms/access";
import { ALGO_LIMITS, type SubmissionStatusKey, type VerdictKey } from "@/lib/algorithms/constants";
import { firstDifferingLine } from "@/lib/algorithms/compare";
import { gradeAgainst, gradeSubmission, recoverStaleSubmissions } from "@/lib/algorithms/judge";
import { isExecutionConfigured, RunnerUnavailableError, unavailableMessage } from "@/lib/algorithms/runner";

/**
 * Student-side Algorithms actions. Every one re-derives the student from the
 * session and re-checks that the challenge is published and targeted at
 * them (getStudentChallenge) - ids from the client are never trusted.
 * Hidden test data never appears in anything returned from here.
 */

export type PublicCaseResult = {
  ordinal: number;
  input: string;
  expected: string;
  actual: string;
  stderr: string;
  verdict: VerdictKey;
  durationMs: number;
  firstDiffLine: number | null;
};
export type RunResult = { ok: true; cases: PublicCaseResult[] } | { ok: false; error: string };

export type SubmissionView = {
  id: string;
  createdAt: string;
  revisionNumber: number;
  status: SubmissionStatusKey;
  passedCount: number;
  totalCount: number;
  durationMs: number | null;
  message: string | null;
  sourceCode?: string;
  /** Public cases carry their data; hidden cases only an ordinal and a verdict. */
  cases?: Array<{ ordinal: number; isHidden: boolean; verdict: VerdictKey; input?: string; expected?: string; actual?: string; stderr?: string }>;
};
export type SubmitResult = { ok: true; submission: SubmissionView } | { ok: false; error: string };

async function requireStudentChallenge(challengeId: string) {
  const student = await getCurrentStudent();
  if (!student) return { error: "Your session has ended - please sign in again." } as const;
  const challenge = await getStudentChallenge(student, challengeId);
  if (!challenge?.publishedRevision) return { error: "This challenge isn't available to you (it may have been unpublished)." } as const;
  return { student, challenge, revision: challenge.publishedRevision } as const;
}

function validateCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  if (!code.trim()) return null;
  if (Buffer.byteLength(code, "utf8") > ALGO_LIMITS.sourceBytes) return null;
  return code.replace(/\u0000/g, "");
}

// ---------------------------------------------------------------------------
/** Run Code: public test cases only, nothing stored, nothing graded officially. */
export async function runAlgorithmCode(challengeId: string, code: string): Promise<RunResult> {
  const ctx = await requireStudentChallenge(String(challengeId));
  if ("error" in ctx) return { ok: false, error: ctx.error as string };
  const source = validateCode(code);
  if (!source) return { ok: false, error: "Write some code first (max 64 KB)." };
  if (!isExecutionConfigured()) return { ok: false, error: unavailableMessage("not_configured") };
  if (!checkRateLimit(`algo:run:${ctx.student.id}`, 12, 60_000)) return { ok: false, error: "You're running code very quickly - wait a few seconds and try again." };

  const cases = ctx.revision.testCases; // public + enabled only (see getStudentChallenge)
  if (cases.length === 0) return { ok: false, error: "This challenge has no public examples to run against - use Submit." };
  try {
    const graded = await gradeAgainst(source, cases.map((c) => ({ ...c, isHidden: false })), ctx.revision);
    return {
      ok: true,
      cases: graded.map((g, i) => ({
        ordinal: g.ordinal,
        input: cases[i].input,
        expected: cases[i].expectedOutput,
        actual: g.stdout,
        stderr: g.stderr,
        verdict: g.verdict,
        durationMs: g.durationMs,
        firstDiffLine: g.verdict === "WRONG_ANSWER" ? firstDifferingLine(g.stdout, cases[i].expectedOutput) : null,
      })),
    };
  } catch (err) {
    return { ok: false, error: unavailableMessage(err instanceof RunnerUnavailableError ? err.reason : "unreachable") };
  }
}

// ---------------------------------------------------------------------------
/**
 * Submit: an official, recorded attempt against every enabled test case of
 * the published revision. `idempotencyKey` is generated per click by the
 * client; repeating it (double click, retry after a dropped connection)
 * returns the same submission instead of grading twice. Never awards points.
 */
export async function submitAlgorithmCode(challengeId: string, code: string, idempotencyKey: string): Promise<SubmitResult> {
  const ctx = await requireStudentChallenge(String(challengeId));
  if ("error" in ctx) return { ok: false, error: ctx.error as string };
  const source = validateCode(code);
  if (!source) return { ok: false, error: "Write some code first (max 64 KB)." };
  const key = String(idempotencyKey || "").slice(0, 64);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) return { ok: false, error: "Please reload the page and try again." };

  const existing = await prisma.algorithmSubmission.findUnique({ where: { studentId_idempotencyKey: { studentId: ctx.student.id, idempotencyKey: key } }, select: { id: true } });
  if (!existing) {
    if (!isExecutionConfigured()) return { ok: false, error: unavailableMessage("not_configured") };
    if (!checkRateLimit(`algo:submit:${ctx.student.id}`, 6, 60_000)) return { ok: false, error: "That's a lot of submissions in a minute - wait a little and submit again." };
    const total = ctx.revision._count.testCases;
    let created: { id: string } | null = null;
    try {
      created = await prisma.algorithmSubmission.create({
        data: { studentId: ctx.student.id, challengeId: ctx.challenge.id, revisionId: ctx.revision.id, sourceCode: source, idempotencyKey: key, totalCount: total },
        select: { id: true },
      });
    } catch (err) {
      if ((err as { code?: string })?.code !== "P2002") throw err; // a concurrent identical click won - fall through to it
    }
    if (created) await gradeSubmission(created.id);
  }

  const view = await loadOwnSubmission(ctx.student.id, undefined, key);
  if (!view) return { ok: false, error: "Something went wrong saving your submission. Please try again." };
  return { ok: true, submission: view };
}

// ---------------------------------------------------------------------------
/** A student's own submission, with hidden-case data stripped. */
async function loadOwnSubmission(studentId: string, submissionId?: string, idempotencyKey?: string): Promise<SubmissionView | null> {
  const s = await prisma.algorithmSubmission.findFirst({
    where: { studentId, ...(submissionId ? { id: submissionId } : { idempotencyKey }) },
    select: {
      id: true, createdAt: true, status: true, passedCount: true, totalCount: true, durationMs: true, message: true, sourceCode: true,
      revision: { select: { number: true } },
      results: {
        orderBy: { ordinal: "asc" },
        select: { ordinal: true, isHidden: true, verdict: true, actualOutput: true, errorOutput: true, testCase: { select: { input: true, expectedOutput: true } } },
      },
    },
  });
  if (!s) return null;
  return {
    id: s.id,
    createdAt: s.createdAt.toISOString(),
    revisionNumber: s.revision.number,
    status: s.status,
    passedCount: s.passedCount,
    totalCount: s.totalCount,
    durationMs: s.durationMs,
    message: s.message,
    sourceCode: s.sourceCode,
    cases: s.results.map((r) =>
      r.isHidden
        ? { ordinal: r.ordinal, isHidden: true, verdict: r.verdict }
        : {
            ordinal: r.ordinal,
            isHidden: false,
            verdict: r.verdict,
            input: r.testCase?.input ?? "",
            expected: r.testCase?.expectedOutput ?? "",
            actual: r.actualOutput ?? "",
            stderr: r.errorOutput ?? "",
          }
    ),
  };
}

/** Full detail of one of the caller's OWN submissions (any other id is simply not found). */
export async function getMyAlgorithmSubmission(submissionId: string): Promise<SubmissionView | null> {
  const student = await getCurrentStudent();
  if (!student) return null;
  return loadOwnSubmission(student.id, String(submissionId));
}

/** The caller's submission history for a challenge, newest first, paginated. */
export async function listMyAlgorithmSubmissions(challengeId: string, page = 1): Promise<{ items: SubmissionView[]; hasMore: boolean }> {
  const student = await getCurrentStudent();
  if (!student) return { items: [], hasMore: false };
  await recoverStaleSubmissions();
  const take = 20;
  const rows = await prisma.algorithmSubmission.findMany({
    where: { studentId: student.id, challengeId: String(challengeId) },
    orderBy: { createdAt: "desc" },
    skip: (Math.max(1, Number(page) || 1) - 1) * take,
    take: take + 1,
    select: { id: true, createdAt: true, status: true, passedCount: true, totalCount: true, durationMs: true, message: true, revision: { select: { number: true } } },
  });
  return {
    hasMore: rows.length > take,
    items: rows.slice(0, take).map((s) => ({
      id: s.id, createdAt: s.createdAt.toISOString(), revisionNumber: s.revision.number, status: s.status,
      passedCount: s.passedCount, totalCount: s.totalCount, durationMs: s.durationMs, message: s.message,
    })),
  };
}

// ---------------------------------------------------------------------------
/**
 * Autosave. `seq` is a client-side increasing number (ms timestamp): the
 * save only lands if it's newer than what's stored, so a slow, stale request
 * can never overwrite newer code from another tab or a later keystroke.
 */
export async function saveAlgorithmDraft(challengeId: string, code: string, seq: number): Promise<{ ok: boolean; savedSeq?: number; stale?: boolean }> {
  const ctx = await requireStudentChallenge(String(challengeId));
  if ("error" in ctx) return { ok: false };
  if (typeof code !== "string" || Buffer.byteLength(code, "utf8") > ALGO_LIMITS.sourceBytes) return { ok: false };
  const n = Math.floor(Number(seq));
  if (!Number.isFinite(n) || n <= 0 || n > Date.now() + 60_000) return { ok: false };
  if (!checkRateLimit(`algo:draft:${ctx.student.id}`, 60, 60_000)) return { ok: false };
  const clientSeq = BigInt(n);
  const clean = code.replace(/\u0000/g, "");

  // Insert if absent; otherwise update only when strictly newer.
  const updated = await prisma.algorithmDraft.updateMany({
    where: { studentId: ctx.student.id, challengeId: ctx.challenge.id, clientSeq: { lt: clientSeq } },
    data: { code: clean, clientSeq, revisionId: ctx.revision.id },
  });
  if (updated.count === 0) {
    try {
      await prisma.algorithmDraft.create({ data: { studentId: ctx.student.id, challengeId: ctx.challenge.id, revisionId: ctx.revision.id, code: clean, clientSeq } });
    } catch (err) {
      if ((err as { code?: string })?.code !== "P2002") throw err;
      return { ok: true, stale: true }; // a newer save already exists
    }
  }
  return { ok: true, savedSeq: n };
}
