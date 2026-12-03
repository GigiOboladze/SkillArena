// Academic Reports - unit + rendering checks (no database, no server).
//
//   npx tsx e2e/reports-unit.mjs [outDir]
//
// Without outDir the sample PDFs go to the OS temp folder (so the regression
// runner leaves the working tree untouched); pass a folder to keep them.
//
// Covers the pure parts of src/lib/reports (success-rate maths, filenames and
// Content-Disposition, snapshot validation, text normalization) and renders a
// representative sample of every report type - Georgian, English, code, long
// text, 1 to 120 questions - checking each is a real A4 PDF with embedded
// fonts, page numbers, selectable text and no student data in its metadata.
// All names and content are synthetic.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { successRate, hootQuestionSuccessRate } from "../src/lib/reports/statistics.ts";
import {
  filenamePart,
  lecturerQuizFilename,
  lecturerHootFilename,
  studentQuizFilename,
  studentHootFilename,
  contentDisposition,
} from "../src/lib/reports/filenames.ts";
import { optionLetter, normalizeReportText, formatReportDateTime, questionNumber } from "../src/lib/reports/formatting.ts";
import { buildQuizSubmissionSnapshot, parseQuizSubmissionSnapshot } from "../src/lib/reports/snapshot.ts";
import { renderReportPdf } from "../src/lib/reports/pdf/templates.ts";

const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(os.tmpdir(), "skillarena-report-samples");
fs.mkdirSync(outDir, { recursive: true });

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` -- ${detail}` : ""}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------
console.log("\n[statistics]");
check("17/20 = 85%", eq(successRate(17, 20), { kind: "rate", correct: 17, answered: 20, percent: 85 }));
check("0/20 = 0%", successRate(0, 20).percent === 0);
check("20/20 = 100%", successRate(20, 20).percent === 100);
check("1/3 = 33%", successRate(1, 3).percent === 33);
check("2/3 = 67%", successRate(2, 3).percent === 67);
check("0 responses = N/A (not 0%)", successRate(0, 0).kind === "no-responses");
check("199/200 never shows 100%", successRate(199, 200).percent === 99);
check("1/300 never shows 0%", successRate(1, 300).percent === 1);
check("NaN/Infinity never leak", successRate(NaN, 5).kind === "rate" ? false : true);
check("Infinity denominator -> N/A", successRate(1, Infinity).kind === "no-responses");
check("correct > answered is clamped", successRate(5, 3).percent === 100);

const t0 = new Date("2026-12-03T10:00:00Z");
const at = (s) => new Date(t0.getTime() + s * 1000);
const valid = new Set(["o1", "o2", "o3", "o4"]);
const rs = [
  { playerId: "p1", selectedOptionIds: ["o2"], isCorrect: true, answeredAt: at(3) },
  { playerId: "p1", selectedOptionIds: ["o1"], isCorrect: false, answeredAt: at(5) }, // duplicate - later one ignored
  { playerId: "p2", selectedOptionIds: ["o1"], isCorrect: false, answeredAt: at(4) },
  { playerId: "p3", selectedOptionIds: [], isCorrect: false, answeredAt: at(6) }, // no valid answer - excluded
  { playerId: "p4", selectedOptionIds: ["zz"], isCorrect: false, answeredAt: at(7) }, // foreign option id - excluded
  { playerId: "p5", selectedOptionIds: ["o2"], isCorrect: true, answeredAt: at(2) },
];
const hs = hootQuestionSuccessRate(rs, valid);
check("hoot: duplicates counted once (first wins)", hs.kind === "rate" && hs.answered === 3 && hs.correct === 2, JSON.stringify(hs));
check("hoot: 2 of 3 = 67%", hs.kind === "rate" && hs.percent === 67);
check("hoot: no responses = N/A", hootQuestionSuccessRate([], valid).kind === "no-responses");
check("hoot: only invalid responses = N/A", hootQuestionSuccessRate([rs[3], rs[4]], valid).kind === "no-responses");
check(
  "hoot: all correct = 100%",
  hootQuestionSuccessRate([rs[0], rs[5]], valid).percent === 100,
);

