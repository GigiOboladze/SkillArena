// Types shared by the Challenge Builder (client) and its server actions.
// Client-safe: no server imports.
import type { DifficultyKey, VerdictKey } from "./constants";

/** Revision fields the builder edits (everything except test cases). */
export type BuilderFields = {
  title: string;
  description: string;
  difficulty: DifficultyKey;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  starterCode: string;
  referenceSolution: string;
  timeLimitMs: number;
  memoryLimitMb: number;
};
export type BuilderFieldKey = keyof BuilderFields;

export type BuilderCase = {
  /** Stable client key: the case id for saved cases, "new-…" until the first save. */
  key: string;
  id: string | null;
  input: string;
  expectedOutput: string;
  isHidden: boolean;
  isEnabled: boolean;
  explanation: string;
  note: string;
};

export type BuilderAudience = { programId: string; subjectId: string | null; groupIds: string[] };

/**
 * One autosave = only what changed since the last successful save.
 * `base` is the version the client last saw; a different server version means
 * someone else changed the challenge (another tab/admin) and nothing is written.
 */
export type DraftPatch = {
  base: string;
  fields?: Partial<BuilderFields>;
  audience?: BuilderAudience;
  cases?: {
    upsert: BuilderCase[];
    remove: string[]; // ids
    order: string[]; // keys, in display order
  };
};

export type SaveResult =
  | { ok: true; version: string; created: Record<string, string>; validationCleared: boolean }
  | { ok: false; code: "conflict" | "frozen" | "invalid" | "forbidden" | "notfound"; message: string };

export type CheckCase = {
  ordinal: number;
  isHidden: boolean;
  verdict: VerdictKey;
  input: string;
  expected: string;
  actual: string;
  stderr: string;
  durationMs: number;
};
export type CheckResult = { ok: boolean; problems: string[]; cases: CheckCase[]; validatedAt: string | null };

export type PublishResult = { ok: true; version: string } | { ok: false; message: string; problems?: string[] };

export type EditResult = { ok: true } | { ok: false; message: string };
