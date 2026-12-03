import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentStudent } from "@/lib/session";
import { eligibleChallengeWhere } from "@/lib/algorithms/access";
import { DIFFICULTY_LABELS, PROGRESS_LABELS, type ProgressKey } from "@/lib/algorithms/constants";
import { schoolDate } from "@/lib/time-ago";
import { DifficultyPill, ProgressPill } from "@/components/algorithms/Badges";
import { Select } from "@/components/ui/Select";

export const metadata = { title: "Algorithms · SkillArena" };

export default async function StudentAlgorithmsPage({ searchParams }: PageProps<"/dashboard/algorithms">) {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  const search = await searchParams;
  const q = typeof search?.q === "string" ? search.q.trim().slice(0, 80) : "";
  const subjectFilter = typeof search?.subject === "string" ? search.subject : "";
  const difficultyFilter = typeof search?.difficulty === "string" && search.difficulty in DIFFICULTY_LABELS ? search.difficulty : "";
  const statusFilter = typeof search?.status === "string" && search.status in PROGRESS_LABELS ? (search.status as ProgressKey) : "";

  const where = await eligibleChallengeWhere(student);
  const challenges = await prisma.algorithmChallenge.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      subject: { select: { id: true, name: true } },
      publishedRevision: { select: { title: true, difficulty: true, language: true } },
    },
  });
  const mine = challenges.length
    ? await prisma.algorithmSubmission.findMany({
        where: { studentId: student.id, challengeId: { in: challenges.map((c) => c.id) } },
        select: { challengeId: true, status: true, passedCount: true, totalCount: true, createdAt: true },
      })
    : [];

  const rows = challenges
    .filter((c) => c.publishedRevision)
    .map((c) => {
      const subs = mine.filter((s) => s.challengeId === c.id);
      const best = subs.reduce<(typeof subs)[number] | null>((b, s) => {
        const r = s.totalCount ? s.passedCount / s.totalCount : 0;
        const br = b && b.totalCount ? b.passedCount / b.totalCount : -1;
        return r > br ? s : b;
      }, null);
      const progress: ProgressKey = subs.some((s) => s.status === "ACCEPTED")
        ? "SOLVED"
        : subs.some((s) => s.passedCount > 0)
          ? "PARTIAL"
          : subs.length
            ? "ATTEMPTED"
            : "NOT_STARTED";
      const last = subs.reduce<Date | null>((d, s) => (!d || s.createdAt > d ? s.createdAt : d), null);
      return { ...c, rev: c.publishedRevision!, progress, best, last };
    });

  const subjects = [...new Map(rows.filter((r) => r.subject).map((r) => [r.subject!.id, r.subject!.name])).entries()];
  const visible = rows.filter(
    (r) =>
      (!q || r.rev.title.toLowerCase().includes(q.toLowerCase())) &&
      (!subjectFilter || r.subject?.id === subjectFilter) &&
      (!difficultyFilter || r.rev.difficulty === difficultyFilter) &&
      (!statusFilter || r.progress === statusFilter)
  );
  const solved = rows.filter((r) => r.progress === "SOLVED").length;

  return (
    <section className="sa-al-page">
      <div className="sa-al-head">
        <div>
          <h1>Algorithms</h1>
          <p className="sa-al-sub">
            Solve coding challenges in JavaScript. Your code runs against test cases automatically.
            {rows.length > 0 && ` You've solved ${solved} of ${rows.length}.`}
          </p>
        </div>
      </div>

      {rows.length > 0 && (
        <form method="get" className="sa-al-filters" role="search">
          <input type="search" name="q" defaultValue={q} placeholder="Search by title…" className="sa-al-input" aria-label="Search challenges" />
          <Select name="subject" defaultValue={subjectFilter} className="sa-al-input" aria-label="Subject">
            <option value="">All subjects</option>
            {subjects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <Select name="difficulty" defaultValue={difficultyFilter} className="sa-al-input" aria-label="Difficulty">
            <option value="">Any difficulty</option>
            {Object.entries(DIFFICULTY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select name="status" defaultValue={statusFilter} className="sa-al-input" aria-label="Status">
            <option value="">Any status</option>
            {Object.entries(PROGRESS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <button type="submit" className="sa-al-btn">Filter</button>
          {(q || subjectFilter || difficultyFilter || statusFilter) && <Link href="/dashboard/algorithms" className="sa-al-btn is-ghost">Clear</Link>}
        </form>
      )}

      {rows.length === 0 ? (
        <div className="sa-al-panel sa-al-empty">
          <strong>No challenges yet</strong>
          When your lecturers publish coding challenges for your group, they&apos;ll appear here.
        </div>
      ) : visible.length === 0 ? (
        <div className="sa-al-panel sa-al-empty">
          <strong>Nothing matches these filters</strong>
          <Link href="/dashboard/algorithms" className="underline">Show all challenges</Link>
        </div>
      ) : (
        <div className="sa-al-cards">
          {visible.map((r) => {
            const pct = r.best && r.best.totalCount ? Math.round((r.best.passedCount / r.best.totalCount) * 100) : 0;
            return (
              <article key={r.id} className="sa-al-card">
                <div className="sa-al-card-meta">
                  <DifficultyPill value={r.rev.difficulty} />
                  <span className="sa-al-pill">JavaScript</span>
                  {r.subject && <span className="sa-al-pill">{r.subject.name}</span>}
                </div>
                <h3>
                  <Link href={`/dashboard/algorithms/${r.id}`}>{r.rev.title}</Link>
                </h3>
                <div>
                  <div className={`sa-al-progress ${r.progress === "SOLVED" ? "is-solved" : ""}`} aria-hidden>
                    <span style={{ width: `${r.progress === "SOLVED" ? 100 : pct}%` }} />
                  </div>
                </div>
                <div className="sa-al-card-foot">
                  <ProgressPill value={r.progress} />
                  <span>
                    {r.best ? `Best ${r.best.passedCount}/${r.best.totalCount}` : "No submissions"}
                    {r.last && ` · ${schoolDate(r.last)}`}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
