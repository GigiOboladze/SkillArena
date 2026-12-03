"use client";

import { useState } from "react";
import { Select } from "@/components/ui/Select";
import { ALGO_LIMITS, DEFAULT_STARTER_CODE, DIFFICULTY_LABELS, type DifficultyKey } from "@/lib/algorithms/constants";
import type { BuilderAudience, BuilderFieldKey, BuilderFields } from "@/lib/algorithms/builder-types";
import { CodeEditor } from "../CodeEditor";
import { SafeText } from "../SafeText";
import type { ProgramOption } from "./ChallengeBuilder";

type Props = {
  fields: BuilderFields;
  audience: BuilderAudience;
  programs: ProgramOption[];
  readOnly: boolean;
  programLocked: boolean;
  setField: <K extends BuilderFieldKey>(key: K, value: BuilderFields[K]) => void;
  setAudience: (next: BuilderAudience) => void;
};

/** Step 1: what the problem is and who gets it. Technical settings are tucked into "Advanced settings". */
export function StepChallenge({ fields, audience, programs, readOnly, programLocked, setField, setAudience }: Props) {
  const [descTab, setDescTab] = useState<"write" | "preview">("write");
  const [starterOpen, setStarterOpen] = useState(false);
  const program = programs.find((p) => p.id === audience.programId) ?? null;
  const subjects = program?.subjects ?? [];
  const subject = subjects.find((s) => s.id === audience.subjectId) ?? null;
  const groups = subject?.groups ?? [];
  const chosen = new Set(audience.groupIds);
  const toggleGroup = (gid: string) =>
    setAudience({ ...audience, groupIds: chosen.has(gid) ? audience.groupIds.filter((g) => g !== gid) : [...audience.groupIds, gid] });

  return (
    <div className="sa-al-b-stack">
      {/* ---------------- the problem ---------------- */}
      <section className="sa-al-b-card" aria-labelledby="b-problem">
        <h2 id="b-problem" className="sa-al-b-card-title">The problem</h2>
        <label className="sa-al-b-field">
          <span className="sa-al-b-label">Challenge title</span>
          <input
            className="sa-al-input"
            name="title"
            value={fields.title}
            maxLength={ALGO_LIMITS.titleChars}
            placeholder="Find the Largest Number"
            disabled={readOnly}
            onChange={(e) => setField("title", e.target.value)}
          />
        </label>

        <div className="sa-al-b-field">
          <div className="sa-al-b-label-row">
            <span className="sa-al-b-label" id="b-desc-label">Problem description</span>
            <div className="sa-al-b-tabs" role="tablist" aria-label="Description view">
              <button type="button" role="tab" aria-selected={descTab === "write"} onClick={() => setDescTab("write")}>Write</button>
              <button type="button" role="tab" aria-selected={descTab === "preview"} onClick={() => setDescTab("preview")}>Preview</button>
            </div>
          </div>
          {descTab === "write" ? (
            <textarea
              aria-labelledby="b-desc-label"
              name="description"
              className="sa-al-textarea-field sa-al-b-desc"
              value={fields.description}
              maxLength={ALGO_LIMITS.textChars}
              rows={7}
              disabled={readOnly}
              placeholder="Write a JavaScript program that receives a list of numbers and prints the largest number."
              onChange={(e) => setField("description", e.target.value)}
            />
          ) : (
            <div className="sa-al-b-preview" aria-labelledby="b-desc-label">
              {fields.description.trim() ? <SafeText text={fields.description} /> : <p className="sa-al-muted">Nothing to preview yet.</p>}
            </div>
          )}
          <small className="sa-al-b-hint">Tip: wrap code in `backticks`, use **bold**, and start lines with “- ” for a list.</small>
        </div>

        <fieldset className="sa-al-b-field">
          <legend className="sa-al-b-label">Difficulty</legend>
          <div className="sa-al-seg sa-al-b-seg" role="radiogroup" aria-label="Difficulty">
            {(Object.entries(DIFFICULTY_LABELS) as [DifficultyKey, string][]).map(([value, label]) => (
              <label key={value} className="sa-al-seg-opt">
                <input type="radio" name="difficulty" value={value} checked={fields.difficulty === value} disabled={readOnly} onChange={() => setField("difficulty", value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      {/* ---------------- audience ---------------- */}
      <section className="sa-al-b-card" aria-labelledby="b-audience">
        <h2 id="b-audience" className="sa-al-b-card-title">Who should receive this challenge?</h2>
        <div className="sa-al-b-grid2">
          <label className="sa-al-b-field">
            <span className="sa-al-b-label">Program</span>
            <Select
              name="programId"
              value={audience.programId}
              disabled={readOnly || programLocked}
              className="sa-al-input"
              onChange={(e) => setAudience({ programId: e.currentTarget.value, subjectId: null, groupIds: [] })}
            >
              {programs.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            {programLocked && <small className="sa-al-b-hint">The program can&apos;t change after a challenge has been published.</small>}
          </label>
          <label className="sa-al-b-field">
            <span className="sa-al-b-label">Subject</span>
            <Select
              key={audience.programId}
              name="subjectId"
              value={audience.subjectId ?? ""}
              disabled={readOnly}
              className="sa-al-input"
              onChange={(e) => setAudience({ ...audience, subjectId: e.currentTarget.value || null, groupIds: [] })}
            >
              <option value="" disabled>Choose subject&hellip;</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </label>
        </div>
        <div className="sa-al-b-field">
          <div className="sa-al-b-label-row">
            <span className="sa-al-b-label" id="b-groups">Groups</span>
            {groups.length > 1 && !readOnly && (
              <button
                type="button"
                className="sa-al-b-linkbtn"
                onClick={() => setAudience({ ...audience, groupIds: chosen.size === groups.length ? [] : groups.map((g) => g.id) })}
              >
                {chosen.size === groups.length ? "Clear all" : "Select all"}
              </button>
            )}
          </div>
          {!subject ? (
            <p className="sa-al-b-hint">Choose a subject to see its groups.</p>
          ) : groups.length === 0 ? (
            <p className="sa-al-b-hint">This subject has no groups yet.</p>
          ) : (
            <div className="sa-al-b-chips" role="group" aria-labelledby="b-groups">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="sa-al-b-chip"
                  aria-pressed={chosen.has(g.id)}
                  disabled={readOnly}
                  onClick={() => toggleGroup(g.id)}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                  {g.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ---------------- optional: starter code ---------------- */}
      <details className="sa-al-b-disclosure" onToggle={(e) => setStarterOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <span>
            <strong>Starter code</strong> <span className="sa-al-b-optional">Optional</span>
          </span>
          <small>What students see in the editor when they open the challenge.</small>
        </summary>
        <div className="sa-al-b-disclosure-body">
          {starterOpen && (
            <CodeEditor value={fields.starterCode} onChange={(v) => setField("starterCode", v)} readOnly={readOnly} height={260} ariaLabel="Starter code" />
          )}
          {!readOnly && fields.starterCode !== DEFAULT_STARTER_CODE && (
            <button type="button" className="sa-al-b-linkbtn" onClick={() => setField("starterCode", DEFAULT_STARTER_CODE)}>
              Reset to the default template
            </button>
          )}
        </div>
      </details>

      {/* ---------------- optional: advanced ---------------- */}
      <details className="sa-al-b-disclosure">
        <summary>
          <span>
            <strong>Advanced settings</strong>
          </span>
          <small>Input/output format notes, constraints, time and memory limits.</small>
        </summary>
        <div className="sa-al-b-disclosure-body">
          <div className="sa-al-b-grid2">
            <label className="sa-al-b-field">
              <span className="sa-al-b-label">Input format</span>
              <textarea className="sa-al-textarea-field" rows={3} value={fields.inputFormat} disabled={readOnly} placeholder="The first line contains N. The second line contains N numbers." onChange={(e) => setField("inputFormat", e.target.value)} />
            </label>
            <label className="sa-al-b-field">
              <span className="sa-al-b-label">Output format</span>
              <textarea className="sa-al-textarea-field" rows={3} value={fields.outputFormat} disabled={readOnly} placeholder="Print one number: the largest." onChange={(e) => setField("outputFormat", e.target.value)} />
            </label>
          </div>
          <label className="sa-al-b-field">
            <span className="sa-al-b-label">Constraints</span>
            <textarea className="sa-al-textarea-field" rows={2} value={fields.constraints} disabled={readOnly} placeholder="- 1 ≤ N ≤ 1000" onChange={(e) => setField("constraints", e.target.value)} />
          </label>
          <div className="sa-al-b-grid2">
            <NumberField
              label="Time limit per test"
              unit="seconds"
              value={fields.timeLimitMs / 1000}
              min={ALGO_LIMITS.timeLimitMs.min / 1000}
              max={ALGO_LIMITS.timeLimitMs.max / 1000}
              step={0.5}
              disabled={readOnly}
              onCommit={(v) => setField("timeLimitMs", Math.round(v * 1000))}
            />
            <NumberField
              label="Memory limit"
              unit="MB"
              value={fields.memoryLimitMb}
              min={ALGO_LIMITS.memoryLimitMb.min}
              max={ALGO_LIMITS.memoryLimitMb.max}
              step={16}
              disabled={readOnly}
              onCommit={(v) => setField("memoryLimitMb", Math.round(v))}
            />
          </div>
          <p className="sa-al-b-hint">
            Output is compared line by line; spaces at the end of a line and empty lines at the end are ignored. The defaults (2 seconds, 128 MB) suit almost every exercise.
          </p>
        </div>
      </details>
    </div>
  );
}

/** A number input that only saves values inside the allowed range (the server re-checks them). */
function NumberField({ label, unit, value, min, max, step, disabled, onCommit }: { label: string; unit: string; value: number; min: number; max: number; step: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(String(value));
  }
  const n = Number(text);
  const valid = text.trim() !== "" && Number.isFinite(n) && n >= min && n <= max;
  return (
    <label className="sa-al-b-field">
      <span className="sa-al-b-label">{label}</span>
      <span className="sa-al-b-unit">
        <input
          type="number"
          inputMode="decimal"
          className="sa-al-input"
          value={text}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          aria-invalid={!valid}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== "" && Number.isFinite(v) && v >= min && v <= max) onCommit(v);
          }}
        />
        <span>{unit}</span>
      </span>
      {!valid && <small className="sa-al-b-error">Use a value from {min} to {max}.</small>}
    </label>
  );
}
