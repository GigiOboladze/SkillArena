"use client";

import { useRef } from "react";
import { ALGO_LIMITS } from "@/lib/algorithms/constants";
import type { BuilderCase } from "@/lib/algorithms/builder-types";

type Props = {
  cases: BuilderCase[];
  readOnly: boolean;
  setCases: (next: BuilderCase[], touched?: string[], removedIds?: string[]) => void;
};

const newKey = () => `new-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;

/** Step 2: what the program receives and what it must print. */
export function StepTests({ cases, readOnly, setCases }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const enabled = cases.filter((c) => c.isEnabled);
  const visible = enabled.filter((c) => !c.isHidden).length;
  const hidden = enabled.filter((c) => c.isHidden).length;
  const full = cases.length >= ALGO_LIMITS.maxTestCases;

  const update = (key: string, patch: Partial<BuilderCase>) => setCases(cases.map((c) => (c.key === key ? { ...c, ...patch } : c)), [key]);
  const focusInput = (key: string) =>
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLTextAreaElement>(`[data-case="${key}"] textarea[name="input"]`)?.focus());

  const add = () => {
    // The first test is visible (students need an example); later ones default to hidden.
    const c: BuilderCase = { key: newKey(), id: null, input: "", expectedOutput: "", isHidden: visible > 0, isEnabled: true, explanation: "", note: "" };
    setCases([...cases, c], [c.key]);
    focusInput(c.key);
  };
  const duplicate = (i: number) => {
    const src = cases[i];
    const c: BuilderCase = { ...src, key: newKey(), id: null };
    setCases([...cases.slice(0, i + 1), c, ...cases.slice(i + 1)], [c.key]);
    focusInput(c.key);
  };
  const remove = (i: number) => {
    const c = cases[i];
    if ((c.input.trim() || c.expectedOutput.trim()) && !window.confirm(`Remove Test ${i + 1}?`)) return;
    setCases(cases.filter((_, j) => j !== i), [], c.id ? [c.id] : []);
  };
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= cases.length) return;
    const next = [...cases];
    [next[i], next[j]] = [next[j], next[i]];
    setCases(next);
  };

  return (
    <div className="sa-al-b-stack">
      <div className="sa-al-b-intro">
        <div>
          <h2>Test cases</h2>
          <p>Add examples of what the program should receive and print. SkillArena will use these to check students&apos; solutions automatically.</p>
        </div>
        <div className="sa-al-b-counts" aria-label="Test counts">
          <span className={`sa-al-pill ${visible ? "is-violet" : "is-warn"}`}>{visible} visible</span>
          <span className={`sa-al-pill ${hidden ? "" : "is-warn"}`}>{hidden} hidden</span>
        </div>
      </div>
      <p className="sa-al-b-legend">
        <strong>Visible tests</strong> are shown to students as examples so they can practise. <strong>Hidden tests</strong> check whether their solution also works on other inputs.
      </p>

      <div className="sa-al-b-cases" ref={listRef}>
        {cases.map((c, i) => (
          <article key={c.key} className={`sa-al-b-case${c.isEnabled ? "" : " is-off"}`} data-case={c.key} aria-label={`Test ${i + 1}`}>
            <header className="sa-al-b-case-head">
              <strong>Test {i + 1}</strong>
              <span className={`sa-al-pill ${c.isHidden ? "" : "is-violet"}`}>{c.isHidden ? "Hidden" : "Visible"}</span>
              {!c.isEnabled && <span className="sa-al-pill is-warn">Not used</span>}
              {!readOnly && (
                <div className="sa-al-b-case-tools">
                  <IconButton label={`Move Test ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)} d="M12 19V5m-6 6 6-6 6 6" />
                  <IconButton label={`Move Test ${i + 1} down`} disabled={i === cases.length - 1} onClick={() => move(i, 1)} d="M12 5v14m6-6-6 6-6-6" />
                  <IconButton label={`Duplicate Test ${i + 1}`} disabled={full} onClick={() => duplicate(i)} d="M9 9h10v10H9zM5 15V5h10" />
                  <IconButton label={`Remove Test ${i + 1}`} danger onClick={() => remove(i)} d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />
                </div>
              )}
            </header>
            <div className="sa-al-b-io">
              <label className="sa-al-b-field">
                <span className="sa-al-b-label">Input</span>
                <textarea
                  name="input"
                  className="sa-al-textarea-field is-mono"
                  rows={3}
                  value={c.input}
                  disabled={readOnly}
                  placeholder={"5\n10 20 30 40 50"}
                  spellCheck={false}
                  onChange={(e) => update(c.key, { input: e.target.value })}
                />
              </label>
              <label className="sa-al-b-field">
                <span className="sa-al-b-label">Expected output</span>
                <textarea
                  name="expectedOutput"
                  className="sa-al-textarea-field is-mono"
                  rows={3}
                  value={c.expectedOutput}
                  disabled={readOnly}
                  placeholder="50"
                  spellCheck={false}
                  aria-invalid={c.isEnabled && !c.expectedOutput.trim()}
                  onChange={(e) => update(c.key, { expectedOutput: e.target.value })}
                />
              </label>
            </div>
            <div className="sa-al-b-case-foot">
              <div className="sa-al-seg sa-al-b-vis" role="radiogroup" aria-label={`Who sees Test ${i + 1}`}>
                <label className="sa-al-seg-opt">
                  <input type="radio" name={`vis-${c.key}`} value="visible" checked={!c.isHidden} disabled={readOnly} onChange={() => update(c.key, { isHidden: false })} />
                  <span>Visible to students</span>
                </label>
                <label className="sa-al-seg-opt">
                  <input type="radio" name={`vis-${c.key}`} value="hidden" checked={c.isHidden} disabled={readOnly} onChange={() => update(c.key, { isHidden: true })} />
                  <span>Hidden test</span>
                </label>
              </div>
              <details className="sa-al-b-more">
                <summary>More options</summary>
                <div className="sa-al-b-more-body">
                  {!c.isHidden && (
                    <label className="sa-al-b-field">
                      <span className="sa-al-b-label">Explanation for students</span>
                      <input className="sa-al-input" maxLength={2000} value={c.explanation} disabled={readOnly} placeholder="50 is the largest of the five numbers." onChange={(e) => update(c.key, { explanation: e.target.value })} />
                    </label>
                  )}
                  <label className="sa-al-b-field">
                    <span className="sa-al-b-label">Private note <small>only admins see this</small></span>
                    <input className="sa-al-input" maxLength={500} value={c.note} disabled={readOnly} placeholder="Checks negative numbers" onChange={(e) => update(c.key, { note: e.target.value })} />
                  </label>
                  <label className="sa-al-check">
                    <input type="checkbox" checked={c.isEnabled} disabled={readOnly} onChange={(e) => update(c.key, { isEnabled: e.target.checked })} />
                    Use this test when checking solutions
                  </label>
                </div>
              </details>
            </div>
          </article>
        ))}

        {cases.length === 0 && (
          <div className="sa-al-b-empty">
            <p><strong>No tests yet.</strong></p>
            <p>Start with one visible example, then add a few hidden tests with other inputs (edge cases like negatives or a single value).</p>
          </div>
        )}
      </div>

      {!readOnly && (
        <div>
          <button type="button" className="sa-al-btn sa-al-b-add" onClick={add} disabled={full}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Add test case
          </button>
          {full && <p className="sa-al-b-hint">A challenge can have up to {ALGO_LIMITS.maxTestCases} tests.</p>}
        </div>
      )}
    </div>
  );
}

function IconButton({ label, d, onClick, disabled, danger }: { label: string; d: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" className={`sa-al-b-icon${danger ? " is-danger" : ""}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
    </button>
  );
}
