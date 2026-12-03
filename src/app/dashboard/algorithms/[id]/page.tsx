import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getCurrentStudent } from "@/lib/session";
import { getStudentChallenge } from "@/lib/algorithms/access";
import { isExecutionConfigured } from "@/lib/algorithms/runner";
import { ProblemStatement } from "@/components/algorithms/ProblemStatement";
import { Workspace } from "./Workspace";
import "@/app/algorithms.css";

export default async function StudentAlgorithmPage({ params }: PageProps<"/dashboard/algorithms/[id]">) {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  const { id } = await params;

  // Published + targeted at this student, public data only (see getStudentChallenge).
  const challenge = await getStudentChallenge(student, id);
  const rev = challenge?.publishedRevision;
  if (!challenge || !rev) notFound();

  const draft = await prisma.algorithmDraft.findUnique({
    where: { studentId_challengeId: { studentId: student.id, challengeId: challenge.id } },
    select: { code: true },
  });
  const examples = rev.testCases.map((c) => ({ input: c.input, expectedOutput: c.expectedOutput, explanation: c.explanation }));

  return (
    <section className="sa-al-page">
      <Link href="/dashboard/algorithms" className="sa-back">
        &larr; All challenges
      </Link>
      <Workspace
        challengeId={challenge.id}
        starterCode={rev.starterCode}
        initialCode={draft?.code ?? rev.starterCode}
        examples={examples}
        totalCases={rev._count.testCases}
        executionAvailable={isExecutionConfigured()}
        problem={
          <ProblemStatement
            headingLevel={1}
            title={rev.title}
            difficulty={rev.difficulty}
            subjectName={challenge.subject?.name ?? null}
            description={rev.description}
            inputFormat={rev.inputFormat}
            outputFormat={rev.outputFormat}
            constraints={rev.constraints}
            examples={examples}
            timeLimitMs={rev.timeLimitMs}
            memoryLimitMb={rev.memoryLimitMb}
          />
        }
      />
    </section>
  );
}
