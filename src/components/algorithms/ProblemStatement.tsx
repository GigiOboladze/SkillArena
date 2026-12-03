import { SafeText } from "./SafeText";
import { DifficultyPill } from "./Badges";
import type { DifficultyKey } from "@/lib/algorithms/constants";

/**
 * The problem as a student sees it. Only ever given public data: the
 * statement and the PUBLIC test cases (as worked examples). Used by the
 * student workspace and by the Super Admin's "Preview as student".
 */
export function ProblemStatement({
  title,
  difficulty,
  subjectName,
  description,
  inputFormat,
  outputFormat,
  constraints,
  examples,
  timeLimitMs,
  memoryLimitMb,
  headingLevel = 2,
}: {
  title: string;
  difficulty: DifficultyKey;
  subjectName: string | null;
  description: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string;
  examples: { input: string; expectedOutput: string; explanation: string }[];
  timeLimitMs: number;
  memoryLimitMb: number;
  headingLevel?: 1 | 2;
}) {
  const H = headingLevel === 1 ? "h1" : "h2";
  return (
    <article className="sa-al-panel sa-al-ws-problem" aria-label="Problem">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <DifficultyPill value={difficulty} />
          <span className="sa-al-pill">JavaScript</span>
          {subjectName && <span className="sa-al-pill">{subjectName}</span>}
        </div>
        <H className="mt-2 text-xl font-black text-rahoot-ink" style={{ overflowWrap: "anywhere" }}>{title}</H>
        <p className="sa-al-muted mt-1 text-xs">
          Time limit {timeLimitMs / 1000}s · Memory {memoryLimitMb} MB · Read input from stdin, print with console.log
        </p>
      </div>
      <SafeText text={description} />
      {inputFormat.trim() && (
        <section>
          <p className="sa-al-section-label">Input format</p>
          <SafeText text={inputFormat} />
        </section>
      )}
      {outputFormat.trim() && (
        <section>
          <p className="sa-al-section-label">Output format</p>
          <SafeText text={outputFormat} />
        </section>
      )}
      {constraints.trim() && (
        <section>
          <p className="sa-al-section-label">Constraints</p>
          <SafeText text={constraints} />
        </section>
      )}
      {examples.map((ex, i) => (
        <section key={i}>
          <p className="sa-al-section-label">Example {i + 1}</p>
          <div className="sa-al-result-body" style={{ padding: 0 }}>
            <div className="sa-al-io"><span>Input</span><pre>{ex.input}</pre></div>
            <div className="sa-al-io"><span>Output</span><pre>{ex.expectedOutput}</pre></div>
          </div>
          {ex.explanation.trim() && <SafeText text={ex.explanation} className="mt-2 text-sm" />}
        </section>
      ))}
    </article>
  );
}
