import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { isExecutionConfigured } from "@/lib/algorithms/runner";
import { listPrograms } from "@/lib/programs";
import { listSubjectsWithGroups } from "@/lib/subjects";
import { ChallengeBuilder, type BuilderInitial } from "@/components/algorithms/builder/ChallengeBuilder";
import { archiveAlgorithm, deleteAlgorithm, restoreAlgorithm, unpublishAlgorithm } from "../actions";
import "@/app/algorithms.css";

const NOTICES: Record<string, string> = {
  unpublished: "Unpublished. Students can no longer open or submit it. Their past submissions are kept.",
  archived: "Archived. Students can't see it any more; submissions are kept.",
  restored: "Restored as a draft.",
};
const ERRORS: Record<string, string> = {
  hassubmissions: "Students have already submitted to this challenge, so it can't be deleted. Archive it instead (history is kept).",
};

/**
 * The Challenge Builder: one three-step editor (Challenge -> Test cases ->
 * Review & publish) for new and existing challenges. Everything is loaded here
 * once; the builder autosaves through [id]/builder-actions.ts.
 */
export default async function AdminAlgorithmBuilderPage({ params, searchParams }: PageProps<"/admin/algorithms/[id]">) {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  const { id } = await params;
  const search = await searchParams;

  const challenge = await prisma.algorithmChallenge.findUnique({
    where: { id },
    include: {
      targetGroups: { select: { groupId: true } },
      publishedRevision: { select: { number: true } },
      _count: { select: { submissions: true } },
      revisions: { orderBy: { number: "desc" }, take: 1, include: { testCases: { orderBy: { order: "asc" } } } },
    },
  });
  if (!challenge || challenge.revisions.length === 0) notFound();
  const rev = challenge.revisions[0];

  const programs = await listPrograms();
  const programOptions = await Promise.all(
    programs.map(async (p) => ({
      id: p.id,
      name: p.name,
      subjects: (await listSubjectsWithGroups(p.id)).map((s) => ({ id: s.id, name: s.name, groups: s.groups.map((g) => ({ id: g.id, name: g.name })) })),
    }))
  );

  const initial: BuilderInitial = {
    challengeId: challenge.id,
    version: challenge.updatedAt.toISOString(),
    status: challenge.status,
    frozen: rev.frozen,
    revisionId: rev.id,
    hasPublishedVersion: !!challenge.publishedRevisionId,
    publishedIsLatest: challenge.publishedRevisionId === rev.id,
    submissions: challenge._count.submissions,
    validatedAt: rev.validatedAt ? rev.validatedAt.toISOString() : null,
    fields: {
      title: rev.title,
      description: rev.description,
      difficulty: rev.difficulty,
      inputFormat: rev.inputFormat,
      outputFormat: rev.outputFormat,
      constraints: rev.constraints,
      starterCode: rev.starterCode,
      referenceSolution: rev.referenceSolution,
      timeLimitMs: rev.timeLimitMs,
      memoryLimitMb: rev.memoryLimitMb,
    },
    audience: { programId: challenge.programId, subjectId: challenge.subjectId, groupIds: challenge.targetGroups.map((t) => t.groupId) },
    cases: rev.testCases.map((c) => ({
      key: c.id,
      id: c.id,
      input: c.input,
      expectedOutput: c.expectedOutput,
      isHidden: c.isHidden,
      isEnabled: c.isEnabled,
      explanation: c.explanation,
      note: c.note,
    })),
    programs: programOptions,
    executionConfigured: isExecutionConfigured(),
    justCreated: search?.created === "1",
    notice: typeof search?.saved === "string" ? NOTICES[search.saved] ?? null : null,
    error: typeof search?.error === "string" ? ERRORS[search.error] ?? null : null,
  };

  return (
    <ChallengeBuilder
      // A new revision (Edit / Discard) or a status change made elsewhere starts the builder fresh.
      key={`${rev.id}:${rev.frozen}:${challenge.status}`}
      initial={initial}
      menuActions={{
        unpublish: unpublishAlgorithm.bind(null, id),
        archive: archiveAlgorithm.bind(null, id),
        restore: restoreAlgorithm.bind(null, id),
        remove: deleteAlgorithm.bind(null, id),
      }}
    />
  );
}
