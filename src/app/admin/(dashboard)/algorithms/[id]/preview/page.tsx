import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { ProblemStatement } from "@/components/algorithms/ProblemStatement";
import { CodeEditor } from "@/components/algorithms/CodeEditor";

/** What a student sees for the LATEST revision - built from public fields only, exactly like the student page. */
export default async function AlgorithmPreviewPage({ params }: PageProps<"/admin/algorithms/[id]/preview">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const { id } = await params;
  const challenge = await prisma.algorithmChallenge.findUnique({
    where: { id },
    select: {
      subject: { select: { name: true } },
      revisions: {
        orderBy: { number: "desc" },
        take: 1,
        select: {
          number: true, title: true, description: true, inputFormat: true, outputFormat: true, constraints: true,
          difficulty: true, starterCode: true, timeLimitMs: true, memoryLimitMb: true,
          testCases: { where: { isEnabled: true, isHidden: false }, orderBy: { order: "asc" }, select: { input: true, expectedOutput: true, explanation: true } },
        },
      },
    },
  });
  const rev = challenge?.revisions[0];
  if (!challenge || !rev) notFound();
  return (
    <section className="sa-al-page">
      <Link href={`/admin/algorithms/${id}`} className="sa-back">&larr; Back to editor</Link>
      <p className="sa-al-notice is-warn">Preview of revision {rev.number} as a student sees it. Hidden test cases and the reference solution are not part of this view.</p>
      <div className="sa-al-ws-grid">
        <ProblemStatement
          headingLevel={1}
          title={rev.title}
          difficulty={rev.difficulty}
          subjectName={challenge.subject?.name ?? null}
          description={rev.description}
          inputFormat={rev.inputFormat}
          outputFormat={rev.outputFormat}
          constraints={rev.constraints}
          examples={rev.testCases}
          timeLimitMs={rev.timeLimitMs}
          memoryLimitMb={rev.memoryLimitMb}
        />
        <div className="sa-al-panel">
          <p className="sa-al-section-label">Starter code</p>
          <CodeEditor value={rev.starterCode} readOnly height={420} ariaLabel="Starter code preview" />
        </div>
      </div>
    </section>
  );
}
