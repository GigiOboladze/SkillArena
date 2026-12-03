// Pure publish rules - no I/O, unit-tested in e2e/algorithms-unit.mjs.
import { ALGO_LIMITS } from "./constants";

export type ChallengeForChecks = {
  programId: string;
  subject: { id: string; programId: string } | null;
  targetGroups: { group: { subjectId: string } }[];
};
export type RevisionForChecks = {
  title: string;
  description: string;
  referenceSolution: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  testCases: { input: string; expectedOutput: string; isHidden: boolean; isEnabled: boolean }[];
};

/** Everything that must be true before a challenge can be published (except the reference run). */
export function structuralProblems(challenge: ChallengeForChecks, revision: RevisionForChecks): string[] {
  const p: string[] = [];
  if (!revision.title.trim()) p.push("Give your challenge a title.");
  if (!revision.description.trim()) p.push("Describe the problem students need to solve.");
  if (!challenge.subject) p.push("Choose the subject this challenge belongs to.");
  else if (challenge.subject.programId !== challenge.programId) p.push("The chosen subject isn't part of this program - pick the subject again.");
  if (challenge.targetGroups.length === 0) p.push("Choose at least one group of students who should receive this challenge.");
  else if (challenge.subject && challenge.targetGroups.some((t) => t.group.subjectId !== challenge.subject!.id)) {
    p.push("Some chosen groups aren't part of the subject - pick the groups again.");
  }
  const enabled = revision.testCases.filter((c) => c.isEnabled);
  const hasVisible = enabled.some((c) => !c.isHidden);
  const hasHidden = enabled.some((c) => c.isHidden);
  if (!hasVisible || !hasHidden) p.push("Add at least one visible test and one hidden test.");
  if (enabled.length > ALGO_LIMITS.maxTestCases) p.push(`Use at most ${ALGO_LIMITS.maxTestCases} tests.`);
  const missing = enabled.findIndex((c) => !c.expectedOutput.trim());
  if (missing >= 0) p.push(`Fill in the expected output of every test (Test ${revision.testCases.indexOf(enabled[missing]) + 1} is empty).`);
  if (!revision.referenceSolution.trim()) p.push("Add a correct solution under \u201cCheck your challenge\u201d so SkillArena can verify your tests.");
  const t = ALGO_LIMITS.timeLimitMs;
  const m = ALGO_LIMITS.memoryLimitMb;
  if (revision.timeLimitMs < t.min || revision.timeLimitMs > t.max) p.push(`The time limit (Advanced settings) must be between ${t.min / 1000} and ${t.max / 1000} seconds.`);
  if (revision.memoryLimitMb < m.min || revision.memoryLimitMb > m.max) p.push(`The memory limit (Advanced settings) must be between ${m.min} and ${m.max} MB.`);
  return p;
}
