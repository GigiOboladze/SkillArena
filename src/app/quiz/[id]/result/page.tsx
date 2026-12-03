import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getVisibleQuiz, getAttempt, getStudentCumulativeTotal } from "@/lib/quiz";
import { QUIZ_MAX_TAB_SWITCHES } from "@/lib/quiz-constants";
import { prisma } from "@/lib/prisma";
import { CountUp } from "@/components/CountUp";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { ReportDownloadButton } from "@/components/reports/ReportDownloadButton";

function headline(accuracy: number) {
  if (accuracy >= 80) return { title: "Great Job!", sub: "You've successfully completed the quiz." };
  if (accuracy >= 50) return { title: "Nice Work!", sub: "Quiz complete - solid effort." };
  return { title: "Quiz Complete", sub: "Every attempt is practice. Review your answers to learn from it." };
}

/**
 * Quiz result. Read-only: the score and points were fixed when the attempt was
 * submitted (or failed) - this page never awards anything, so reloading it
 * cannot change a balance. "ArenaPoints earned" is this attempt's recorded
 * score; the balance is the student's program total, which already includes it.
 */
export default async function QuizResultPage({ params }: PageProps<"/quiz/[id]/result">) {
  const { id } = await params;
  const student = (await getCurrentStudent())!;

  const [quiz, attempt] = await Promise.all([getVisibleQuiz(id), getAttempt(student.id, id)]);
  if (!quiz) notFound();

  if (!attempt) redirect(`/quiz/${id}`);
  if (attempt.status === "IN_PROGRESS") redirect(`/quiz/${id}/q/0`);

  const [correctCount, balance] = await Promise.all([
    prisma.attemptAnswer.count({ where: { attemptId: attempt.id, isCorrect: true } }),
    student.programId ? getStudentCumulativeTotal(student.id, student.programId) : Promise.resolve(attempt.score),
  ]);
  const failed = attempt.status === "FAILED";
  const total = attempt.totalQuestions;
  const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;
  const earned = attempt.score;

  const actions = (
    <nav className="sa-qr-actions" aria-label="What next">
      <Link href="/dashboard#quizzes" className="sa-qr-btn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
        Return to Quizzes
      </Link>
      <Link href="/dashboard/leaderboard" className="sa-qr-btn is-primary">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
        </svg>
        View Leaderboard
      </Link>
      {failed ? (
        <span className="sa-qr-btn is-disabled" aria-disabled="true" title="Answers aren't available for a failed quiz">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
            <path d="M4 4l16 16" />
          </svg>
          Review Answers
        </span>
      ) : (
        <Link href={`/quiz/${id}/answers`} className="sa-qr-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
            <circle cx="12" cy="12" r="2.75" />
          </svg>
          Review Answers
        </Link>
      )}
    </nav>
  );

  if (failed) {
    return (
      <section className="sa-qr is-failed" aria-labelledby="sa-qr-title">
        <div className="sa-qr-badge is-failed" aria-hidden>
          <svg viewBox="0 0 64 72" fill="none">
            <path d="M32 4 8 13v18c0 17 10.5 29.5 24 35 13.5-5.5 24-18 24-35V13L32 4Z" />
            <path d="m24 28 16 16M40 28 24 44" strokeWidth="4" strokeLinecap="round" />
          </svg>
        </div>
        <p className="sa-qr-eyebrow">Quiz failed</p>
        <h1 id="sa-qr-title" className="sa-qr-title">{quiz.title}</h1>
        <p className="sa-qr-sub">
          This attempt was stopped by the anti-cheat rules. It counts as your one attempt for this quiz.
        </p>

        <div className="sa-qr-stats">
          <div className="sa-qr-stat">
            <span className="sa-qr-stat-icon is-red" aria-hidden>!</span>
            <span className="min-w-0">
              <span className="sa-qr-stat-label">Reason</span>
              <span className="sa-qr-stat-value is-text">{attempt.failureReason ?? "Failed"}</span>
            </span>
          </div>
          <div className="sa-qr-stat">
            <span className="sa-qr-stat-icon" aria-hidden>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18" /></svg>
            </span>
            <span>
              <span className="sa-qr-stat-label">Tab switches</span>
              <span className="sa-qr-stat-value">
                {attempt.tabSwitchCount} / {QUIZ_MAX_TAB_SWITCHES + 1}
              </span>
            </span>
          </div>
          <div className="sa-qr-stat">
            <span className="sa-qr-stat-icon" aria-hidden>
              <svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="12" width="4" height="8" rx="1" /><rect x="10" y="7" width="4" height="13" rx="1" /><rect x="16" y="4" width="4" height="16" rx="1" /></svg>
            </span>
            <span>
              <span className="sa-qr-stat-label">Recorded score</span>
              <span className="sa-qr-stat-value">
                {attempt.score} / {total}
              </span>
            </span>
          </div>
        </div>
        <p className="sa-qr-note">
          <ArenaPointIcon size="xs" /> No ArenaPoints were awarded for this quiz.
        </p>
        {actions}
      </section>
    );
  }

  const h = headline(accuracy);
  return (
    <section className="sa-qr" aria-labelledby="sa-qr-title">
      <div className="sa-qr-badge" aria-hidden>
        <svg className="sa-qr-laurel is-left" viewBox="0 0 40 70" fill="currentColor">
          <path d="M30 66C14 58 6 44 8 26c4 14 12 26 24 36z" opacity=".55" />
          <ellipse cx="9" cy="20" rx="4" ry="9" transform="rotate(-20 9 20)" />
          <ellipse cx="6" cy="36" rx="4" ry="9" transform="rotate(-50 6 36)" />
          <ellipse cx="11" cy="51" rx="4" ry="9" transform="rotate(-70 11 51)" />
          <ellipse cx="17" cy="10" rx="3.5" ry="7" transform="rotate(10 17 10)" />
        </svg>
        <svg className="sa-qr-shield" viewBox="0 0 64 72" fill="none">
          <path d="M32 4 8 13v18c0 17 10.5 29.5 24 35 13.5-5.5 24-18 24-35V13L32 4Z" />
          <path d="M23 22h18v7a9 9 0 0 1-18 0v-7ZM23 25h-4v2a5 5 0 0 0 5 5M41 25h4v2a5 5 0 0 1-5 5M32 38v6M26 48h12" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <svg className="sa-qr-laurel is-right" viewBox="0 0 40 70" fill="currentColor">
          <path d="M30 66C14 58 6 44 8 26c4 14 12 26 24 36z" opacity=".55" />
          <ellipse cx="9" cy="20" rx="4" ry="9" transform="rotate(-20 9 20)" />
          <ellipse cx="6" cy="36" rx="4" ry="9" transform="rotate(-50 6 36)" />
          <ellipse cx="11" cy="51" rx="4" ry="9" transform="rotate(-70 11 51)" />
          <ellipse cx="17" cy="10" rx="3.5" ry="7" transform="rotate(10 17 10)" />
        </svg>
      </div>
      <p className="sa-qr-eyebrow">Quiz complete</p>
      <h1 id="sa-qr-title" className="sa-qr-title">{h.title}</h1>
      <p className="sa-qr-sub">
        {h.sub} <span className="sa-qr-quizname">{quiz.title}</span>
      </p>

      <div className="sa-qr-stats">
        <div className="sa-qr-stat">
          <span className="sa-qr-stat-icon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="12" width="4" height="8" rx="1" /><rect x="10" y="7" width="4" height="13" rx="1" /><rect x="16" y="4" width="4" height="16" rx="1" /></svg>
          </span>
          <span>
            <span className="sa-qr-stat-label">Your Score</span>
            <span className="sa-qr-stat-value is-violet" data-testid="result-score">
              <CountUp value={attempt.score} /> / {total}
            </span>
          </span>
        </div>
        <div className="sa-qr-stat">
          <span className="sa-qr-stat-icon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /><path d="m12 12 7-7" strokeLinecap="round" /></svg>
          </span>
          <span>
            <span className="sa-qr-stat-label">Accuracy</span>
            <span className="sa-qr-stat-value">{accuracy}%</span>
          </span>
        </div>
        <div className="sa-qr-stat">
          <span className="sa-qr-stat-icon is-coin">
            <ArenaPointIcon size="lg" />
          </span>
          <span>
            <span className="sa-qr-stat-label">ArenaPoints Earned</span>
            <span className="sa-qr-stat-value is-gold" data-testid="result-earned">
              +<CountUp value={earned} />
            </span>
          </span>
        </div>
      </div>

      <ul className="sa-qr-summary" aria-label="Answer summary">
        <li>
          <span className="sa-qr-dot is-good" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          </span>
          <span><b className="is-good">{correctCount}</b> Correct</span>
        </li>
        <li>
          <span className="sa-qr-dot is-bad" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round"><path d="m7 7 10 10M17 7 7 17" /></svg>
          </span>
          <span><b>{Math.max(0, total - correctCount)}</b> Incorrect</span>
        </li>
        <li>
          <span className="sa-qr-dot" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 1.5" /></svg>
          </span>
          <span><b>{total}</b> Questions</span>
        </li>
      </ul>

      <p className="sa-qr-balance">
        Your balance now
        <span className="sa-qr-balance-value" data-testid="result-balance">
          <ArenaPointIcon size="sm" />
          <CountUp value={balance} />
        </span>
        ArenaPoints
      </p>

      {actions}
      {/* Academic Report: the student's own submitted answers as a PDF for the
          college LMS. Only for a submitted (COMPLETED) attempt - the failed
          branch above has no such action, and the route re-checks it. Reading
          only: downloading never changes the attempt, the score or points. */}
      <div className="sa-qr-report">
        <ReportDownloadButton
          href={`/quiz/${id}/report`}
          label="Download My Submission (PDF)"
          className="sa-qr-btn is-small"
          align="center"
        />
      </div>
    </section>
  );
}
