// Pure grading logic: turns raw runner results into verdicts and a submission
// status. No I/O - unit-tested in e2e/algorithms-unit.mjs.
import { outputsMatch } from "./compare";
import type { SubmissionStatusKey, VerdictKey } from "./constants";

/** What the sandbox runner reports for one execution (see runner/server.mjs). */
export type RunnerCaseResult = {
  status: "exited" | "timeout" | "memory" | "output_limit" | "internal";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
};

/** Verdict for one test case. The expected output never leaves the server. */
export function verdictFor(result: RunnerCaseResult, expectedOutput: string): VerdictKey {
  switch (result.status) {
    case "internal":
      return "INTERNAL_ERROR";
    case "timeout":
      return "TIME_LIMIT_EXCEEDED";
    case "memory":
      return "MEMORY_LIMIT_EXCEEDED";
    case "output_limit":
      return "OUTPUT_LIMIT_EXCEEDED";
    case "exited":
      if (result.exitCode !== 0) return "RUNTIME_ERROR";
      return outputsMatch(result.stdout, expectedOutput) ? "PASSED" : "WRONG_ANSWER";
    default:
      return "INTERNAL_ERROR";
  }
}

/**
 * Overall submission status from its per-case verdicts (in case order):
 *   - any grading-infrastructure failure  -> INTERNAL_ERROR (never blamed on the student)
 *   - every case passed                   -> ACCEPTED
 *   - some passed                         -> PARTIALLY_PASSED
 *   - none passed                         -> the first failing case's verdict
 */
export function aggregateStatus(verdicts: VerdictKey[]): SubmissionStatusKey {
  if (verdicts.length === 0) return "INTERNAL_ERROR";
  if (verdicts.includes("INTERNAL_ERROR")) return "INTERNAL_ERROR";
  const passed = verdicts.filter((v) => v === "PASSED").length;
  if (passed === verdicts.length) return "ACCEPTED";
  if (passed > 0) return "PARTIALLY_PASSED";
  return verdicts.find((v) => v !== "PASSED") as SubmissionStatusKey;
}

/** Clip stored/displayed program output so one noisy program can't bloat the database or the page. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… (truncated)` : text;
}
