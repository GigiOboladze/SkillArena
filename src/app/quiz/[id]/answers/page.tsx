import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { getVisibleQuiz, getAttempt } from "@/lib/quiz";
import { prisma } from "@/lib/prisma";

/**
 * Post-submission answer review: every question with the student's own
 * answer, whether it was right, and the correct answer. Only for a COMPLETED
 * attempt (the same rule the old inline list on the result page used) - an
 * in-progress attempt never reaches this, and a failed one shows no answers.
 */
export default async function QuizAnswersPage({ params }: PageProps<"/quiz/[id]/answers">) {
  const { id } = await params;
  const student = (await getCurrentStudent())!;
  const [quiz, attempt] = await Promise.all([getVisibleQuiz(id), getAttempt(student.id, id)]);
  if (!quiz) notFound();
  if (!attempt) redirect(`/quiz/${id}`);
  if (attempt.status === "IN_PROGRESS") redirect(`/quiz/${id}/q/0`);
  if (attempt.status !== "COMPLETED") redirect(`/quiz/${id}/result`);

  const answers = await prisma.attemptAnswer.findMany({ where: { attemptId: attempt.id } });
  const byQuestion = new Map(answers.map((a) => [a.questionId, a]));

  return (
    <section className="sa-qa-review" aria-labelledby="sa-qa-title">
      <div className="sa-qa-review-head">
        <div>
          <p className="sa-qr-eyebrow">Answer review</p>
          <h1 id="sa-qa-title" className="sa-qa-review-title">{quiz.title}</h1>
        </div>
        <Link href={`/quiz/${id}/result`} className="sa-qr-btn is-small">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
          Back to results
        </Link>
      </div>

      <ol className="sa-qa-list">
        {quiz.questions.map((question, index) => {
          const answer = byQuestion.get(question.id);
          const correct = !!answer?.isCorrect;
          const selected = question.options.find((o) => o.id === answer?.selectedOptionId);
          const right = question.options.find((o) => o.isCorrect);
          return (
            <li key={question.id} className={`sa-qa-item ${correct ? "is-good" : "is-bad"}`}>
              <div className="sa-qa-item-head">
                <span className="sa-qt-num">{index + 1}</span>
                <p className="sa-qa-q">{question.text}</p>
                <span className={`sa-qa-badge ${correct ? "is-good" : "is-bad"}`}>{correct ? "Correct" : "Incorrect"}</span>
              </div>
              <p className="sa-qa-line">
                <span>Your answer</span>
                <strong className={correct ? "is-good" : "is-bad"}>{selected?.text ?? "Not answered"}</strong>
              </p>
              {!correct && right && (
                <p className="sa-qa-line">
                  <span>Correct answer</span>
                  <strong className="is-good">{right.text}</strong>
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
