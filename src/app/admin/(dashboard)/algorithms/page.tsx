import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { isExecutionConfigured } from "@/lib/algorithms/runner";
import { LANGUAGE_LABELS } from "@/lib/algorithms/constants";
import { schoolDate } from "@/lib/time-ago";
import { ChallengeStatusPill, DifficultyPill } from "@/components/algorithms/Badges";
import { IconPlus } from "@/components/student/Icons";

const FILTERS = [
  { key: "active", label: "Active" },
  { key: "published", label: "Published" },
  { key: "draft", label: "Drafts" },
  { key: "archived", label: "Archived" },
] as const;

export default async function AdminAlgorithmsPage({ searchParams }: PageProps<"/admin/algorithms">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const search = await searchParams;
  const filter = FILTERS.some((f) => f.key === search?.status) ? (search?.status as (typeof FILTERS)[number]["key"]) : "active";
  const statusWhere =
    filter === "published" ? { status: "PUBLISHED" as const } : filter === "draft" ? { status: "DRAFT" as const } : filter === "archived" ? { status: "ARCHIVED" as const } : { status: { not: "ARCHIVED" as const } };

  const challenges = await prisma.algorithmChallenge.findMany({
    where: statusWhere,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      publishedRevisionId: true,
      program: { select: { name: true } },
      subject: { select: { name: true } },
      _count: { select: { targetGroups: true, submissions: true } },
      revisions: {
        orderBy: { number: "desc" },
        take: 1,
        select: { id: true, number: true, title: true, difficulty: true, language: true, _count: { select: { testCases: { where: { isEnabled: true } } } } },
      },
    },
  });

  return (
    <section className="sa-al-page">
      <div className="sa-al-head">
        <div>
          <h1>Algorithms</h1>
          <p className="sa-al-sub">JavaScript coding challenges, graded automatically in an isolated sandbox. No ArenaPoints are awarded.</p>
        </div>
        <Link href="/admin/algorithms/new" className="sa-al-btn is-primary">
          <IconPlus /> New algorithm
        </Link>
      </div>

      {!isExecutionConfigured() && (
        <p className="sa-al-notice is-warn" role="status">
          Code execution is not connected on this server (ALGO_RUNNER_URL / ALGO_RUNNER_TOKEN). You can author challenges, but they can&apos;t
          be validated or published, and students can&apos;t run code until a sandbox runner is connected. How to connect one: runner/README.md (on a Windows PC: run setup-code-runner.cmd once).
        </p>
      )}
      {search?.deleted === "1" && <p className="sa-al-notice is-ok" role="status">Challenge deleted.</p>}

      <nav className="sa-al-tabs" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link key={f.key} href={f.key === "active" ? "/admin/algorithms" : `/admin/algorithms?status=${f.key}`} aria-current={filter === f.key ? "page" : undefined}>
            {f.label}
          </Link>
        ))}
      </nav>

      <div className="sa-al-panel">
        {challenges.length === 0 ? (
          <div className="sa-al-empty">
            <strong>No challenges here yet</strong>
            Create your first algorithm to get started.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="sa-al-table">
              <thead>
                <tr>
                  <th>Challenge</th>
                  <th>Difficulty</th>
                  <th>Language</th>
                  <th>Program · Subject</th>
                  <th>Groups</th>
                  <th>Tests</th>
                  <th>Submissions</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {challenges.map((c) => {
                  const rev = c.revisions[0];
                  const pendingChanges = c.status === "PUBLISHED" && rev && rev.id !== c.publishedRevisionId;
                  return (
                    <tr key={c.id}>
                      <td className="sa-al-title-cell">
                        <Link href={`/admin/algorithms/${c.id}`}>{rev?.title ?? "Untitled"}</Link>
                        <div className="sa-al-muted text-xs">
                          Revision {rev?.number ?? 1}
                          {pendingChanges && " · unpublished changes"}
                        </div>
                      </td>
                      <td data-label="Difficulty">{rev && <DifficultyPill value={rev.difficulty} />}</td>
                      <td data-label="Language">{rev ? LANGUAGE_LABELS[rev.language] : "-"}</td>
                      <td data-label="Program · Subject">
                        {c.program.name}
                        <span className="sa-al-muted"> · {c.subject?.name ?? "no subject"}</span>
                      </td>
                      <td data-label="Groups" className="sa-al-num">{c._count.targetGroups}</td>
                      <td data-label="Tests" className="sa-al-num">{rev?._count.testCases ?? 0}</td>
                      <td data-label="Submissions" className="sa-al-num">
                        {c._count.submissions > 0 ? <Link href={`/admin/algorithms/${c.id}/submissions`} className="underline">{c._count.submissions}</Link> : 0}
                      </td>
                      <td data-label="Status"><ChallengeStatusPill value={c.status} /></td>
                      <td data-label="Created" className="sa-al-num">{schoolDate(c.createdAt)}</td>
                      <td data-label="Updated" className="sa-al-num">{schoolDate(c.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
