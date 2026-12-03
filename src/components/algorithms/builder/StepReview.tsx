"use client";

import Link from "next/link";
import { useState } from "react";
import { DIFFICULTY_LABELS, type ChallengeStatusKey, type VerdictKey } from "@/lib/algorithms/constants";
import type { BuilderCase, BuilderFieldKey, BuilderFields, CheckResult } from "@/lib/algorithms/builder-types";
import { CodeEditor } from "../CodeEditor";
import { ProblemStatement } from "../ProblemStatement";
import type { StepIndex } from "./ChallengeBuilder";

type Props = {
  id: string;
  fields: BuilderFields;
  cases: BuilderCase[];
  programName: string;
  subjectName: string | null;
  groupNames: string[];
  audienceOk: boolean;
  readOnly: boolean;
  setField: <K extends BuilderFieldKey>(key: K, value: BuilderFields[K]) => void;
  validatedAt: string | null;
  check: CheckResult | null;
  checking: boolean;
  onCheck: () => void;
  executionConfigured: boolean;
  status: ChallengeStatusKey;
  frozen: boolean;
  liveCopy: boolean;
  publishedIsLatest: boolean;
  publishing: boolean;
  publishError: { message: string; problems?: string[] } | null;
  justPublished: boolean;
  onPublish: () => void;
  goTo: (step: StepIndex) => void;
};

/** What each check result means, in plain words. */
const VERDICT_TEXT: Record<VerdictKey, { label: string; sentence: (n: number) => string }> = {
  PASSED: { label: "Correct", sentence: (n) => `Test ${n} passed.` },
  WRONG_ANSWER: { label: "Different result", sentence: (n) => `Test ${n} returned a different result.` },
  RUNTIME_ERROR: { label: "Crashed", sentence: (n) => `Your solution crashed on Test ${n}.` },
  TIME_LIMIT_EXCEEDED: { label: "Too slow", sentence: (n) => `Your solution took too long on Test ${n}.` },
  MEMORY_LIMIT_EXCEEDED: { label: "Too much memory", sentence: (n) => `Your solution used too much memory on Test ${n}.` },
  OUTPUT_LIMIT_EXCEEDED: { label: "Printed too much", sentence: (n) => `Your solution printed too much on Test ${n}.` },
  INTERNAL_ERROR: { label: "Couldn't check", sentence: (n) => `Test ${n} couldn't be checked - please try again.` },
};

