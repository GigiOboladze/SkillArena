"use client";

import { useActionState } from "react";
import { VerdictPill } from "@/components/algorithms/Badges";
import type { ValidationReport } from "@/lib/algorithms/authoring";

/**
 * Runs the reference solution against every enabled test case in the real
 * sandbox and shows the outcome case by case (the Super Admin may see hidden
 * cases). A pass stamps the revision as validated, which publishing requires.
 */
export function ValidatePanel({
  action,
  validatedAt,
  executionConfigured,
}: {
  action: (prev: ValidationReport | null, formData: FormData) => Promise<ValidationReport>;
  validatedAt: string | null;
  executionConfigured: boolean;
}) {
  const [report, run, pending] = useActionState(action, null);

  return (
    <div className="sa-al-form">
      <div className="sa-al-actions">
        <form action={run}>
          <button type="submit" className="sa-al-btn" disabled={pending || !executionConfigured}>
            {pending ? <span className="sa-al-spinner" aria-hidden /> : null}
            {pending ? "Running reference solution…" : "Validate test cases"}
          </button>
        </form>
        {!report && validatedAt && <span className="sa-al-pill is-ok">Validated {validatedAt}</span>}
        {!report && !validatedAt && <span className="sa-al-pill is-warn">Not validated since the last change</span>}
      </div>
      {!executionConfigured && <p className="sa-al-muted text-sm">Validation needs the sandbox runner, which isn&apos;t connected on this server.</p>}
      {report && (
        <div className="sa-al-form" aria-live="polite">
          {report.ok ? (
            <p className="sa-al-notice is-ok">The reference solution passes all {report.cases.length} enabled test cases. Ready to publish.</p>
          ) : (
            <div className="sa-al-notice is-bad">
              <div>
                <strong>Not ready to publish</strong>
                <ul>{report.problems.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            </div>
          )}
          {report.cases.length > 0 && (
            <div className="sa-al-results">
              {report.cases.map((c) => (
                <details key={c.ordinal} className="sa-al-result" open={c.verdict !== "PASSED"}>
                  <summary className="sa-al-result-head">
                    Test {c.ordinal}
                    <span className={`sa-al-pill ${c.isHidden ? "" : "is-violet"}`}>{c.isHidden ? "Hidden" : "Public"}</span>
                    <VerdictPill value={c.verdict} />
                    <span className="sa-al-time">{c.durationMs} ms</span>
                  </summary>
                  <div className="sa-al-result-body">
                    <div className="sa-al-io"><span>Input</span><pre>{c.input}</pre></div>
                    <div className="sa-al-io"><span>Expected</span><pre>{c.expected}</pre></div>
                    <div className="sa-al-io"><span>Reference output</span><pre>{c.actual}</pre></div>
                    {c.stderr && <div className="sa-al-io is-wide"><span>Errors</span><pre className="is-err">{c.stderr}</pre></div>}
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
