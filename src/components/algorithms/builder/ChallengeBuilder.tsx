"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { BuilderAudience, BuilderCase, BuilderFieldKey, BuilderFields, CheckResult, DraftPatch } from "@/lib/algorithms/builder-types";
import type { ChallengeStatusKey } from "@/lib/algorithms/constants";
import {
  checkChallenge,
  discardChallengeChanges,
  publishChallenge,
  saveChallengeDraft,
  startEditingChallenge,
} from "@/app/admin/(dashboard)/algorithms/[id]/builder-actions";
import { ChallengeStatusPill } from "../Badges";
import { StepChallenge } from "./StepChallenge";
import { StepTests } from "./StepTests";
import { StepReview } from "./StepReview";

export type ProgramOption = { id: string; name: string; subjects: { id: string; name: string; groups: { id: string; name: string }[] }[] };

export type BuilderInitial = {
  challengeId: string;
  version: string;
  status: ChallengeStatusKey;
  frozen: boolean;
  revisionId: string;
  hasPublishedVersion: boolean;
  publishedIsLatest: boolean;
  submissions: number;
  validatedAt: string | null;
  fields: BuilderFields;
  audience: BuilderAudience;
  cases: BuilderCase[];
  programs: ProgramOption[];
  executionConfigured: boolean;
  justCreated: boolean;
  notice: string | null;
  error: string | null;
};

type MenuActions = { unpublish: () => Promise<void>; archive: () => Promise<void>; restore: () => Promise<void>; remove: () => Promise<void> };

type SaveState = "idle" | "pending" | "saving" | "saved" | "error" | "blocked";
type Dirty = { fields: Set<BuilderFieldKey>; audience: boolean; cases: Set<string>; removed: Set<string>; order: boolean };
const emptyDirty = (): Dirty => ({ fields: new Set(), audience: false, cases: new Set(), removed: new Set(), order: false });
const hasDirty = (d: Dirty) => d.fields.size > 0 || d.audience || d.cases.size > 0 || d.removed.size > 0 || d.order;

export const STEPS = [
  { slug: "challenge", label: "Challenge" },
  { slug: "tests", label: "Test cases" },
  { slug: "review", label: "Review & publish" },
] as const;
export type StepIndex = 0 | 1 | 2;

const SAVE_DELAY_MS = 800;
const RETRY_MS = 4000;

/**
 * The Challenge Builder. All content lives in this component's state and is
 * autosaved as small patches (only what changed). Saves run one at a time, so
 * a slow response can never overwrite newer edits; each patch carries the
 * version the editor last saw, so a change made elsewhere is detected instead
 * of overwritten. Publishing, checking and the live/draft workflow go through
 * the server actions in builder-actions.ts, which re-check everything.
 */
