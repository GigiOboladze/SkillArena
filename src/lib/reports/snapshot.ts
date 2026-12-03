// The immutable record of a submitted quiz attempt (QuizAttempt.submissionSnapshot).
//
// Written exactly once, in the same UPDATE that marks the attempt COMPLETED,
// from the very rows that were just graded. Questions and options keep their
// ids, text and order, so the student's report never depends on the live quiz
// rows, which lecturers may still edit or delete afterwards.
//
// `isCorrect` is stored because it is part of what was graded (and lets a
// future staff-side view explain a score); the STUDENT report never reads it -
// see toStudentAnswer in data.ts and the StudentQuizReport type.

export const SNAPSHOT_VERSION = 1;

export type QuizSubmissionSnapshot = {
  v: typeof SNAPSHOT_VERSION;
  title: string;
  questions: Array<{
    id: string;
    text: string;
    options: Array<{ id: string; text: string; isCorrect: boolean }>;
    /** The option id the student had selected at submission, or null. */
    selectedOptionId: string | null;
  }>;
};

type GradedQuestion = {
  id: string;
  text: string;
  options: Array<{ id: string; text: string; isCorrect: boolean }>;
};

export function buildQuizSubmissionSnapshot(
  title: string,
  questions: GradedQuestion[],
  selectedByQuestion: ReadonlyMap<string, string | null>,
): QuizSubmissionSnapshot {
  return {
    v: SNAPSHOT_VERSION,
    title,
    questions: questions.map((q) => {
      const selected = selectedByQuestion.get(q.id) ?? null;
      return {
        id: q.id,
        text: q.text,
        options: q.options.map((o) => ({ id: o.id, text: o.text, isCorrect: o.isCorrect })),
        // Only an id that really is one of this question's options counts.
        selectedOptionId: selected && q.options.some((o) => o.id === selected) ? selected : null,
      };
    }),
  };
}

function isString(x: unknown): x is string {
  return typeof x === "string";
}

/** Validates a stored snapshot; returns null for anything malformed (treated as "no snapshot"). */
export function parseQuizSubmissionSnapshot(value: unknown): QuizSubmissionSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.v !== SNAPSHOT_VERSION || !isString(v.title) || !Array.isArray(v.questions)) return null;
  for (const q of v.questions as unknown[]) {
    if (!q || typeof q !== "object") return null;
    const qq = q as Record<string, unknown>;
    if (!isString(qq.id) || !isString(qq.text) || !Array.isArray(qq.options)) return null;
    if (qq.selectedOptionId !== null && !isString(qq.selectedOptionId)) return null;
    for (const o of qq.options as unknown[]) {
      if (!o || typeof o !== "object") return null;
      const oo = o as Record<string, unknown>;
      if (!isString(oo.id) || !isString(oo.text) || typeof oo.isCorrect !== "boolean") return null;
    }
  }
  return value as QuizSubmissionSnapshot;
}
