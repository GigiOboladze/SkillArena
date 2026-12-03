// Pure formatting helpers shared by the report loaders and the PDF templates.

/** School-local time, as everywhere else in SkillArena. */
export const REPORT_TIME_ZONE = "Asia/Tbilisi";

function parts(date: Date) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: REPORT_TIME_ZONE,
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** "03 December 2026" */
export function formatReportDate(date: Date): string {
  const p = parts(date);
  return `${p.day} ${p.month} ${p.year}`;
}

/** "03 December 2026, 18:42" */
export function formatReportDateTime(date: Date): string {
  const p = parts(date);
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** "2026-12-03" and "1842" for filenames. */
export function fileDateStamp(date: Date): { day: string; time: string } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(date)) p[x.type] = x.value;
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}${p.minute}` };
}

/** A, B, ..., Z, AA, AB, ... - never assumes four options. */
export function optionLetter(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** Two-digit question numbers for short documents, natural width beyond 99. */
export function questionNumber(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Normalizes stored text for printing without changing its meaning: unifies
 * line endings, expands tabs, drops NUL and other C0 control characters that
 * no font can draw. Everything else - angle brackets, braces, quotes,
 * ampersands, backslashes, Georgian - is kept exactly. Nothing is interpreted
 * as markup.
 */
export function normalizeReportText(text: string): string {
  return text
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+$/, "");
}

export function fullName(student: { firstName: string; lastName: string }): string {
  return `${student.firstName} ${student.lastName}`.trim();
}
