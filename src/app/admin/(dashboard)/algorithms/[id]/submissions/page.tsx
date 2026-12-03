import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { recoverStaleSubmissions } from "@/lib/algorithms/judge";
import { schoolDateTime } from "@/lib/time-ago";
import { SubmissionStatusPill } from "@/components/algorithms/Badges";

const PAGE_SIZE = 50;

export default async function AlgorithmSubmissionsPage({ params, searchParams }: PageProps<"/admin/algorithms/[id]/submissions">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const { id } = await params;
  const search = await searchParams;
  const page = Math.max(1, Number(search?.page) || 1);
  await recoverStaleSubmissions();

  const challenge = await prisma.algorithmChallenge.findUnique({
    where: { id },
    select: { revisions: { orderBy: { number: "desc" }, take: 1, select: { title: true } }, _count: { select: { submissions: true } } },
  });
  if (!challenge) notFound();
  const [submissions, solvedBy] = await Promise.all([
    prisma.algorithmSubmission.findMany({
      where: { challengeId: id },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, status: true, passedCount: true, totalCount: true, durationMs: true, createdAt: true,
        revision: { select: { number: true } },
        student: { select: { firstName: true, lastName: true, username: true } },
      },
    }),
    prisma.algorithmSubmission.findMany({ where: { challengeId: id, status: "ACCEPTED" }, distinct: ["studentId"], select: { studentId: true } }),
  ]);
  const pages = Math.max(1, Math.ceil(challenge._count.submissions / PAGE_SIZE));

  return (
    <section className="sa-al-page">
      <Link href={`/admin/algorithms/${id}`} className="sa-back">&larr; Back to editor</Link>
      <div className="sa-al-head">
        <div>
          <h1>Submissions</h1>
          <p className="sa-al-sub">{challenge.revisions[0]?.title} · {challenge._count.submissions} submissions · solved by {solvedBy.length} student{solvedBy.length === 1 ? "" : "s"}</p>
        </div>
      </div>
      <div className="sa-al-panel">
        {submissions.length === 0 ? (
          <div className="sa-al-empty"><strong>No submissions yet</strong>They appear here as students submit.</div>
        ) : (
          <table className="sa-al-table">
            <thead>
              <tr><th>Student</th><th>Status</th><th>Passed</th><th>Revision</th><th>Run time</th><th>Submitted</th></tr>
            </thead>
            <tbody>
              {submissions.map((s) => (
                <tr key={s.id}>
                  <td className="sa-al-title-cell">
                    <Link href={`/admin/algorithms/${id}/submissions/${s.id}`}>{s.student.firstName} {s.student.lastName}</Link>
                    <div className="sa-al-muted text-xs">@{s.student.username}</div>
                  </td>
                  <td data-label="Status"><SubmissionStatusPill value={s.status} /></td>
                  <td data-label="Passed" className="sa-al-num">{s.passedCount}/{s.totalCount}</td>
                  <td data-label="Revision" className="sa-al-num">{s.revision.number}</td>
                  <td data-label="Run time" className="sa-al-num">{s.durationMs != null ? `${s.durationMs} ms` : "-"}</td>
                  <td data-label="Submitted" className="sa-al-num">{schoolDateTime(s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <div className="sa-al-actions mt-4">
            {page > 1 && <Link className="sa-al-btn is-sm" href={`?page=${page - 1}`}>Newer</Link>}
            <span className="sa-al-muted text-sm">Page {page} of {pages}</span>
            {page < pages && <Link className="sa-al-btn is-sm" href={`?page=${page + 1}`}>Older</Link>}
          </div>
        )}
      </div>
    </section>
  );
}
