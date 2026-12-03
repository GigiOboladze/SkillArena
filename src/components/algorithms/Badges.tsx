import "@/app/algorithms.css";
import {
  DIFFICULTY_LABELS,
  STATUS_LABELS,
  SUBMISSION_STATUS_LABELS,
  VERDICT_LABELS,
  PROGRESS_LABELS,
  type DifficultyKey,
  type SubmissionStatusKey,
  type VerdictKey,
  type ProgressKey,
} from "@/lib/algorithms/constants";

export function DifficultyPill({ value }: { value: DifficultyKey }) {
  return <span className={`sa-al-pill is-${value.toLowerCase()}`}>{DIFFICULTY_LABELS[value]}</span>;
}

export function ChallengeStatusPill({ value }: { value: keyof typeof STATUS_LABELS }) {
  const cls = value === "PUBLISHED" ? "is-ok" : value === "ARCHIVED" ? "" : "is-warn";
  return (
    <span className={`sa-al-pill ${cls}`}>
      <span className="sa-al-dot" aria-hidden />
      {STATUS_LABELS[value]}
    </span>
  );
}

export function SubmissionStatusPill({ value }: { value: SubmissionStatusKey }) {
  const cls =
    value === "ACCEPTED" ? "is-ok" : value === "PARTIALLY_PASSED" ? "is-warn" : value === "QUEUED" || value === "RUNNING" || value === "INTERNAL_ERROR" ? "" : "is-bad";
  return <span className={`sa-al-pill ${cls}`}>{SUBMISSION_STATUS_LABELS[value]}</span>;
}

export function VerdictPill({ value }: { value: VerdictKey }) {
  const cls = value === "PASSED" ? "is-ok" : value === "INTERNAL_ERROR" ? "" : "is-bad";
  return <span className={`sa-al-pill ${cls}`}>{VERDICT_LABELS[value]}</span>;
}

export function ProgressPill({ value }: { value: ProgressKey }) {
  const cls = value === "SOLVED" ? "is-ok" : value === "PARTIAL" ? "is-warn" : value === "ATTEMPTED" ? "is-violet" : "";
  return <span className={`sa-al-pill ${cls}`}>{PROGRESS_LABELS[value]}</span>;
}
