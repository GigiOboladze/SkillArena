import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getStaffWith } from "@/lib/staff-guard";
import { isFullAdmin } from "@/lib/authz";
import { canManageQuiz } from "@/lib/scope";
import { schoolDateTime } from "@/lib/time-ago";

const STATUS_STYLES: Record<string, string> = {
  IN_PROGRESS: "badge-neutral",
  COMPLETED: "badge-success",
  FAILED: "badge-danger",
};

export default async function QuizResultsPage({
  params,
}: PageProps<"/admin/quizzes/[id]/results">) {
  const admin = await getStaffWith("quizzes.manage");
  if (!admin) notFound();

  const { id } = await params;

  const quiz = await prisma.homework.findFirst({
    where: { id, mode: "QUIZ" },
    include: {
      subject: true,
      quizAttempts: {
        include: { student: { select: { id: true, firstName: true, lastName: true, username: true } } },
        orderBy: [{ score: "desc" }, { startedAt: "asc" }],
      },
      _count: { select: { questions: true } },
    },
  });
  if (!quiz) notFound();
  if (!(await canManageQuiz(admin, quiz.id))) notFound();

  return (
    <div>
      <Link href={`/admin/quizzes/${id}`} className="sa-back">
        &larr; Back to quiz
      </Link>
      <h1 className="mt-1">{quiz.title} - results</h1>
      <p className="mt-1 text-sm text-rahoot-muted">
        {quiz.quizAttempts.length} attempt{quiz.quizAttempts.length === 1 ? "" : "s"}
      </p>

      {quiz.quizAttempts.length === 0 ? (
        <p className="mt-8 text-rahoot-muted">No students have attempted this quiz yet.</p>
      ) : (
        <div className="mt-6 overflow-x-auto">
          <table className="sa-rtable w-full border-separate border-spacing-y-2">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-rahoot-muted">
                <th className="px-3">Student</th>
                <th className="px-3">Status</th>
                <th className="px-3">Score</th>
                <th className="px-3">Tab switches</th>
                <th className="px-3">Reason</th>
                <th className="px-3">Date</th>
              </tr>
            </thead>
            <tbody>
              {quiz.quizAttempts.map((attempt) => (
                <tr key={attempt.id} className="card">
                  <td data-label="Student" className="px-3 py-3 font-semibold">
                    <Link href={isFullAdmin(admin) ? `/admin/students/${attempt.studentId}` : `/admin/my-students/${attempt.studentId}`} className="hover:text-rahoot-red hover:underline">
                      {attempt.student.firstName} {attempt.student.lastName}
                    </Link>
                  </td>
                  <td data-label="Status" className="px-3 py-3">
                    <span className={`badge ${STATUS_STYLES[attempt.status]}`}>{attempt.status}</span>
                  </td>
                  <td data-label="Score" className="px-3 py-3 font-mono">
                    {attempt.score} / {quiz._count.questions}
                  </td>
                  <td data-label="Tab switches" className="px-3 py-3">{attempt.tabSwitchCount}</td>
                  <td data-label="Reason" className="px-3 py-3 text-sm text-rahoot-muted">{attempt.failureReason ?? "-"}</td>
                  <td data-label="Date" className="px-3 py-3 text-sm text-rahoot-muted">
                    {schoolDateTime(attempt.completedAt ?? attempt.startedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
