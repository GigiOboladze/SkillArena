import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentAdmin } from "@/lib/session";
import { schoolDateTime } from "@/lib/time-ago";

export default async function StudentAttemptAnswersPage({
  params,
}: PageProps<"/admin/students/[id]/attempts/[attemptId]">) {
  const admin = await getCurrentAdmin();
  if (!admin) notFound();

  const { id, attemptId } = await params;

  // Program ownership check, matching every sibling student page (see
  // students/[id]/page.tsx:51 and students/[id]/edit/page.tsx). The
  // (dashboard) layout only proves "some admin is logged in", not which
  // program they belong to - without this a regular Admin could read another
  // program's student's full answer sheet by visiting this URL directly.
  const student = await prisma.user.findFirst({
    where: { id, role: "STUDENT" },
    select: { programId: true },
  });
  if (!student) notFound();
  if (admin.role !== "SUPER_ADMIN" && student.programId !== admin.programId) notFound();

  const attempt = await prisma.quizAttempt.findFirst({
    // Scoped to this student too, not just the attempt id - an admin
    // guessing/editing the attemptId in the URL can never pull up a
    // different student's answers through this page.
    where: { id: attemptId, studentId: id },
    include: {
      student: { select: { firstName: true, lastName: true, username: true } },
      homework: {
        select: {
          id: true,
          title: true,
          questions: { orderBy: { order: "asc" }, include: { options: { orderBy: { order: "asc" } } } },
        },
      },
      answers: true,
    },
  });
  if (!attempt) notFound();

  const answerByQuestion = new Map(attempt.answers.map((a) => [a.questionId, a]));

  return (
    <div>
      <Link href={`/admin/students/${id}`} className="sa-back">
        &larr; Back to {attempt.student.firstName} {attempt.student.lastName}
      </Link>
      <h1 className="mt-2 text-2xl font-bold">{attempt.homework.title}</h1>
      <p className="mt-1 text-sm text-rahoot-muted">
        @{attempt.student.username} &middot; Score {attempt.score} / {attempt.totalQuestions} &middot;{" "}
        {schoolDateTime(attempt.completedAt ?? attempt.startedAt)}
      </p>

      <ol className="mt-6 flex flex-col gap-2">
        {attempt.homework.questions.map((question, index) => {
          const answer = answerByQuestion.get(question.id);
          const correctOption = question.options.find((o) => o.isCorrect);
          const selectedOption = question.options.find((o) => o.id === answer?.selectedOptionId);

          return (
            <li key={question.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="font-semibold">
                  {index + 1}. {question.text}
                </p>
                <span className={`badge shrink-0 ${answer?.isCorrect ? "badge-success" : "badge-danger"}`}>
                  {answer?.isCorrect ? "Correct" : "Incorrect"}
                </span>
              </div>
              <p className="mt-2 text-sm text-rahoot-muted">Answer: {selectedOption?.text ?? "Not answered"}</p>
              {!answer?.isCorrect && (
                <p className="text-sm text-rahoot-muted">Correct answer: {correctOption?.text}</p>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