// ---------------------------------------------------------------------------
console.log("\n[filenames]");
check("plain title", lecturerQuizFilename("Introduction to CLI").unicode === "SkillArena_Quiz_Introduction-to-CLI.pdf");
check("path traversal stripped", !/[/\\.]{2}|\//.test(lecturerQuizFilename("../../etc/passwd").unicode.replace(/\.pdf$/, "")));
const injected = lecturerQuizFilename('Evil"\r\nX-Injected: 1;<script>');
check("header injection impossible", !/[\r\n";<>]/.test(injected.unicode + injected.ascii), injected.unicode);
const geo = studentQuizFilename("ბრძანების ხაზი", { firstName: "ნინო", lastName: "სატესტო" });
check("Georgian kept in UTF-8 name", geo.unicode === "SkillArena_Quiz_ბრძანების-ხაზი_ნინო-სატესტო.pdf", geo.unicode);
check("ASCII fallback transliterated", geo.ascii === "SkillArena_Quiz_brdzanebis-khazi_nino-satesto.pdf", geo.ascii);
const cd = contentDisposition(geo);
check("Content-Disposition has filename + filename*", /^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''[A-Za-z0-9%._~-]+$/.test(cd), cd);
check("empty title falls back", lecturerQuizFilename("!!!").unicode === "SkillArena_Quiz.pdf");
const hootName = lecturerHootFilename("Git Fundamentals", new Date("2026-12-03T14:05:00Z"));
check("hoot filename has local date+time", hootName.unicode === "SkillArena_HootArena_Git-Fundamentals_2026-12-03_1805.pdf", hootName.unicode);
check(
  "student hoot filename",
  studentHootFilename("Git Fundamentals", { firstName: "Example", lastName: "Student" }, new Date("2026-12-03T14:05:00Z")).unicode ===
    "SkillArena_HootArena_Git-Fundamentals_Example-Student_2026-12-03.pdf",
);
check("long title capped", [...filenamePart("x".repeat(500))].length <= 60);
check("no database ids in names", !/c[a-z0-9]{24}/.test(lecturerQuizFilename("Quiz").unicode));

// ---------------------------------------------------------------------------
console.log("\n[formatting]");
check("letters A..Z, AA", optionLetter(0) === "A" && optionLetter(3) === "D" && optionLetter(25) === "Z" && optionLetter(26) === "AA");
check("question numbers", questionNumber(1) === "01" && questionNumber(12) === "12" && questionNumber(120) === "120");
const code = 'if (a < b && c > d) { console.log("x\\n", `y`); } // C:\\Users\\test & <div class="a">';
check("code characters preserved", normalizeReportText(code) === code);
check("CRLF normalized, controls dropped", normalizeReportText("a\r\nb\u0000c\u0007") === "a\nbc");
check("Tbilisi local time", formatReportDateTime(new Date("2026-12-03T14:42:00Z")) === "03 December 2026, 18:42");

// ---------------------------------------------------------------------------
console.log("\n[snapshot]");
const questions = [
  { id: "q1", text: "Which command creates a directory?", options: [{ id: "a", text: "mkdir", isCorrect: true }, { id: "b", text: "rm", isCorrect: false }] },
  { id: "q2", text: "Unanswered?", options: [{ id: "c", text: "yes", isCorrect: true }, { id: "d", text: "no", isCorrect: false }] },
];
const snap = buildQuizSubmissionSnapshot("CLI", questions, new Map([["q1", "a"], ["q2", "zzz"]]));
check("snapshot keeps selection", snap.questions[0].selectedOptionId === "a");
check("snapshot rejects foreign option id", snap.questions[1].selectedOptionId === null);
check("snapshot round-trips through JSON", eq(parseQuizSubmissionSnapshot(JSON.parse(JSON.stringify(snap))), snap));
check("malformed snapshot -> null", parseQuizSubmissionSnapshot({ v: 1, title: 3, questions: [] }) === null);
check("legacy (null) snapshot -> null", parseQuizSubmissionSnapshot(null) === null);
check("future version -> null", parseQuizSubmissionSnapshot({ ...snap, v: 2 }) === null);

// ---------------------------------------------------------------------------
console.log("\n[pdf rendering]");

const LONG =
  "This is a deliberately long question used to check wrapping: a lecturer may paste a whole paragraph of context " +
  "before the actual question, including inline technical terms like `git rebase --interactive HEAD~3`, file paths such as " +
  "/usr/local/bin/node or C:\\Program Files\\nodejs\\node.exe, and a very long unbroken token " +
  "https://example.test/a/very/long/path/that/has/no/spaces/at/all/and/must/break/by/character/0123456789abcdefghijklmnopqrstuvwxyz " +
  "- which one of the following statements is correct?";

const opts = (list, correct) => list.map((text, i) => ({ letter: optionLetter(i), text, isCorrect: i === correct }));

const lecturerQuiz = {
  kind: "lecturer-quiz",
  title: "Introduction to Command Line Interface",
  subjectName: "Git",
  questions: [
    { number: 1, text: "Which command displays the current working directory?", options: opts(["cd", "pwd", "mkdir", "ls"], 1) },
    { number: 2, text: "Which command creates a new directory?", options: opts(["touch", "rm", "mkdir", "cp"], 2) },
    { number: 3, text: "რომელი ბრძანება აჩვენებს მიმდინარე დირექტორიის შიგთავსს?", options: opts(["pwd", "ls", "cd", "touch"], 1) },
    {
      number: 4,
      text: "What does this print?\n```\nconst a = [1, 2, 3];\nconsole.log(a.map((x) => x * 2).join(\"&\"));\n// <b>not HTML</b> \\ backslash { braces }\n```",
      options: opts(["2&4&6", "1&2&3", "[2,4,6]", "Error: map is not a function"], 0),
    },
    { number: 5, text: "Is `a ≤ b → λ(x)` valid Georgian+math mixing? ჰო თუ არა", options: opts(["True / ჭეშმარიტი", "False / მცდარი"], 0) },
    { number: 6, text: LONG, options: opts(["Only two options here", "The second one is the long correct answer, which itself wraps onto a second line because it keeps going and going for quite a while"], 1) },
  ],
};

const lecturerHoot = {
  kind: "lecturer-hoot",
  title: "HootArena — Introduction to CLI",
  session: { pin: "482913", completedAt: new Date("2026-12-03T14:05:00Z"), totalQuestions: 5, presentedQuestions: 4 },
  questions: [
    { number: 1, text: "Which command lists directory contents?", options: opts(["pwd", "mkdir", "ls", "touch"], 2), successRate: successRate(17, 20) },
    { number: 2, text: "What does the cd command do?", options: opts(["Creates a directory", "Changes the current directory", "Deletes a directory", "Copies a directory"], 1), successRate: successRate(13, 18) },
    { number: 3, text: "Select every command that changes files (multiple correct)", options: [
      { letter: "A", text: "rm", isCorrect: true }, { letter: "B", text: "ls", isCorrect: false }, { letter: "C", text: "touch", isCorrect: true }, { letter: "D", text: "pwd", isCorrect: false },
    ], successRate: successRate(0, 0) },
    { number: 4, text: "Git is a distributed version control system.", options: opts(["True", "False"], 0), successRate: successRate(20, 20) },
  ],
};

const student = { firstName: "Example", lastName: "Student", username: "example.student" };
const geoStudent = { firstName: "ნინო", lastName: "სატესტო", username: "nino.satesto" };

// Student questions: every option with the student's selection; status is
// "answered" iff something is selected (as data.ts builds them).
const sq = (number, text, options, picked = [], unanswered = "not-answered") => ({
  number,
  text,
  options: options.map((t, i) => ({ letter: "ABCDEFGH"[i], text: t, selected: picked.includes(i) })),
  status: picked.length ? "answered" : unanswered,
});

const studentQuiz = {
  kind: "student-quiz",
  title: "Introduction to Command Line Interface",
  student,
  submittedAt: new Date("2026-12-03T14:42:00Z"),
  reconstructed: false,
  questions: [
    sq(1, "Which command creates a directory?", ["mkdir", "rmdir", "touch", "cd"], [0]),
    sq(2, "Which command displays the current working directory?", ["ls", "pwd", "whoami", "cd"], [0]),
    sq(3, "What does the cd command do?", ["Creates a directory.", "Changes the current directory.", "Deletes a directory.", "Copies a directory."], [1]),
    sq(4, "Which file lists ignored paths?", [".gitignore", ".gitkeep", ".env", "README.md"]),
    sq(5, "What does this print?\n```\nconsole.log(\"<div>\" + 1 + 1);\n```", ["<div>11", "<div>2", "NaN", "TypeError"], [0]),
  ],
};

const studentQuizLegacy = { ...studentQuiz, student: geoStudent, title: "ბრძანების ხაზის ინტერფეისის შესავალი", reconstructed: true };

const studentHoot = {
  kind: "student-hoot",
  title: "Git Fundamentals",
  student: geoStudent,
  sessionDate: new Date("2026-12-03T14:05:00Z"),
  questions: [
    sq(1, "What does CLI stand for?", ["Command Line Interface", "Common Language Infrastructure", "Client Login Interface"], [0]),
    sq(2, "Which command creates a directory?", ["mkdir", "ls", "pwd", "rm"], [0]),
    sq(3, "Select every command that changes files", ["rm", "ls", "touch", "pwd"], [0, 2]),
    sq(4, "Which command displays the current working directory?", ["pwd", "ls", "cd", "echo"]),
    sq(5, "Which command lists directory contents?", ["ls", "pwd", "mkdir", "touch"], [], "not-presented"),
  ],
};

function manyQuestions(n) {
  return {
    kind: "lecturer-quiz",
    title: `Stress test — ${n} questions with mixed lengths (ქართული სათაური)`,
    subjectName: "JavaScript",
    questions: Array.from({ length: n }, (_, i) => ({
      number: i + 1,
      text: i % 7 === 3 ? LONG : i % 5 === 0 ? `კითხვა ${i + 1}: რომელი ოპერატორი ადარებს მნიშვნელობას და ტიპს?` : `Question ${i + 1}: which keyword declares a block-scoped constant?`,
      options: opts(i % 4 === 0 ? ["===", "==", "=", "!==", "<=>", "≡"] : ["let", "var", "const", "static"], i % 4 === 0 ? 0 : 2),
    })),
  };
}

function inspectPdf(buf) {
  const s = buf.toString("latin1");
  const pages = (s.match(/\/Type \/Page\b/g) || []).length;
  // Decompress content streams to look at the text-showing operators.
  let streams = "";
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endstream", start);
    if (end < 0) break;
    try {
      streams += zlib.inflateSync(buf.subarray(start, end)).toString("latin1");
    } catch {
      /* not deflated */
    }
  }
  return {
    isPdf: s.startsWith("%PDF-"),
    a4: /\/MediaBox \[0 0 595\.28 841\.89\]/.test(s),
    pages,
    georgianFont: /NotoSansGeorgian/.test(s),
    monoFont: /NotoSansMono/.test(s),
    toUnicode: /\/ToUnicode/.test(s),
    hasText: /\bTJ\b|\bTj\b/.test(streams),
    hasImage: /\/Subtype \/Image/.test(s),
    info: s.slice(0, 4000) + s.slice(-6000),
  };
}

const samples = [
  ["01_lecturer-quiz.pdf", lecturerQuiz],
  ["02_lecturer-hootarena-session.pdf", lecturerHoot],
  ["03_student-quiz-submission.pdf", studentQuiz],
  ["03b_student-quiz-submission_legacy-georgian.pdf", studentQuizLegacy],
  ["04_student-hootarena-submission.pdf", studentHoot],
  ["05_lecturer-quiz_1-question.pdf", { ...lecturerQuiz, questions: lecturerQuiz.questions.slice(0, 1) }],
  ["06_lecturer-quiz_120-questions.pdf", manyQuestions(120)],
];

for (const [file, report] of samples) {
  const started = performance.now();
  const buf = await renderReportPdf(report, new Date("2026-12-03T15:00:00Z"));
  const ms = performance.now() - started;
  fs.writeFileSync(path.join(outDir, file), buf);
  const info = inspectPdf(buf);
  console.log(`  ${file}: ${info.pages} page(s), ${(buf.length / 1024).toFixed(1)} KB, ${ms.toFixed(0)} ms`);
  check(`${file}: valid PDF`, info.isPdf);
  check(`${file}: A4 portrait`, info.a4);
  check(`${file}: embedded Noto fonts with ToUnicode (selectable text)`, info.georgianFont && info.toUnicode && info.hasText);
  check(`${file}: official logo image embedded`, info.hasImage);
  if (report.kind.startsWith("student")) {
    check(`${file}: no student name/username in metadata`, !info.info.includes(report.student.username) && !/Example Student/.test(info.info));
  }
}
const long = inspectPdf(fs.readFileSync(path.join(outDir, "06_lecturer-quiz_120-questions.pdf")));
check("120 questions paginate across many pages", long.pages >= 10, `${long.pages} pages`);
const one = inspectPdf(fs.readFileSync(path.join(outDir, "05_lecturer-quiz_1-question.pdf")));
check("1 question = exactly 1 page (no trailing blank page)", one.pages === 1, `${one.pages} pages`);

console.log(`\n${passed}/${passed + failed} checks passed (${failed} failed). Samples: ${outDir}`);
process.exit(failed ? 1 : 0);
