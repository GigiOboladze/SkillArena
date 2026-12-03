// Unit tests for the Algorithms grading rules (pure functions, no server/DB).
// Run: npx tsx e2e/algorithms-unit.mjs
import { normalizeOutput, outputsMatch, firstDifferingLine } from "../src/lib/algorithms/compare.ts";
import { verdictFor, aggregateStatus, clip } from "../src/lib/algorithms/grading.ts";
import { structuralProblems } from "../src/lib/algorithms/rules.ts";

const results = [];
function check(name, cond, detail = "") {
  results.push({ name, pass: !!cond });
  console.log(`${cond ? "PASS" : "FAIL"}: ${name}${cond ? "" : ` - ${detail}`}`);
}

// ---- output comparison policy ----
check("identical output matches", outputsMatch("Passed\n", "Passed"));
check("CRLF and LF are equivalent", outputsMatch("a\r\nb\r\n", "a\nb"));
check("lone CR line endings are equivalent", outputsMatch("a\rb", "a\nb"));
check("trailing spaces/tabs at line ends are ignored", outputsMatch("1 2 3   \n4\t\n", "1 2 3\n4"));
check("extra trailing blank lines are ignored", outputsMatch("42\n\n\n", "42"));
check("case matters (Passed != passed)", !outputsMatch("passed", "Passed"));
check("internal whitespace matters (10 20 != 10  20)", !outputsMatch("10  20", "10 20"));
check("leading whitespace matters", !outputsMatch(" 5", "5"));
check("line order matters", !outputsMatch("a\nb", "b\na"));
check("blank line in the middle matters", !outputsMatch("a\n\nb", "a\nb"));
check("numbers are compared as text (1.0 != 1)", !outputsMatch("1.0", "1"));
check("empty output only matches an empty expectation", outputsMatch("", "\n") && !outputsMatch("", "0"));
check("normalizeOutput result", normalizeOutput("x \r\ny\t\r\n\r\n") === "x\ny");
check("firstDifferingLine finds line 2", firstDifferingLine("a\nB\nc", "a\nb\nc") === 2);
check("firstDifferingLine null on match", firstDifferingLine("a \n", "a") === null);
check("firstDifferingLine flags missing lines", firstDifferingLine("a", "a\nb") === 2);

// ---- verdicts ----
const ex = (o) => ({ status: "exited", exitCode: 0, stdout: "", stderr: "", durationMs: 5, ...o });
check("exit 0 + matching output -> PASSED", verdictFor(ex({ stdout: "3\n" }), "3") === "PASSED");
check("exit 0 + different output -> WRONG_ANSWER", verdictFor(ex({ stdout: "4\n" }), "3") === "WRONG_ANSWER");
check("exit 0 + empty output -> WRONG_ANSWER", verdictFor(ex({ stdout: "" }), "3") === "WRONG_ANSWER");
check("nonzero exit -> RUNTIME_ERROR even if output matches", verdictFor(ex({ exitCode: 1, stdout: "3" }), "3") === "RUNTIME_ERROR");
check("timeout -> TIME_LIMIT_EXCEEDED", verdictFor(ex({ status: "timeout", exitCode: 137 }), "3") === "TIME_LIMIT_EXCEEDED");
check("memory -> MEMORY_LIMIT_EXCEEDED", verdictFor(ex({ status: "memory" }), "3") === "MEMORY_LIMIT_EXCEEDED");
check("output_limit -> OUTPUT_LIMIT_EXCEEDED", verdictFor(ex({ status: "output_limit" }), "3") === "OUTPUT_LIMIT_EXCEEDED");
check("runner internal failure -> INTERNAL_ERROR (not wrong answer)", verdictFor(ex({ status: "internal", exitCode: null }), "3") === "INTERNAL_ERROR");
check("unknown runner status -> INTERNAL_ERROR", verdictFor(ex({ status: "weird" }), "3") === "INTERNAL_ERROR");

// ---- aggregation ----
check("all passed -> ACCEPTED", aggregateStatus(["PASSED", "PASSED"]) === "ACCEPTED");
check("some passed -> PARTIALLY_PASSED", aggregateStatus(["PASSED", "WRONG_ANSWER"]) === "PARTIALLY_PASSED");
check("none passed -> first failing verdict", aggregateStatus(["TIME_LIMIT_EXCEEDED", "WRONG_ANSWER"]) === "TIME_LIMIT_EXCEEDED");
check("any internal error -> INTERNAL_ERROR even with passes", aggregateStatus(["PASSED", "INTERNAL_ERROR", "PASSED"]) === "INTERNAL_ERROR");
check("no cases -> INTERNAL_ERROR (never a fake accept)", aggregateStatus([]) === "INTERNAL_ERROR");
check("clip keeps short text and truncates long text", clip("abc", 5) === "abc" && clip("abcdefgh", 3).startsWith("abc\n"));

// ---- publish rules ----
const goodChallenge = { programId: "p1", subject: { id: "s1", programId: "p1" }, targetGroups: [{ group: { subjectId: "s1" } }] };
const goodRevision = {
  title: "Max", description: "Find the max.", referenceSolution: "console.log(1)", timeLimitMs: 2000, memoryLimitMb: 128,
  testCases: [{ input: "1", expectedOutput: "1", isHidden: false, isEnabled: true }, { input: "2", expectedOutput: "2", isHidden: true, isEnabled: true }],
};
check("a complete challenge has no structural problems", structuralProblems(goodChallenge, goodRevision).length === 0, structuralProblems(goodChallenge, goodRevision).join("; "));
const probs = (c, r) => structuralProblems({ ...goodChallenge, ...c }, { ...goodRevision, ...r }).join(" | ");
check("missing title is reported", /title/i.test(probs({}, { title: " " })));
check("missing description is reported", /describe the problem/i.test(probs({}, { description: "" })));
check("missing subject is reported", /subject/i.test(probs({ subject: null }, {})));
check("subject from another program is reported", /program/i.test(probs({ subject: { id: "s1", programId: "p2" } }, {})));
check("no target groups is reported", /group of students/i.test(probs({ targetGroups: [] }, {})));
check("group from another subject is reported", /aren't part of the subject/i.test(probs({ targetGroups: [{ group: { subjectId: "s9" } }] }, {})));
check("no visible case is reported", /visible test/i.test(probs({}, { testCases: [{ input: "", expectedOutput: "1", isHidden: true, isEnabled: true }] })));
check("no hidden case is reported", /hidden test/i.test(probs({}, { testCases: [{ input: "", expectedOutput: "1", isHidden: false, isEnabled: true }] })));
check("disabled cases don't count", /visible test/i.test(probs({}, { testCases: [{ input: "", expectedOutput: "1", isHidden: false, isEnabled: false }, goodRevision.testCases[1]] })));
check("empty expected output is reported", /expected output/i.test(probs({}, { testCases: [{ input: "", expectedOutput: " ", isHidden: false, isEnabled: true }, goodRevision.testCases[1]] })));
check("missing reference solution is reported", /solution/i.test(probs({}, { referenceSolution: "" })));
check("out-of-range time limit is reported", /time limit/i.test(probs({}, { timeLimitMs: 50 })));
check("out-of-range memory limit is reported", /memory limit/i.test(probs({}, { memoryLimitMb: 4096 })));

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
