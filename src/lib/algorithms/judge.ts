import "server-only";
import { prisma } from "@/lib/prisma";
import { ALGO_LIMITS, type SubmissionStatusKey, type VerdictKey } from "./constants";
import { aggregateStatus, clip, verdictFor, type RunnerCaseResult } from "./grading";
import { executeBatch, RunnerUnavailableError, unavailableMessage } from "./runner";

/**
 * Grading orchestration. Bounded concurrency inside this process: at most
 * MAX_JOBS runner batches in flight and MAX_QUEUED waiting; beyond that the
 * caller gets a clear "busy" answer instead of piling up work. (The runner
 * applies its own, independent limit per container.)
 */
const MAX_JOBS = Math.max(1, Number(process.env.ALGO_MAX_CONCURRENT_JOBS || 3));
const MAX_QUEUED = Math.max(0, Number(process.env.ALGO_MAX_QUEUED_JOBS || 30));
let running = 0;
const queue: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_JOBS) {
    if (queue.length >= MAX_QUEUED) throw new RunnerUnavailableError("busy");
    await new Promise<void>((resolve) => queue.push(resolve));
  } else {
    running++;
  }
  try {
    return await fn();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}

export type GradableCase = { id: string; input: string; expectedOutput: string; isHidden: boolean };
export type GradedCase = {
  testCaseId: string;
  ordinal: number;
  isHidden: boolean;
  verdict: VerdictKey;
  durationMs: number;
  stdout: string;
  stderr: string;
};

/** Executes `source` against every case through the runner and grades each one. */
export async function gradeAgainst(
  source: string,
  cases: GradableCase[],
  limits: { timeLimitMs: number; memoryLimitMb: number }
): Promise<GradedCase[]> {
  const raw: RunnerCaseResult[] = await withSlot(() =>
    executeBatch({ source, stdins: cases.map((c) => c.input), ...limits })
  );
  return cases.map((c, i) => ({
    testCaseId: c.id,
    ordinal: i + 1,
    isHidden: c.isHidden,
    verdict: verdictFor(raw[i], c.expectedOutput),
    durationMs: raw[i].durationMs,
    stdout: clip(raw[i].stdout, ALGO_LIMITS.storedOutputChars),
    stderr: clip(raw[i].stderr, ALGO_LIMITS.storedErrorChars),
  }));
}

/**
 * Grades an already-created QUEUED submission against the test cases of the
 * revision it was created for (never whatever is current now). Every outcome
 * - including runner failure - ends in a terminal, persisted state.
 */
export async function gradeSubmission(submissionId: string): Promise<void> {
  const claimed = await prisma.algorithmSubmission.updateMany({
    where: { id: submissionId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  if (claimed.count === 0) return; // someone else already took it (idempotency)

  const submission = await prisma.algorithmSubmission.findUniqueOrThrow({
    where: { id: submissionId },
    select: {
      sourceCode: true,
      revision: {
        select: {
          timeLimitMs: true,
          memoryLimitMb: true,
          testCases: { where: { isEnabled: true }, orderBy: { order: "asc" }, select: { id: true, input: true, expectedOutput: true, isHidden: true } },
        },
      },
    },
  });
  const cases = submission.revision.testCases;
  const started = Date.now();
  try {
    const graded = await gradeAgainst(submission.sourceCode, cases, submission.revision);
    const status = aggregateStatus(graded.map((g) => g.verdict));
    await prisma.$transaction([
      prisma.algorithmSubmissionResult.createMany({
        data: graded.map((g) => ({
          submissionId,
          testCaseId: g.testCaseId,
          ordinal: g.ordinal,
          isHidden: g.isHidden,
          verdict: g.verdict,
          durationMs: g.durationMs,
          actualOutput: g.stdout,
          errorOutput: g.stderr || null,
        })),
      }),
      prisma.algorithmSubmission.update({
        where: { id: submissionId },
        data: {
          status,
          passedCount: graded.filter((g) => g.verdict === "PASSED").length,
          totalCount: graded.length,
          durationMs: Date.now() - started,
          finishedAt: new Date(),
          message: status === "INTERNAL_ERROR" ? "The grader had a problem running your code. This attempt doesn't count - please submit again." : null,
        },
      }),
    ]);
  } catch (err) {
    const reason = err instanceof RunnerUnavailableError ? err.reason : "unreachable";
    if (!(err instanceof RunnerUnavailableError)) console.error("algorithms: grading failed", submissionId, err);
    await prisma.algorithmSubmission.update({
      where: { id: submissionId },
      data: { status: "INTERNAL_ERROR", totalCount: cases.length, finishedAt: new Date(), message: `${unavailableMessage(reason)} This attempt doesn't count against you.` },
    });
  }
}

/**
 * A submission left QUEUED/RUNNING (e.g. the server restarted mid-grading) is
 * closed as a grading error after a few minutes rather than spinning forever.
 */
const STALE_AFTER_MS = 3 * 60 * 1000;
export async function recoverStaleSubmissions(): Promise<void> {
  await prisma.algorithmSubmission.updateMany({
    where: { status: { in: ["QUEUED", "RUNNING"] }, createdAt: { lt: new Date(Date.now() - STALE_AFTER_MS) } },
    data: { status: "INTERNAL_ERROR", finishedAt: new Date(), message: "Grading was interrupted. This attempt doesn't count - please submit again." },
  });
}

export const TERMINAL_STATUSES: SubmissionStatusKey[] = [
  "ACCEPTED",
  "PARTIALLY_PASSED",
  "WRONG_ANSWER",
  "RUNTIME_ERROR",
  "TIME_LIMIT_EXCEEDED",
  "MEMORY_LIMIT_EXCEEDED",
  "OUTPUT_LIMIT_EXCEEDED",
  "INTERNAL_ERROR",
];
