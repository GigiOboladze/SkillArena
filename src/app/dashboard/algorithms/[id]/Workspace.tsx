"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { CodeEditor } from "@/components/algorithms/CodeEditor";
import { SubmissionStatusPill, VerdictPill } from "@/components/algorithms/Badges";
import { SUBMISSION_STATUS_LABELS } from "@/lib/algorithms/constants";
import {
  getMyAlgorithmSubmission,
  listMyAlgorithmSubmissions,
  runAlgorithmCode,
  saveAlgorithmDraft,
  submitAlgorithmCode,
  type PublicCaseResult,
  type SubmissionView,
} from "../actions";

type Props = {
  challengeId: string;
  problem: ReactNode;
  starterCode: string;
  initialCode: string;
  examples: { input: string; expectedOutput: string }[];
  totalCases: number;
  executionAvailable: boolean;
};

type SaveState = "saved" | "dirty" | "saving" | "error";
type OutTab = "examples" | "results" | "submissions";
type Output =
  | { kind: "none" }
  | { kind: "running"; label: string }
  | { kind: "run"; cases: PublicCaseResult[] }
  | { kind: "submission"; submission: SubmissionView }
  | { kind: "error"; message: string };

const PENDING: SubmissionView["status"][] = ["QUEUED", "RUNNING"];

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function Workspace({ challengeId, problem, starterCode, initialCode, examples, totalCases, executionAvailable }: Props) {
  const [code, setCode] = useState(initialCode);
  const [save, setSave] = useState<SaveState>("saved");
  const [output, setOutput] = useState<Output>({ kind: "none" });
  const [outTab, setOutTab] = useState<OutTab>("examples");
  const [mobileTab, setMobileTab] = useState<"problem" | "code" | "results">("problem");
  const [history, setHistory] = useState<SubmissionView[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<"run" | "submit" | null>(null);
  const [, startTransition] = useTransition();
  const latestCode = useRef(initialCode);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef(initialCode);

  // ---- autosave (debounced; newer-wins on the server via the seq number) ----
  const flushSave = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const value = latestCode.current;
    if (value === lastSaved.current) return setSave("saved");
    setSave("saving");
    try {
      const res = await saveAlgorithmDraft(challengeId, value, Date.now());
      if (res.ok) {
        lastSaved.current = value;
        setSave(latestCode.current === value ? "saved" : "dirty");
      } else setSave("error");
    } catch {
      setSave("error");
    }
  }, [challengeId]);

  const onCodeChange = (v: string) => {
    setCode(v);
    latestCode.current = v;
    setSave("dirty");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flushSave(), 1200);
  };

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (latestCode.current !== lastSaved.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // ---- history ----
  const loadHistory = useCallback(
    (page = 1) => {
      startTransition(async () => {
        const res = await listMyAlgorithmSubmissions(challengeId, page);
        setHistory((h) => (page === 1 ? res.items : [...(h ?? []), ...res.items]));
        setHasMore(res.hasMore);
        setHistoryPage(page);
      });
    },
    [challengeId]
  );
  useEffect(() => {
    if (outTab === "submissions" && history === null) loadHistory(1);
  }, [outTab, history, loadHistory]);

  // A submission still being graded (e.g. a retried click joined an in-flight one): poll until it's done.
  useEffect(() => {
    if (output.kind !== "submission" || !PENDING.includes(output.submission.status)) return;
    const id = output.submission.id;
    const t = setTimeout(async () => {
      const fresh = await getMyAlgorithmSubmission(id);
      if (fresh) setOutput({ kind: "submission", submission: fresh });
    }, 1500);
    return () => clearTimeout(t);
  }, [output]);

  const showResults = () => {
    setOutTab("results");
    setMobileTab("results");
  };

  async function onRun() {
    if (busy) return;
    setBusy("run");
    showResults();
    setOutput({ kind: "running", label: `Running ${examples.length} public test${examples.length === 1 ? "" : "s"}…` });
    void flushSave();
    try {
      const res = await runAlgorithmCode(challengeId, latestCode.current);
      setOutput(res.ok ? { kind: "run", cases: res.cases } : { kind: "error", message: res.error });
    } catch {
      setOutput({ kind: "error", message: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  }

  async function onSubmit() {
    if (busy) return;
    setBusy("submit");
    showResults();
    setOutput({ kind: "running", label: `Submitting… checking ${totalCases} test case${totalCases === 1 ? "" : "s"}` });
    void flushSave();
    const key = newKey();
    try {
      let res = await submitAlgorithmCode(challengeId, latestCode.current, key);
      if (!res.ok && /reach|connection/i.test(res.error)) res = await submitAlgorithmCode(challengeId, latestCode.current, key); // same key: never graded twice
      if (res.ok) {
        setOutput({ kind: "submission", submission: res.submission });
        setHistory(null); // refresh on next open
      } else setOutput({ kind: "error", message: res.error });
    } catch {
      setOutput({ kind: "error", message: "Couldn't reach the server. If you submitted, check Submissions in a moment." });
    } finally {
      setBusy(null);
    }
  }

  function onReset() {
    if (code !== starterCode && !window.confirm("Replace your code with the starter code? Your current code will be lost.")) return;
    onCodeChange(starterCode);
  }

  async function openSubmission(id: string) {
    setSelected(id);
    const s = await getMyAlgorithmSubmission(id);
    if (s) setOutput({ kind: "submission", submission: s });
  }

  const saveLabel = { saved: "All changes saved", dirty: "Unsaved changes", saving: "Saving…", error: "Couldn't save - check your connection" }[save];

  return (
    <div className="sa-al-ws" data-tab={mobileTab}>
      <div className="sa-al-mtabs" role="tablist" aria-label="Workspace">
        {(["problem", "code", "results"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={mobileTab === t} onClick={() => setMobileTab(t)}>
            {t === "problem" ? "Problem" : t === "code" ? "Code" : "Results"}
          </button>
        ))}
      </div>

      {!executionAvailable && (
        <p className="sa-al-notice is-warn" role="status">
          Code execution is unavailable on this server right now, so Run and Submit are disabled. You can still read the problem and write code - it&apos;s saved
          automatically.
        </p>
      )}

      <div className="sa-al-ws-grid">
        {problem}

        <div className="sa-al-ws-code">
          <div className="sa-al-panel sa-al-ws-code-editor" style={{ padding: "0.9rem" }}>
            <div className="sa-al-toolbar" style={{ marginBottom: "0.75rem" }}>
              <span className={`sa-al-save ${save === "error" ? "is-error" : ""}`} aria-live="polite">
                {save === "saving" && <span className="sa-al-spinner" aria-hidden />}
                {saveLabel}
              </span>
              <button type="button" className="sa-al-btn is-ghost is-sm" onClick={onReset}>
                Reset to starter code
              </button>
            </div>
            <CodeEditor value={code} onChange={onCodeChange} height="min(60vh, 520px)" ariaLabel="Your solution" />
            <div className="sa-al-toolbar" style={{ marginTop: "0.75rem" }}>
              <span className="sa-al-muted text-xs">Read input with fs.readFileSync(0, &quot;utf8&quot;) · print with console.log</span>
              <div className="sa-al-actions">
                <button type="button" className="sa-al-btn" onClick={onRun} disabled={!!busy || !executionAvailable}>
                  {busy === "run" ? <span className="sa-al-spinner" aria-hidden /> : <PlayIcon />}
                  Run code
                </button>
                <button type="button" className="sa-al-btn is-primary" onClick={onSubmit} disabled={!!busy || !executionAvailable}>
                  {busy === "submit" ? <span className="sa-al-spinner" aria-hidden /> : <SendIcon />}
                  Submit
                </button>
              </div>
            </div>
          </div>

          <div className="sa-al-panel sa-al-ws-out">
            <div className="sa-al-out-tabs" role="tablist" aria-label="Output">
              {(["examples", "results", "submissions"] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={outTab === t} onClick={() => setOutTab(t)}>
                  {t === "examples" ? "Test cases" : t === "results" ? "Results" : "Submissions"}
                </button>
              ))}
            </div>

            {outTab === "examples" && (
              <div className="sa-al-results">
                <p className="sa-al-muted text-sm">
                  “Run code” checks these {examples.length} public case{examples.length === 1 ? "" : "s"}. “Submit” grades all {totalCases}, including hidden ones.
                </p>
                {examples.map((ex, i) => (
                  <div key={i} className="sa-al-result">
                    <div className="sa-al-result-head">Case {i + 1}</div>
                    <div className="sa-al-result-body">
                      <div className="sa-al-io"><span>Input</span><pre>{ex.input}</pre></div>
                      <div className="sa-al-io"><span>Expected output</span><pre>{ex.expectedOutput}</pre></div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {outTab === "results" && <Results output={output} />}

            {outTab === "submissions" && (
              <div className="sa-al-history">
                {history === null ? (
                  <p className="sa-al-muted text-sm">Loading…</p>
                ) : history.length === 0 ? (
                  <p className="sa-al-muted text-sm">No submissions yet. Submit when your code passes the examples.</p>
                ) : (
                  <>
                    {history.map((s) => (
                      <button key={s.id} type="button" aria-pressed={selected === s.id} onClick={() => { void openSubmission(s.id); showResults(); }}>
                        <SubmissionStatusPill value={s.status} />
                        <strong>{s.passedCount}/{s.totalCount}</strong>
                        <span className="sa-al-muted">rev {s.revisionNumber}</span>
                        <span className="sa-al-time">{when(s.createdAt)}</span>
                      </button>
                    ))}
                    {hasMore && (
                      <button type="button" className="sa-al-btn is-sm" onClick={() => loadHistory(historyPage + 1)}>
                        Load older
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {outTab === "results" && output.kind === "submission" && output.submission.sourceCode !== undefined && output.submission.sourceCode !== code && (
              <div className="sa-al-actions mt-3">
                <button
                  type="button"
                  className="sa-al-btn is-sm"
                  onClick={() => {
                    if (window.confirm("Load the code from this submission into the editor? Your current code will be replaced.")) onCodeChange(output.submission.sourceCode!);
                  }}
                >
                  Load this submission&apos;s code
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Results({ output }: { output: Output }) {
  if (output.kind === "none") return <p className="sa-al-muted text-sm">Run your code to test it against the public examples, or submit it for grading.</p>;
  if (output.kind === "running")
    return (
      <p className="sa-al-summary" aria-live="polite">
        <span className="sa-al-spinner" aria-hidden />
        <strong>{output.label}</strong>
      </p>
    );
  if (output.kind === "error") return <p className="sa-al-notice is-bad" role="alert">{output.message}</p>;

  if (output.kind === "run") {
    const passed = output.cases.filter((c) => c.verdict === "PASSED").length;
    const all = passed === output.cases.length;
    return (
      <div aria-live="polite">
        <div className={`sa-al-summary ${all ? "is-ok" : "is-bad"}`}>
          <strong>{passed} of {output.cases.length} public tests passed</strong>
          <span className="sa-al-muted text-sm">This was a practice run - nothing was recorded.</span>
        </div>
        <div className="sa-al-results">{output.cases.map((c) => <CaseCard key={c.ordinal} c={c} />)}</div>
      </div>
    );
  }

  const s = output.submission;
  const pending = PENDING.includes(s.status);
  const ok = s.status === "ACCEPTED";
  const internal = s.status === "INTERNAL_ERROR";
  return (
    <div aria-live="polite">
      <div className={`sa-al-summary ${ok ? "is-ok" : internal || pending ? "" : "is-bad"}`}>
        {pending && <span className="sa-al-spinner" aria-hidden />}
        <SubmissionStatusPill value={s.status} />
        <strong>{pending ? `${SUBMISSION_STATUS_LABELS[s.status]}…` : `${s.passedCount} of ${s.totalCount} tests passed`}</strong>
        {s.durationMs != null && !pending && <span className="sa-al-muted text-sm">{s.durationMs} ms</span>}
      </div>
      {s.message && <p className="sa-al-notice mb-3">{s.message}</p>}
      {ok && <p className="sa-al-notice is-ok mb-3">Solved! Every test case passed.</p>}
      {s.cases && s.cases.length > 0 && (
        <>
          {s.cases.some((c) => c.isHidden) && (
            <div className="mb-3">
              <p className="sa-al-section-label">Hidden tests</p>
              <div className="sa-al-hidden-grid">
                {s.cases.filter((c) => c.isHidden).map((c) => (
                  <span key={c.ordinal} className={`sa-al-pill ${c.verdict === "PASSED" ? "is-ok" : c.verdict === "INTERNAL_ERROR" ? "" : "is-bad"}`} title={c.verdict}>
                    #{c.ordinal} {c.verdict === "PASSED" ? "✓" : "✗"} {c.verdict === "PASSED" ? "" : c.verdict.replace(/_/g, " ").toLowerCase()}
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="sa-al-results">
            {s.cases.filter((c) => !c.isHidden).map((c) => (
              <CaseCard
                key={c.ordinal}
                c={{ ordinal: c.ordinal, input: c.input ?? "", expected: c.expected ?? "", actual: c.actual ?? "", stderr: c.stderr ?? "", verdict: c.verdict, durationMs: 0, firstDiffLine: null }}
                label="Public test"
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CaseCard({ c, label = "Test" }: { c: PublicCaseResult; label?: string }) {
  return (
    <details className="sa-al-result" open={c.verdict !== "PASSED"}>
      <summary className="sa-al-result-head">
        {label} {c.ordinal}
        <VerdictPill value={c.verdict} />
        {c.firstDiffLine && <span className="sa-al-muted text-xs">first difference on line {c.firstDiffLine}</span>}
        {c.durationMs > 0 && <span className="sa-al-time">{c.durationMs} ms</span>}
      </summary>
      <div className="sa-al-result-body">
        <div className="sa-al-io"><span>Input</span><pre>{c.input}</pre></div>
        <div className="sa-al-io"><span>Expected output</span><pre>{c.expected}</pre></div>
        <div className="sa-al-io"><span>Your output</span><pre>{c.actual}</pre></div>
        {c.stderr && <div className="sa-al-io is-wide"><span>Errors</span><pre className="is-err">{c.stderr}</pre></div>}
        {c.verdict === "TIME_LIMIT_EXCEEDED" && <p className="sa-al-io is-wide sa-al-muted text-sm">Your program ran longer than the time limit - look for an infinite loop or a slower-than-needed approach.</p>}
        {c.verdict === "OUTPUT_LIMIT_EXCEEDED" && <p className="sa-al-io is-wide sa-al-muted text-sm">Your program printed far too much output - check loops around console.log.</p>}
        {c.verdict === "MEMORY_LIMIT_EXCEEDED" && <p className="sa-al-io is-wide sa-al-muted text-sm">Your program used more memory than allowed.</p>}
      </div>
    </details>
  );
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}
function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 12h14M13 6l6 6-6 6" />
    </svg>
  );
}
