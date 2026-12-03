"use client";

import { useState } from "react";
import { Select } from "@/components/ui/Select";
import { DIFFICULTY_LABELS } from "@/lib/algorithms/constants";

type ProgramOption = { id: string; name: string; subjects: { id: string; name: string }[] };

/**
 * The "Create a challenge" form. Client-side only so the Subject list follows
 * the chosen Program; everything is still a plain form post to the
 * createAlgorithm server action, which re-validates all of it.
 */
export function NewChallengeForm({
  action,
  programs,
  defaultProgramId,
  error,
}: {
  action: (formData: FormData) => Promise<void>;
  programs: ProgramOption[];
  defaultProgramId: string;
  error: string | null;
}) {
  const [programId, setProgramId] = useState(defaultProgramId);
  const subjects = programs.find((p) => p.id === programId)?.subjects ?? [];

  return (
    <form action={action} className="sa-al-create-form">
      <div className="sa-al-create-card">
        <div className="sa-al-create-card-head">
          <span className="sa-al-create-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />
            </svg>
          </span>
          <div>
            <h2>Challenge details</h2>
            <p>Basic information about the challenge.</p>
          </div>
        </div>
        <div className="sa-al-create-row">
          <label className="sa-al-create-field">
            <span className="sa-al-create-label">
              Challenge title <span className="sa-al-req" aria-hidden="true">*</span>
            </span>
            <input name="title" required maxLength={120} placeholder="Find the Largest Number" className="sa-al-input" autoFocus />
          </label>
          <fieldset className="sa-al-create-field">
            <legend className="sa-al-create-label">
              Difficulty <span className="sa-al-req" aria-hidden="true">*</span>
            </legend>
            <div className="sa-al-seg" role="radiogroup" aria-label="Difficulty">
              {Object.entries(DIFFICULTY_LABELS).map(([value, label]) => (
                <label key={value} className="sa-al-seg-opt">
                  <input type="radio" name="difficulty" value={value} defaultChecked={value === "EASY"} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </div>

      <div className="sa-al-create-card">
        <div className="sa-al-create-card-head">
          <span className="sa-al-create-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="7.5" r="3.2" />
              <circle cx="5.5" cy="9" r="2.4" />
              <circle cx="18.5" cy="9" r="2.4" />
              <path d="M6.5 19c0-3.3 2.5-5.7 5.5-5.7s5.5 2.4 5.5 5.7v.5h-11Z" />
              <path d="M1.5 18.5c0-2.4 1.6-4.2 4-4.2.8 0 1.5.2 2.1.5-1 1.2-1.6 2.7-1.7 4.4H1.5ZM22.5 18.5c0-2.4-1.6-4.2-4-4.2-.8 0-1.5.2-2.1.5 1 1.2 1.6 2.7 1.7 4.4h4.4Z" />
            </svg>
          </span>
          <div>
            <h2>Audience</h2>
            <p>Choose who this challenge is for.</p>
          </div>
        </div>
        <div className="sa-al-create-row is-even">
          <label className="sa-al-create-field">
            <span className="sa-al-create-label">
              Program <span className="sa-al-req" aria-hidden="true">*</span>
            </span>
            <Select name="programId" value={programId} onChange={(e) => setProgramId(e.currentTarget.value)} className="sa-al-input">
              {programs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="sa-al-create-field">
            <span className="sa-al-create-label">
              Subject <span className="sa-al-req" aria-hidden="true">*</span>
            </span>
            {/* key: a new program starts with no subject chosen */}
            <Select key={programId} name="subjectId" defaultValue="" className="sa-al-input">
              <option value="" disabled>
                Choose subject&hellip;
              </option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            {subjects.length === 0 && <small className="sa-al-create-hint">This program has no subjects yet - add one under Programs first.</small>}
          </label>
        </div>
      </div>

      {error && (
        <p className="sa-al-create-error" role="alert">
          {error}
        </p>
      )}

      <div className="sa-al-create-foot">
        <button type="submit" className="sa-al-btn is-primary sa-al-create-submit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          Create challenge
        </button>
        <p className="sa-al-create-note">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M12 11v5.5M12 7.6v.1" />
          </svg>
          After creation, you&apos;ll configure the problem statement, starter code and test cases.
        </p>
      </div>
    </form>
  );
}