/** Step 3: summary, the one-click check, and publishing. */
export function StepReview(p: Props) {
  const { fields, cases } = p;
  const [showStudentView, setShowStudentView] = useState(false);
  const enabled = cases.filter((c) => c.isEnabled);
  const visible = enabled.filter((c) => !c.isHidden);
  const hidden = enabled.filter((c) => c.isHidden);
  const missingOutput = cases.findIndex((c) => c.isEnabled && !c.expectedOutput.trim());

  const checklist: { ok: boolean; text: string; fix?: StepIndex }[] = [
    { ok: !!fields.title.trim() && !!fields.description.trim(), text: "Title and problem description", fix: 0 },
    { ok: p.audienceOk, text: "Subject and at least one group", fix: 0 },
    { ok: visible.length > 0 && hidden.length > 0, text: "At least one visible test and one hidden test", fix: 1 },
    { ok: enabled.length > 0 && missingOutput < 0, text: missingOutput >= 0 ? `Expected output for every test (Test ${missingOutput + 1} is empty)` : "Expected output for every test", fix: 1 },
    { ok: !!fields.referenceSolution.trim(), text: "A correct solution (below)" },
    { ok: !!p.validatedAt, text: "Challenge checked successfully" },
  ];
  const ready = checklist.every((c) => c.ok);
  const republish = p.frozen && p.status === "DRAFT" && p.publishedIsLatest; // unpublished, unchanged
  const live = p.frozen && p.status === "PUBLISHED";

  // ---------------- check summary ----------------
  const results = p.check?.cases ?? [];
  const passed = results.filter((c) => c.verdict === "PASSED").length;
  const firstFail = results.find((c) => c.verdict !== "PASSED");

  return (
    <div className="sa-al-b-stack">
      {p.justPublished && live && (
        <div className="sa-al-b-success" role="status">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor" /><path d="m7.5 12.3 3 3 6-6.3" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div>
            <strong>Published!</strong> Students in {p.groupNames.length ? p.groupNames.join(", ") : "the chosen groups"} can now solve it.
            <div className="sa-al-b-success-links">
              <Link href={`/admin/algorithms/${p.id}/preview`} target="_blank">See it as a student</Link>
              <Link href="/admin/algorithms">Back to all challenges</Link>
            </div>
          </div>
        </div>
      )}

      <div className="sa-al-b-grid2 is-top">
        {/* ---------------- summary ---------------- */}
        <section className="sa-al-b-card" aria-labelledby="b-summary">
          <h2 id="b-summary" className="sa-al-b-card-title">Summary</h2>
          <dl className="sa-al-b-summary">
            <dt>Title</dt>
            <dd>{fields.title.trim() || <em>Not set</em>}</dd>
            <dt>Difficulty</dt>
            <dd>{DIFFICULTY_LABELS[fields.difficulty]}</dd>
            <dt>Program</dt>
            <dd>{p.programName || <em>Not set</em>}</dd>
            <dt>Subject</dt>
            <dd>{p.subjectName ?? <em>Not set</em>}</dd>
            <dt>Groups</dt>
            <dd>{p.groupNames.length ? p.groupNames.join(", ") : <em>None chosen</em>}</dd>
            <dt>Tests</dt>
            <dd>
              {visible.length} visible · {hidden.length} hidden
            </dd>
            <dt>Language</dt>
            <dd>JavaScript (Node.js)</dd>
          </dl>
        </section>

        {/* ---------------- readiness ---------------- */}
        <section className="sa-al-b-card" aria-labelledby="b-ready">
          <h2 id="b-ready" className="sa-al-b-card-title">{live ? "Live" : "Ready to publish?"}</h2>
          {live ? (
            <p className="sa-al-b-hint">This challenge is live. To change it, click &ldquo;Edit challenge&rdquo; at the top. Students keep this version until you publish the changes.</p>
          ) : (
            <ul className="sa-al-b-checklist">
              {checklist.map((c) => (
                <li key={c.text} className={c.ok ? "is-ok" : ""}>
                  <span className="sa-al-b-tick" aria-hidden="true">
                    {c.ok ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg> : null}
                  </span>
                  <span>
                    {c.text}
                    <span className="sr-only">{c.ok ? " - done" : " - to do"}</span>
                  </span>
                  {!c.ok && c.fix !== undefined && (
                    <button type="button" className="sa-al-b-linkbtn" onClick={() => p.goTo(c.fix!)}>
                      Fix
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* ---------------- check your challenge ---------------- */}
      <section className="sa-al-b-card" aria-labelledby="b-check">
        <h2 id="b-check" className="sa-al-b-card-title">Check your challenge</h2>
        <p className="sa-al-b-sub">
          Provide a correct JavaScript solution so SkillArena can verify that all test cases produce the expected results. Students never see it.
        </p>
        <CodeEditor value={fields.referenceSolution} onChange={(v) => p.setField("referenceSolution", v)} readOnly={p.readOnly} height={280} ariaLabel="Your correct solution" />
        {!p.readOnly && (
          <div className="sa-al-b-check-row">
            <button type="button" className="sa-al-btn" onClick={p.onCheck} disabled={p.checking || !p.executionConfigured || !fields.referenceSolution.trim()}>
              {p.checking ? <span className="sa-al-spinner" aria-hidden /> : null}
              {p.checking ? "Checking…" : "Check challenge"}
            </button>
            {!p.check && p.validatedAt && <span className="sa-al-pill is-ok">Checked - all tests pass</span>}
            {!p.check && !p.validatedAt && fields.referenceSolution.trim() && p.executionConfigured && <span className="sa-al-b-hint">Not checked since the last change.</span>}
          </div>
        )}
        {!p.executionConfigured && (
          <p className="sa-al-notice is-warn">Code checking isn&apos;t connected on this server, so challenges can&apos;t be checked or published here yet. Your draft is saved.</p>
        )}

        {p.check && (
          <div className="sa-al-b-results" aria-live="polite">
            {p.check.ok ? (
              <p className="sa-al-notice is-ok">All {results.length} tests passed. Your challenge is ready to publish.</p>
            ) : (
              <div className="sa-al-notice is-bad">
                <div>
                  <strong>
                    {results.length > 0 ? `${passed} of ${results.length} tests passed.` : "The challenge couldn't be checked yet."}
                    {firstFail ? ` ${VERDICT_TEXT[firstFail.verdict].sentence(firstFail.ordinal)}` : ""}
                  </strong>
                  {(() => {
                    // With per-test results below, the summary line already says what failed.
                    const rest = results.length > 0 ? p.check.problems.filter((m) => !m.startsWith("Your solution")) : p.check.problems;
                    return (
                      <ul>
                        {results.length > 0 && firstFail && firstFail.verdict !== "INTERNAL_ERROR" && <li>Fix your solution, or the expected output of the tests marked below.</li>}
                        {rest.map((m) => (
                          <li key={m}>{m}</li>
                        ))}
                      </ul>
                    );
                  })()}
                </div>
              </div>
            )}
            {results.length > 0 && (
              <div className="sa-al-b-result-list">
                {results.map((c) => (
                  <details key={c.ordinal} className={`sa-al-b-result${c.verdict === "PASSED" ? " is-ok" : " is-bad"}`} open={c.verdict !== "PASSED"}>
                    <summary>
                      <span className="sa-al-b-result-name">Test {c.ordinal}</span>
                      <span className={`sa-al-pill ${c.isHidden ? "" : "is-violet"}`}>{c.isHidden ? "Hidden" : "Visible"}</span>
                      <span className={`sa-al-pill ${c.verdict === "PASSED" ? "is-ok" : "is-bad"}`}>{VERDICT_TEXT[c.verdict].label}</span>
                    </summary>
                    {c.verdict !== "PASSED" && (
                      <div className="sa-al-b-diff">
                        <div className="sa-al-io"><span>Input</span><pre>{c.input || " "}</pre></div>
                        <div className="sa-al-io"><span>Expected output</span><pre>{c.expected || " "}</pre></div>
                        <div className="sa-al-io"><span>Your solution printed</span><pre>{c.actual || " "}</pre></div>
                        {c.stderr && <div className="sa-al-io is-wide"><span>Error</span><pre className="is-err">{c.stderr}</pre></div>}
                      </div>
                    )}
                  </details>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ---------------- publish ---------------- */}
      {p.status !== "ARCHIVED" && !live && (
        <section className="sa-al-b-publish" aria-labelledby="b-publish">
          <div>
            <h2 id="b-publish">{p.liveCopy ? "Publish your changes" : republish ? "Publish again" : "Publish challenge"}</h2>
            <p>
              {republish
                ? "This version was published before and hasn't changed, so it can go live again right away."
                : ready
                  ? "Everything is checked. Publishing makes the challenge available to the chosen groups."
                  : "Complete the checklist above to publish. Your draft is saved automatically."}
            </p>
          </div>
          <button
            type="button"
            className="sa-al-btn is-primary sa-al-b-publish-btn"
            onClick={p.onPublish}
            disabled={p.publishing || (!republish && (!ready || !p.executionConfigured))}
          >
            {p.publishing ? <span className="sa-al-spinner" aria-hidden /> : null}
            {p.publishing ? "Publishing…" : p.liveCopy ? "Publish changes" : republish ? "Publish again" : "Publish challenge"}
          </button>
          {p.publishError && (
            <div className="sa-al-notice is-bad sa-al-b-publish-error" role="alert">
              <div>
                <strong>{p.publishError.message}</strong>
                {p.publishError.problems && p.publishError.problems.length > 0 && (
                  <ul>
                    {p.publishError.problems.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ---------------- student view ---------------- */}
      <details className="sa-al-b-disclosure" onToggle={(e) => setShowStudentView((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <span><strong>Student view</strong></span>
          <small>How the problem looks to students (hidden tests and your solution are never shown).</small>
        </summary>
        <div className="sa-al-b-disclosure-body">
          {showStudentView && (
            <ProblemStatement
              title={fields.title || "Untitled challenge"}
              difficulty={fields.difficulty}
              subjectName={p.subjectName}
              description={fields.description}
              inputFormat={fields.inputFormat}
              outputFormat={fields.outputFormat}
              constraints={fields.constraints}
              examples={visible.map((c) => ({ input: c.input, expectedOutput: c.expectedOutput, explanation: c.explanation }))}
              timeLimitMs={fields.timeLimitMs}
              memoryLimitMb={fields.memoryLimitMb}
            />
          )}
        </div>
      </details>
    </div>
  );
}
