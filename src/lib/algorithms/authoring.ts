import "server-only";
import { prisma } from "@/lib/prisma";
import { ALGO_LIMITS } from "./constants";
import { structuralProblems } from "./rules";
import { gradeAgainst } from "./judge";
import { RunnerUnavailableError, unavailableMessage } from "./runner";
import type { VerdictKey } from "./constants";

/** The newest revision of a challenge - the one the Super Admin edits. */
export function latestRevision(challengeId: string) {
  return prisma.algorithmRevision.findFirst({ where: { challengeId }, orderBy: { number: "desc" } });
}

/**
 * Starts revision N+1 as an editable copy of a frozen (published) revision,
 * test cases included. The published revision stays exactly as it was, so
 * students keep being graded against it until the new one is published.
 */
export async function startNewRevision(challengeId: string) {
  return prisma.$transaction(async (tx) => {
    const latest = await tx.algorithmRevision.findFirst({
      where: { challengeId },
      orderBy: { number: "desc" },
      include: { testCases: { orderBy: { order: "asc" } } },
    });
    if (!latest || !latest.frozen) return latest;
    return tx.algorithmRevision.create({
      data: {
        challengeId,
        number: latest.number + 1,
        title: latest.title,
        description: latest.description,
        inputFormat: latest.inputFormat,
        outputFormat: latest.outputFormat,
        constraints: latest.constraints,
        difficulty: latest.difficulty,
        language: latest.language,
        starterCode: latest.starterCode,
        referenceSolution: latest.referenceSolution,
        timeLimitMs: latest.timeLimitMs,
        memoryLimitMb: latest.memoryLimitMb,
        testCases: {
          create: latest.testCases.map((c) => ({
            order: c.order,
            input: c.input,
            expectedOutput: c.expectedOutput,
            isHidden: c.isHidden,
            isEnabled: c.isEnabled,
            explanation: c.explanation,
            note: c.note,
          })),
        },
      },
    });
  });
}

export type ValidationCase = {
  ordinal: number;
  isHidden: boolean;
  verdict: VerdictKey;
  input: string;
  expected: string;
  actual: string;
  stderr: string;
  durationMs: number;
};
export type ValidationReport = { ok: boolean; problems: string[]; cases: ValidationCase[] };

/**
 * Full publish check for the latest revision: structural rules, then the
 * reference solution must pass EVERY enabled case in the real sandbox. If the
 * runner can't be reached the result is a failure - never a pretend pass.
 * On success the revision is stamped validatedAt (any later edit clears it).
 */
export async function validateLatestRevision(challengeId: string): Promise<ValidationReport> {
  const challenge = await prisma.algorithmChallenge.findUnique({
    where: { id: challengeId },
    select: { programId: true, subject: { select: { id: true, programId: true } }, targetGroups: { select: { group: { select: { subjectId: true } } } } },
  });
  const revision = await prisma.algorithmRevision.findFirst({
    where: { challengeId },
    orderBy: { number: "desc" },
    include: { testCases: { orderBy: { order: "asc" } } },
  });
  if (!challenge || !revision) return { ok: false, problems: ["Challenge not found."], cases: [] };

  const problems = structuralProblems(challenge, revision);
  const enabled = revision.testCases.filter((c) => c.isEnabled);
  if (!revision.referenceSolution.trim() || enabled.length === 0 || enabled.length > ALGO_LIMITS.maxTestCases) {
    return { ok: false, problems, cases: [] };
  }

  let cases: ValidationCase[] = [];
  try {
    const graded = await gradeAgainst(revision.referenceSolution, enabled, revision);
    cases = graded.map((g, i) => ({
      // Numbered as the editor shows them ("Test 3"), counting tests that are switched off too.
      ordinal: revision.testCases.indexOf(enabled[i]) + 1,
      isHidden: g.isHidden,
      verdict: g.verdict,
      input: enabled[i].input,
      expected: enabled[i].expectedOutput,
      actual: g.stdout,
      stderr: g.stderr,
      durationMs: g.durationMs,
    }));
    const failing = cases.filter((c) => c.verdict !== "PASSED");
    if (failing.some((c) => c.verdict === "INTERNAL_ERROR")) {
      problems.push("Code checking hit a temporary problem. Your draft is safe - please check again.");
    } else if (failing.length === 1) {
      problems.push(`Your solution produced a different result for Test ${failing[0].ordinal}. Fix the solution or that test's expected output.`);
    } else if (failing.length) {
      problems.push(`Your solution didn't pass ${failing.length} of ${cases.length} tests (Tests ${failing.map((c) => c.ordinal).join(", ")}). Fix the solution or those tests' expected outputs.`);
    }
  } catch (err) {
    const reason = err instanceof RunnerUnavailableError ? err.reason : "unreachable";
    console.error("algorithms: validation could not run", challengeId, reason, unavailableMessage(reason));
    problems.push("Code checking is temporarily unavailable. Your draft is safe, but publishing requires a successful check.");
  }

  const ok = problems.length === 0;
  await prisma.algorithmRevision.update({ where: { id: revision.id }, data: { validatedAt: ok ? new Date() : null } });
  return { ok, problems, cases };
}
