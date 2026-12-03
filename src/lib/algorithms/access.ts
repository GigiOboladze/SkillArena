import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { getStaffWith } from "@/lib/staff-guard";

/** The Super Admin (the only role with algorithms.manage), or null. */
export function getAlgorithmsAdmin() {
  return getStaffWith("algorithms.manage");
}

/**
 * Where-fragment for the challenges this student may see - the same rule as
 * quizzes (src/lib/subjects.ts eligibleHomeworkWhere):
 *   published + has a published revision
 *   + belongs to the student's CURRENT program
 *   + the student's group for the challenge's subject is a target group.
 * A student with no program or no grouped subject sees nothing.
 */
export async function eligibleChallengeWhere(student: { id: string; programId: string | null }): Promise<Prisma.AlgorithmChallengeWhereInput> {
  if (!student.programId) return { id: "__no_program__" };
  const memberships = await prisma.studentSubjectGroup.findMany({
    where: { studentId: student.id, groupId: { not: null }, subject: { programId: student.programId } },
    select: { subjectId: true, groupId: true },
  });
  if (memberships.length === 0) return { id: "__no_memberships__" };
  return {
    status: "PUBLISHED",
    publishedRevisionId: { not: null },
    programId: student.programId,
    OR: memberships.map((m) => ({ subjectId: m.subjectId, targetGroups: { some: { groupId: m.groupId as string } } })),
  };
}

/**
 * Exactly what a student may load for one challenge: the published revision's
 * statement and its PUBLIC, enabled test cases. The reference solution and
 * hidden cases are never selected - they cannot leak into page data because
 * they are never read on this path.
 */
export async function getStudentChallenge(student: { id: string; programId: string | null }, challengeId: string) {
  const where = await eligibleChallengeWhere(student);
  return prisma.algorithmChallenge.findFirst({
    where: { AND: [where, { id: challengeId }] },
    select: {
      id: true,
      subject: { select: { name: true } },
      publishedRevision: {
        select: {
          id: true,
          number: true,
          title: true,
          description: true,
          inputFormat: true,
          outputFormat: true,
          constraints: true,
          difficulty: true,
          language: true,
          starterCode: true,
          timeLimitMs: true,
          memoryLimitMb: true,
          testCases: {
            where: { isEnabled: true, isHidden: false },
            orderBy: { order: "asc" },
            select: { id: true, input: true, expectedOutput: true, explanation: true },
          },
          _count: { select: { testCases: { where: { isEnabled: true } } } },
        },
      },
    },
  });
}
export type StudentChallenge = NonNullable<Awaited<ReturnType<typeof getStudentChallenge>>>;
