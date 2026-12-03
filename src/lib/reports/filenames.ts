// Download filenames for Academic Reports.
//
// Built only from the report's own title / student name / date - never from
// request input and never containing a database id. Every name is reduced to
// letters, digits, "-" and "_" (Unicode letters allowed), so there is nothing
// that could traverse a path or break out of the Content-Disposition header.
import { fileDateStamp } from "./formatting";

const MAX_PART = 60;

// Georgian Mkhedruli -> Latin (national romanization), used only for the
// ASCII fallback filename that very old clients see. The PDF itself always
// prints names exactly as stored.
const GEORGIAN_LATIN: Record<string, string> = {
  ა: "a", ბ: "b", გ: "g", დ: "d", ე: "e", ვ: "v", ზ: "z", თ: "t", ი: "i", კ: "k", ლ: "l", მ: "m", ნ: "n",
  ო: "o", პ: "p", ჟ: "zh", რ: "r", ს: "s", ტ: "t", უ: "u", ფ: "p", ქ: "k", ღ: "gh", ყ: "q", შ: "sh", ჩ: "ch",
  ც: "ts", ძ: "dz", წ: "ts", ჭ: "ch", ხ: "kh", ჯ: "j", ჰ: "h",
};

/** "Introduction to CLI!" -> "Introduction-to-CLI" (Unicode letters kept). */
export function filenamePart(input: string): string {
  const cleaned = input
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return [...cleaned].slice(0, MAX_PART).join("").replace(/-$/, "");
}

function asciiPart(part: string): string {
  return [...part]
    .map((ch) => GEORGIAN_LATIN[ch] ?? ch)
    .join("")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export type ReportFilename = { unicode: string; ascii: string };

function build(parts: string[]): ReportFilename {
  const unicodeParts = parts.map(filenamePart).filter(Boolean);
  const asciiParts = unicodeParts.map(asciiPart).filter(Boolean);
  const unicode = `${unicodeParts.join("_") || "SkillArena_Report"}.pdf`;
  const ascii = `${asciiParts.join("_") || "SkillArena_Report"}.pdf`;
  return { unicode, ascii };
}

export function lecturerQuizFilename(title: string): ReportFilename {
  return build(["SkillArena", "Quiz", title]);
}

export function lecturerHootFilename(title: string, completedAt: Date): ReportFilename {
  const d = fileDateStamp(completedAt);
  return build(["SkillArena", "HootArena", title, d.day, d.time]);
}

export function studentQuizFilename(title: string, student: { firstName: string; lastName: string }): ReportFilename {
  return build(["SkillArena", "Quiz", title, `${student.firstName} ${student.lastName}`]);
}

export function studentHootFilename(title: string, student: { firstName: string; lastName: string }, sessionDate: Date): ReportFilename {
  return build(["SkillArena", "HootArena", title, `${student.firstName} ${student.lastName}`, fileDateStamp(sessionDate).day]);
}

/**
 * RFC 6266 / RFC 5987 header: an ASCII `filename` for old clients plus a
 * UTF-8 `filename*` that every current browser prefers.
 */
export function contentDisposition(name: ReportFilename): string {
  const encoded = encodeURIComponent(name.unicode).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${name.ascii}"; filename*=UTF-8''${encoded}`;
}
