import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getVisibleQuiz, getAttempt, getOrCreateAttemptAnswer, remainingSeconds } from "@/lib/quiz";
import { QUIZ_QUESTION_POINTS } from "@/lib/quiz-constants";
import { prisma } from "@/lib/prisma";
import { ArenaPointIcon } from "@/components/ArenaPointIcon";
import { selectAnswer } from "../../actions";
import { QuestionTabSwitches, QuestionTimer } from "./QuestionClientControls";

/** At most this many progress segments; longer quizzes get a continuous bar. */
const MAX_SEGMENTS = 20;

export default async function QuizQuestionPage({
  params,
}: PageProps<"/quiz/[id]/q/[index]">) {
  const { id, index: indexParam } = await params;
  const index = Number(indexParam);

  const student = (await getCurrentStudent())!;
  // Independent reads - run together rather than one after the other.
  const [quiz, attempt] = await Promise.all([getVisibleQuiz(id), getAttempt(student.id, id)]);
  if (!quiz) notFound();

  if (!attempt) redirect(`/quiz/${id}`);
  if (attempt.status !== "IN_PROGRESS") redirect(`/quiz/${id}/result`);

  const total = quiz.questions.length;
  if (!Number.isInteger(index) || index < 0 || index >= total) {
    redirect(`/quiz/${id}`);
  }

  const question = quiz.questions[index];
  // Context line (program · group) - display only.
  const [attemptAnswer, subject, membership] = await Promise.all([
    getOrCreateAttemptAnswer(attempt.id, question.id),
    quiz.subjectId
      ? prisma.subject.findUnique({ where: { id: quiz.subjectId }, select: { name: true, program: { select: { name: true } } } })
      : null,
    quiz.subjectId
      ? prisma.studentSubjectGroup.findFirst({
          where: { studentId: student.id, subjectId: quiz.subjectId },
          select: { group: { select: { name: true } } },
        })
      : null,
  ]);
  const remaining = remainingSeconds(attemptAnswer.deadlineAt);
  const expired = remaining <= 0;

  const isLast = index === total - 1;
  const nextHref = isLast ? `/quiz/${id}/review` : `/quiz/${id}/q/${index + 1}`;
  const position = index + 1;
  const percent = Math.round((position / total) * 100);
  const segmented = total <= MAX_SEGMENTS;
  const context = [subject?.program.name, membership?.group?.name ?? subject?.name].filter(Boolean).join(" · ");

  return (
    <article className="sa-qt" aria-labelledby="sa-qt-question">
      <header className="sa-qt-head">
        <span className="sa-qt-subject-icon" aria-hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="sa-qt-title">{quiz.title}</p>
          {context && <p className="sa-qt-context">{context}</p>}
        </div>
        <div className="sa-qt-reward">
          <ArenaPointIcon size="md" />
          <span className="flex flex-col leading-tight">
            <strong>
              +{QUIZ_QUESTION_POINTS} ArenaPoint{QUIZ_QUESTION_POINTS === 1 ? "" : "s"}
            </strong>
            <small>per correct answer</small>
          </span>
        </div>
      </header>

      <div className="sa-qt-progress">
        <div className="sa-qt-progress-main">
          <span className="sa-qt-progress-label">
            Question {position} of {total}
          </span>
          <div
            className="sa-qt-bar"
            role="progressbar"
            aria-label="Quiz progress"
            aria-valuemin={1}
            aria-valuemax={total}
            aria-valuenow={position}
            aria-valuetext={`Question ${position} of ${total}`}
          >
            {segmented ? (
              Array.from({ length: total }, (_, i) => <span key={i} className={i < position ? "is-done" : ""} />)
            ) : (
              <span className="is-done sa-qt-bar-fill" style={{ width: `${percent}%` }} />
            )}
          </div>
          <span className="sa-qt-progress-pct">{percent}%</span>
        </div>
        <span className="sa-qt-divider" aria-hidden />
        <QuestionTimer initialRemainingSeconds={remaining} expired={expired} nextHref={nextHref} />
      </div>

      <h1 id="sa-qt-question" className="sa-qt-question">
        <span className="sa-qt-num" aria-hidden>
          {position}
        </span>
        <span>{question.text}</span>
      </h1>

      <div className="sa-qt-options" role="group" aria-label="Answers">
        {question.options.map((option) => {
          const selected = attemptAnswer.selectedOptionId === option.id;
          const action = selectAnswer.bind(null, id, question.id, option.id);
          return (
            <form action={action} key={option.id}>
              <button
                type="submit"
                disabled={expired}
                aria-pressed={selected}
                className={`sa-qt-option${selected ? " is-selected" : ""}`}
              >
                <span className="sa-qt-radio" aria-hidden />
                <span className="sa-qt-option-text">{option.text}</span>
              </button>
            </form>
          );
        })}
      </div>

      {expired && (
        <p className="sa-qt-expired" role="status">
          Time&apos;s up for this question - your answer is locked in.
        </p>
      )}

      <footer className="sa-qt-nav">
        {index > 0 ? (
          <Link href={`/quiz/${id}/q/${index - 1}`} className="sa-qt-btn is-ghost">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
            Previous
          </Link>
        ) : (
          <span className="sa-qt-nav-spacer" />
        )}
        <QuestionTabSwitches quizId={id} tabSwitchCount={attempt.tabSwitchCount} />
        <Link href={nextHref} className="sa-qt-btn is-primary">
          {isLast ? "Review answers" : "Next"}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </Link>
      </footer>
    </article>
  );
}