export function ChallengeBuilder({ initial, menuActions }: { initial: BuilderInitial; menuActions: MenuActions }) {
  const router = useRouter();
  const id = initial.challengeId;

  // ---------------- content state (+ refs that always hold the latest value) ----------------
  const [fields, setFieldsState] = useState<BuilderFields>(initial.fields);
  const [audience, setAudienceState] = useState<BuilderAudience>(initial.audience);
  const [cases, setCasesState] = useState<BuilderCase[]>(initial.cases);
  const fieldsRef = useRef(fields);
  const audienceRef = useRef(audience);
  const casesRef = useRef(cases);

  // ---------------- lifecycle state ----------------
  const [status, setStatus] = useState<ChallengeStatusKey>(initial.status);
  const [frozen, setFrozen] = useState(initial.frozen);
  const [hasPublishedVersion, setHasPublishedVersion] = useState(initial.hasPublishedVersion);
  const [publishedIsLatest, setPublishedIsLatest] = useState(initial.publishedIsLatest);
  const [validatedAt, setValidatedAt] = useState<string | null>(initial.validatedAt);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<{ message: string; problems?: string[] } | null>(null);
  const [justPublished, setJustPublished] = useState(false);
  const [busyEdit, setBusyEdit] = useState(false);
  const [toast, setToast] = useState<string | null>(initial.justCreated ? "Draft created. Everything you write is saved automatically." : null);

  const readOnly = frozen || status === "ARCHIVED";
  const liveCopy = !frozen && hasPublishedVersion && !publishedIsLatest; // editing a copy of a live challenge

  // ---------------- steps (kept in the URL hash, no reloads) ----------------
  const [step, setStep] = useState<StepIndex>(0);
  /* eslint-disable react-hooks/set-state-in-effect -- read once after hydration: the URL hash isn't known on the server */
  useEffect(() => {
    const fromHash = STEPS.findIndex((s) => `#${s.slug}` === window.location.hash);
    if (fromHash > 0) setStep(fromHash as StepIndex);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */
  const goTo = useCallback((next: StepIndex) => {
    setStep(next);
    history.replaceState(null, "", `#${STEPS[next].slug}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  // ---------------- autosave ----------------
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const version = useRef(initial.version);
  const dirty = useRef<Dirty>(emptyDirty());
  const inFlight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const blocked = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryRef = useRef<(() => Promise<void>) | null>(null);

  const runSave = useCallback((): Promise<void> => {
    if (blocked.current) return Promise.resolve();
    if (inFlight.current) {
      again.current = true;
      return inFlight.current;
    }
    const job = (async () => {
      do {
        again.current = false;
        const d = dirty.current;
        if (!hasDirty(d)) break;
        dirty.current = emptyDirty();
        const patch: DraftPatch = { base: version.current };
        if (d.fields.size) patch.fields = Object.fromEntries([...d.fields].map((k) => [k, fieldsRef.current[k]])) as Partial<BuilderFields>;
        if (d.audience) patch.audience = audienceRef.current;
        if (d.cases.size || d.removed.size || d.order) {
          patch.cases = {
            upsert: casesRef.current.filter((c) => d.cases.has(c.key)),
            remove: [...d.removed],
            order: casesRef.current.map((c) => c.id ?? c.key),
          };
        }
        setSaveState("saving");
        let res: Awaited<ReturnType<typeof saveChallengeDraft>> | null = null;
        try {
          res = await saveChallengeDraft(id, patch);
        } catch {
          res = null; // network / server error
        }
        if (res?.ok) {
          version.current = res.version;
          const created = Object.entries(res.created);
          if (created.length) {
            const next = casesRef.current.map((c) => (res.created[c.key] ? { ...c, id: res.created[c.key] } : c));
            // A case deleted while it was being created: remove the row the server just made.
            for (const [key, cid] of created) if (!next.some((c) => c.key === key)) dirty.current.removed.add(cid);
            casesRef.current = next;
            setCasesState(next);
          }
          if (res.validationCleared) setValidatedAt(null);
          setSaveMessage(null);
          setSaveState(hasDirty(dirty.current) ? "pending" : "saved");
        } else {
          // Put the unsaved changes back so nothing is lost.
          const cur = dirty.current;
          d.fields.forEach((k) => cur.fields.add(k));
          d.cases.forEach((k) => cur.cases.add(k));
          d.removed.forEach((k) => cur.removed.add(k));
          cur.audience ||= d.audience;
          cur.order ||= d.order;
          if (res && (res.code === "conflict" || res.code === "frozen" || res.code === "notfound" || res.code === "forbidden")) {
            blocked.current = true;
            setSaveMessage(res.message);
            setSaveState("blocked");
          } else if (res && res.code === "invalid") {
            setSaveMessage(res.message);
            setSaveState("error"); // the next edit retries
          } else {
            setSaveMessage("Couldn't save - retrying…");
            setSaveState("error");
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => void retryRef.current?.(), RETRY_MS);
          }
          break;
        }
      } while (again.current || hasDirty(dirty.current));
    })();
    inFlight.current = job.finally(() => {
      inFlight.current = null;
    });
    return inFlight.current;
  }, [id]);

  useEffect(() => {
    retryRef.current = runSave;
  }, [runSave]);

  const scheduleSave = useCallback(() => {
    if (blocked.current) return;
    setSaveState("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void runSave(), SAVE_DELAY_MS);
  }, [runSave]);

  /** Saves everything now and waits for it. False if something couldn't be saved. */
  const flushNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    for (let i = 0; i < 5 && (hasDirty(dirty.current) || inFlight.current); i++) await runSave();
    return !hasDirty(dirty.current) && !blocked.current;
  }, [runSave]);

  // Never lose work: warn before leaving with unsaved changes; save on the way out of the page.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasDirty(dirty.current) || inFlight.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (hasDirty(dirty.current) && !blocked.current) void runSave();
    };
  }, [runSave]);

  // ---------------- edit helpers (used by the steps) ----------------
  const setField = useCallback(
    <K extends BuilderFieldKey>(key: K, value: BuilderFields[K]) => {
      if (readOnly) return;
      const next = { ...fieldsRef.current, [key]: value };
      fieldsRef.current = next;
      setFieldsState(next);
      dirty.current.fields.add(key);
      if (key === "referenceSolution" || key === "timeLimitMs" || key === "memoryLimitMb") setCheck(null);
      scheduleSave();
    },
    [readOnly, scheduleSave]
  );

  const setAudience = useCallback(
    (next: BuilderAudience) => {
      if (readOnly) return;
      audienceRef.current = next;
      setAudienceState(next);
      dirty.current.audience = true;
      scheduleSave();
    },
    [readOnly, scheduleSave]
  );

  /** Replace the case list; `touched` = keys whose content changed; `removedIds` = saved cases that were deleted. */
  const setCases = useCallback(
    (next: BuilderCase[], touched: string[] = [], removedIds: string[] = []) => {
      if (readOnly) return;
      casesRef.current = next;
      setCasesState(next);
      touched.forEach((k) => dirty.current.cases.add(k));
      removedIds.forEach((rid) => dirty.current.removed.add(rid));
      dirty.current.order = true;
      setCheck(null);
      scheduleSave();
    },
    [readOnly, scheduleSave]
  );

  // ---------------- check / publish / live editing ----------------
  const runCheck = useCallback(async () => {
    setChecking(true);
    setPublishError(null);
    try {
      if (!(await flushNow())) {
        setCheck({ ok: false, problems: [saveMessage ?? "Your latest changes couldn't be saved yet, so they can't be checked."], cases: [], validatedAt: null });
        return;
      }
      const res = await checkChallenge(id);
      setCheck(res);
      setValidatedAt(res.validatedAt);
    } catch {
      setCheck({ ok: false, problems: ["Code checking is temporarily unavailable. Your draft is safe, but publishing requires a successful check."], cases: [], validatedAt: null });
    } finally {
      setChecking(false);
    }
  }, [flushNow, id, saveMessage]);

  const publish = useCallback(async () => {
    const message = liveCopy
      ? "Publish these changes? New submissions will be checked against the updated tests; earlier submissions keep their results."
      : "Publish this challenge? The chosen groups will see it right away.";
    if (!window.confirm(message)) return;
    setPublishing(true);
    setPublishError(null);
    try {
      if (!(await flushNow())) {
        setPublishError({ message: saveMessage ?? "Your latest changes couldn't be saved, so the challenge wasn't published." });
        return;
      }
      const res = await publishChallenge(id);
      if (res.ok) {
        version.current = res.version;
        setStatus("PUBLISHED");
        setFrozen(true);
        setHasPublishedVersion(true);
        setPublishedIsLatest(true);
        setJustPublished(true);
      } else {
        setPublishError({ message: res.message, problems: res.problems });
      }
    } catch {
      setPublishError({ message: "Publishing failed because the server couldn't be reached. Your draft is safe - try again." });
    } finally {
      setPublishing(false);
    }
  }, [flushNow, id, liveCopy, saveMessage]);

  const startEditing = useCallback(async () => {
    setBusyEdit(true);
    const res = await startEditingChallenge(id).catch(() => ({ ok: false as const, message: "Couldn't start editing. Try again." }));
    if (!res.ok) {
      setToast(res.message);
      setBusyEdit(false);
      return;
    }
    router.refresh(); // loads the new editable copy (the builder starts fresh on it)
  }, [id, router]);

  const discard = useCallback(async () => {
    if (!window.confirm("Discard all unpublished changes? Students keep the version that's live now.")) return;
    setBusyEdit(true);
    if (timer.current) clearTimeout(timer.current);
    dirty.current = emptyDirty();
    blocked.current = true; // nothing more to save on this copy
    const res = await discardChallengeChanges(id).catch(() => ({ ok: false as const, message: "Couldn't discard the changes. Try again." }));
    if (!res.ok) {
      blocked.current = false;
      setToast(res.message);
      setBusyEdit(false);
      return;
    }
    router.refresh();
  }, [id, router]);

  // ---------------- derived ----------------
  const program = initial.programs.find((p) => p.id === audience.programId) ?? null;
  const subject = program?.subjects.find((s) => s.id === audience.subjectId) ?? null;
  const enabled = cases.filter((c) => c.isEnabled);
  const stepDone = useMemo(
    () => [
      !!fields.title.trim() && !!fields.description.trim() && !!subject && audience.groupIds.length > 0,
      enabled.some((c) => !c.isHidden) && enabled.some((c) => c.isHidden) && enabled.every((c) => c.expectedOutput.trim()),
      !!validatedAt,
    ],
    [fields.title, fields.description, subject, audience.groupIds.length, enabled, validatedAt]
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <section className="sa-al-b" aria-label="Challenge builder">
      {/* ---------------- header ---------------- */}
      <header className="sa-al-b-head">
        <div className="sa-al-b-head-main">
          <nav className="sa-al-crumbs" aria-label="Breadcrumb">
            <Link href="/admin/algorithms">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />
              </svg>
              Algorithms
            </Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page" className="sa-al-b-crumb-title">{fields.title.trim() || "Untitled challenge"}</span>
          </nav>
          <div className="sa-al-b-title">
            <h1>{fields.title.trim() || "Untitled challenge"}</h1>
            <ChallengeStatusPill value={status} />
          </div>
        </div>
        <div className="sa-al-b-head-side">
          <SaveIndicator state={readOnly ? "idle" : saveState} message={saveMessage} onRetry={() => void runSave()} />
          <ActionsMenu id={id} status={status} submissions={initial.submissions} actions={menuActions} />
        </div>
      </header>

      {initial.error && <p className="sa-al-notice is-bad" role="alert">{initial.error}</p>}
      {initial.notice && <p className="sa-al-notice is-ok" role="status">{initial.notice}</p>}
      {saveState === "blocked" && saveMessage && (
        <div className="sa-al-notice is-bad" role="alert">
          <span>{saveMessage}</span>
          <button type="button" className="sa-al-btn is-sm" onClick={() => window.location.reload()}>Reload</button>
        </div>
      )}

      {/* ---------------- live / archived banners ---------------- */}
      {status === "ARCHIVED" ? (
        <div className="sa-al-b-banner">
          <strong>Archived.</strong> Students can&apos;t see this challenge. Restore it from the Actions menu to work on it again.
        </div>
      ) : frozen ? (
        <div className="sa-al-b-banner is-live">
          <div>
            <strong>{status === "PUBLISHED" ? "This challenge is live." : "This challenge is unpublished."}</strong>{" "}
            {status === "PUBLISHED" ? "Students are solving this version, so it can't be changed directly." : "This version is locked because it was published before."}
          </div>
          <button type="button" className="sa-al-btn is-sm" onClick={startEditing} disabled={busyEdit}>
            {busyEdit ? "Opening…" : "Edit challenge"}
          </button>
        </div>
      ) : liveCopy ? (
        <div className="sa-al-b-banner is-draft">
          <div>
            <strong>You&apos;re editing a copy of a live challenge.</strong> Students keep the current version until you publish these changes.
          </div>
          <button type="button" className="sa-al-btn is-ghost is-sm" onClick={discard} disabled={busyEdit}>Discard changes</button>
        </div>
      ) : null}

      {/* ---------------- stepper ---------------- */}
      <ol className="sa-al-b-steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s.slug}>
            <button
              type="button"
              className={`sa-al-b-step${i === step ? " is-active" : ""}${stepDone[i] ? " is-done" : ""}`}
              aria-current={i === step ? "step" : undefined}
              onClick={() => goTo(i as StepIndex)}
            >
              <span className="sa-al-b-step-num" aria-hidden="true">
                {stepDone[i] && i !== step ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className="sa-al-b-step-label">{s.label}</span>
              {stepDone[i] && <span className="sr-only"> (complete)</span>}
            </button>
          </li>
        ))}
      </ol>

      {/* ---------------- the active step ---------------- */}
      <div className="sa-al-b-body" key={step}>
        {step === 0 && (
          <StepChallenge fields={fields} audience={audience} programs={initial.programs} readOnly={readOnly} programLocked={hasPublishedVersion || initial.submissions > 0} setField={setField} setAudience={setAudience} />
        )}
        {step === 1 && <StepTests cases={cases} readOnly={readOnly} setCases={setCases} />}
        {step === 2 && (
          <StepReview
            id={id}
            fields={fields}
            cases={cases}
            programName={program?.name ?? ""}
            subjectName={subject?.name ?? null}
            groupNames={(subject?.groups ?? []).filter((g) => audience.groupIds.includes(g.id)).map((g) => g.name)}
            audienceOk={!!subject && audience.groupIds.length > 0}
            readOnly={readOnly}
            setField={setField}
            validatedAt={validatedAt}
            check={check}
            checking={checking}
            onCheck={runCheck}
            executionConfigured={initial.executionConfigured}
            status={status}
            frozen={frozen}
            liveCopy={liveCopy}
            publishedIsLatest={publishedIsLatest}
            publishing={publishing}
            publishError={publishError}
            justPublished={justPublished}
            onPublish={publish}
            goTo={goTo}
          />
        )}
      </div>

      {/* ---------------- step navigation ---------------- */}
      <nav className="sa-al-b-nav" aria-label="Step navigation">
        {step > 0 ? (
          <button type="button" className="sa-al-btn" onClick={() => goTo((step - 1) as StepIndex)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            Back
          </button>
        ) : (
          <span />
        )}
        <span className="sa-al-b-nav-pos">Step {step + 1} of 3</span>
        {step < 2 ? (
          <button type="button" className="sa-al-btn is-primary" onClick={() => goTo((step + 1) as StepIndex)}>
            Next: {STEPS[step + 1].label}
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        ) : (
          <span />
        )}
      </nav>

      {toast && (
        <p className="sa-al-b-toast" role="status">
          {toast}
        </p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
function SaveIndicator({ state, message, onRetry }: { state: SaveState; message: string | null; onRetry: () => void }) {
  if (state === "idle") return null;
  const label =
    state === "pending" ? "Unsaved changes" : state === "saving" ? "Saving…" : state === "saved" ? "All changes saved" : state === "error" ? message ?? "Couldn't save" : "Not saved";
  return (
    <span className={`sa-al-b-save is-${state}`} role="status" aria-live="polite">
      <span className="sa-al-b-save-dot" aria-hidden="true" />
      {label}
      {state === "error" && (
        <button type="button" className="sa-al-b-linkbtn" onClick={onRetry}>
          Retry
        </button>
      )}
    </span>
  );
}

function ActionsMenu({ id, status, submissions, actions }: { id: string; status: ChallengeStatusKey; submissions: number; actions: MenuActions }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | KeyboardEvent) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  const confirmed = (message: string) => (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!window.confirm(message)) e.preventDefault();
  };
  return (
    <details className="sa-al-b-menu" ref={ref}>
      <summary className="sa-al-btn is-sm" aria-label="Challenge actions">
        Actions
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </summary>
      <div className="sa-al-b-menu-list" role="menu">
        <Link role="menuitem" href={`/admin/algorithms/${id}/preview`} target="_blank">Preview as student</Link>
        <Link role="menuitem" href={`/admin/algorithms/${id}/submissions`}>View submissions{submissions ? ` (${submissions})` : ""}</Link>
        {status === "PUBLISHED" && (
          <form action={actions.unpublish}>
            <button role="menuitem" type="submit" onClick={confirmed("Unpublish this challenge? Students won't be able to open or submit it until you publish again. Their history is kept.")}>Unpublish</button>
          </form>
        )}
        {status === "ARCHIVED" ? (
          <form action={actions.restore}>
            <button role="menuitem" type="submit">Restore as draft</button>
          </form>
        ) : (
          <form action={actions.archive}>
            <button role="menuitem" type="submit" onClick={confirmed("Archive this challenge? It disappears for students; submissions are kept.")}>Archive</button>
          </form>
        )}
        {submissions === 0 && (
          <form action={actions.remove}>
            <button role="menuitem" type="submit" className="is-danger" onClick={confirmed("Delete this challenge permanently? This can't be undone.")}>Delete challenge</button>
          </form>
        )}
      </div>
    </details>
  );
}
