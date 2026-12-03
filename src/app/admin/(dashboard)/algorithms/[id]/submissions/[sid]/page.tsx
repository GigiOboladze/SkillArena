import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { schoolDateTime } from "@/lib/time-ago";
import { SubmissionStatusPill, VerdictPill } from "@/components/algorithms/Badges";
import { CodeEditor } from "@/components/algorithms/CodeEditor";

/** One submission in full - the Super Admin may see hidden cases and outputs. */
export default async function AlgorithmSubmissionDetailPage({ params }: PageProps<"/admin/algorithms/[id]/submissions/[sid]">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const { id, sid } = await params;
  const s = await prisma.algorithmSubmission.findFirst({
    where: { id: sid, challengeId: id },
    include: {
      student: { select: { firstName: true, lastName: true, username: true } },
      revision: { select: { number: true, title: true } },
      results: { orderBy: { ordinal: "asc" }, include: { testCase: { select: { input: true, expectedOutput: true } } } },
    },
  });
  if (!s) notFound();
  return (
    <section className="sa-al-page">
      <Link href={`/admin/algorithms/${id}/submissions`} className="sa-back">&larr; All submissions</Link>
      <div className="sa-al-head">
        <div>
          <h1>{s.student.firstName} {s.student.lastName}</h1>
          <p className="sa-al-sub">@{s.student.username} · {s.revision.title} (revision {s.revision.number}) · {schoolDateTime(s.createdAt)}</p>
        </div>
      </div>
      <div className="sa-al-summary">
        <SubmissionStatusPill value={s.status} />
        <strong>{s.passedCount} / {s.totalCount} tests passed</strong>
        {s.durationMs != null && <span className="sa-al-muted">{s.durationMs} ms</span>}
        {s.message && <span className="sa-al-muted">{s.message}</span>}
      </div>
      <div className="sa-al-panel">
        <p className="sa-al-section-label">Submitted code</p>
        <CodeEditor value={s.sourceCode} readOnly height={360} ariaLabel="Submitted code" />
      </div>
      <div className="sa-al-panel">
        <h2>Test results</h2>
        <div className="sa-al-results mt-3">
          {s.results.map((r) => (
            <details key={r.id} className="sa-al-result" open={r.verdict !== "PASSED"}>
              <summary className="sa-al-result-head">
                Test {r.ordinal}
                <span className={`sa-al-pill ${r.isHidden ? "" : "is-violet"}`}>{r.isHidden ? "Hidden" : "Public"}</span>
                <VerdictPill value={r.verdict} />
                <span className="sa-al-time">{r.durationMs ?? "-"} ms</span>
              </summary>
              <div className="sa-al-result-body">
                <div className="sa-al-io"><span>Input</span><pre>{r.testCase?.input ?? "(test case removed)"}</pre></div>
                <div className="sa-al-io"><span>Expected</span><pre>{r.testCase?.expectedOutput ?? ""}</pre></div>
                <div className="sa-al-io"><span>Student output</span><pre>{r.actualOutput ?? ""}</pre></div>
                {r.errorOutput && <div className="sa-al-io is-wide"><span>Errors</span><pre className="is-err">{r.errorOutput}</pre></div>}
              </div>
            </details>
          ))}
          {s.results.length === 0 && <p className="sa-al-muted">No per-test results{s.status === "INTERNAL_ERROR" ? " - grading failed before any test ran." : "."}</p>}
        </div>
      </div>
    </section>
  );
}
