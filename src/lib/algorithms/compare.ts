// Output comparison - the one rule that decides whether a test case passes.
// Pure functions, no dependencies, used identically for Run, Submit and the
// Super Admin's reference-solution validation.
//
// Policy (documented in docs/skillarena-technical-documentation/ALGORITHMS.md):
//   1. CRLF / CR line endings are treated as LF.
//   2. Trailing spaces and tabs at the end of each line are ignored.
//   3. Extra blank lines at the very end of the output are ignored.
//   Everything else is significant: case, line order, leading whitespace,
//   blank lines in the middle, and spacing BETWEEN values ("10 20" is not
//   "10  20"). Numbers are compared as text - "1.0" is not "1".

/** Canonical form of a program's output (or an expected output) for comparison. */
export function normalizeOutput(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/** True when the actual output matches the expected output under the policy above. */
export function outputsMatch(actual: string, expected: string): boolean {
  return normalizeOutput(actual) === normalizeOutput(expected);
}

/**
 * First line where two outputs differ (1-based), for friendlier feedback on
 * PUBLIC cases only - never computed for hidden ones. Null when they match.
 */
export function firstDifferingLine(actual: string, expected: string): number | null {
  const a = normalizeOutput(actual).split("\n");
  const e = normalizeOutput(expected).split("\n");
  const n = Math.max(a.length, e.length);
  for (let i = 0; i < n; i++) if (a[i] !== e[i]) return i + 1;
  return null;
}
