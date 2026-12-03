// Shared, client-safe constants for the Algorithms (coding challenges) module.
// No server-only imports here: client components use the labels too.

/** Hard limits that protect the runner and the database. */
export const ALGO_LIMITS = {
  sourceBytes: 64 * 1024, // student/reference program
  caseInputBytes: 64 * 1024,
  caseExpectedBytes: 64 * 1024,
  maxTestCases: 50,
  outputLimitBytes: 64 * 1024, // stdout per test case
  storedOutputChars: 4000, // what we keep / show of a program's output
  storedErrorChars: 2000,
  titleChars: 120,
  textChars: 20_000, // description / formats / constraints
  timeLimitMs: { min: 500, max: 10_000, default: 2000 },
  memoryLimitMb: { min: 32, max: 512, default: 128 },
} as const;

export const DIFFICULTY_LABELS = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" } as const;
export type DifficultyKey = keyof typeof DIFFICULTY_LABELS;

export const LANGUAGE_LABELS = { JAVASCRIPT: "JavaScript" } as const;

export const STATUS_LABELS = { DRAFT: "Draft", PUBLISHED: "Published", ARCHIVED: "Archived" } as const;
export type ChallengeStatusKey = keyof typeof STATUS_LABELS;

export const SUBMISSION_STATUS_LABELS = {
  QUEUED: "Queued",
  RUNNING: "Running",
  ACCEPTED: "Accepted",
  PARTIALLY_PASSED: "Partially passed",
  WRONG_ANSWER: "Wrong answer",
  RUNTIME_ERROR: "Runtime error",
  TIME_LIMIT_EXCEEDED: "Time limit exceeded",
  MEMORY_LIMIT_EXCEEDED: "Memory limit exceeded",
  OUTPUT_LIMIT_EXCEEDED: "Output limit exceeded",
  INTERNAL_ERROR: "Grading error",
} as const;
export type SubmissionStatusKey = keyof typeof SUBMISSION_STATUS_LABELS;

export const VERDICT_LABELS = {
  PASSED: "Passed",
  WRONG_ANSWER: "Wrong answer",
  RUNTIME_ERROR: "Runtime error",
  TIME_LIMIT_EXCEEDED: "Time limit exceeded",
  MEMORY_LIMIT_EXCEEDED: "Memory limit exceeded",
  OUTPUT_LIMIT_EXCEEDED: "Output limit exceeded",
  INTERNAL_ERROR: "Grading error",
} as const;
export type VerdictKey = keyof typeof VERDICT_LABELS;

/** Student-facing progress on a challenge (derived from their submissions). */
export const PROGRESS_LABELS = {
  NOT_STARTED: "Not started",
  ATTEMPTED: "Attempted",
  PARTIAL: "Partially passed",
  SOLVED: "Solved",
} as const;
export type ProgressKey = keyof typeof PROGRESS_LABELS;

export const DEFAULT_STARTER_CODE = `const fs = require("fs");
const input = fs.readFileSync(0, "utf8").trim();

// Write your solution below
`;
