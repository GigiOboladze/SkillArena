"use server";

import { redirect, notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { ALGO_LIMITS, DEFAULT_STARTER_CODE } from "@/lib/algorithms/constants";
import type { AlgorithmDifficulty } from "@/generated/prisma/client";

/**
 * Super Admin authoring actions for coding challenges. Every action re-checks
 * the algorithms.manage capability server-side (SUPER_ADMIN only - see
 * src/lib/authz.ts); hiding the UI is never what protects them.
 *
 * Creating a challenge makes a draft (revision 1) and opens the Challenge
 * Builder, which autosaves from then on (see [id]/builder-actions.ts).
 */

async function requireAdmin() {
  const admin = await getAlgorithmsAdmin();
  if (!admin) notFound();
  return admin;
}

async function requireChallenge(id: string) {
  const challenge = await prisma.algorithmChallenge.findUnique({ where: { id }, select: { id: true, programId: true, subjectId: true, status: true, publishedRevisionId: true } });
  if (!challenge) notFound();
  return challenge;
}

const text = (fd: FormData, key: string, max: number = ALGO_LIMITS.textChars) =>
  String(fd.get(key) ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").slice(0, max);
const DIFFICULTIES: AlgorithmDifficulty[] = ["EASY", "MEDIUM", "HARD"];
const difficulty = (v: FormDataEntryValue | null): AlgorithmDifficulty =>
  DIFFICULTIES.includes(v as AlgorithmDifficulty) ? (v as AlgorithmDifficulty) : "EASY";

function touch(challengeId: string) {
  revalidatePath(`/admin/algorithms/${challengeId}`);
  revalidatePath("/admin/algorithms");
  revalidatePath("/dashboard/algorithms");
}

// ---------------------------------------------------------------------------
// Create
export async function createAlgorithm(formData: FormData) {
  const admin = await requireAdmin();
  const title = text(formData, "title", ALGO_LIMITS.titleChars).trim();
  const programId = String(formData.get("programId") || "");
  const subjectId = String(formData.get("subjectId") || "");
  if (!title) redirect(`/admin/algorithms/new?program=${programId}&error=title`);

  const program = await prisma.program.findUnique({ where: { id: programId }, select: { id: true } });
  if (!program) redirect("/admin/algorithms/new?error=program");
  if (!subjectId) redirect(`/admin/algorithms/new?program=${programId}&error=subjectRequired`);
  const subject = await prisma.subject.findFirst({ where: { id: subjectId, programId }, select: { id: true } });
  if (!subject) redirect(`/admin/algorithms/new?program=${programId}&error=subject`);

  const challenge = await prisma.algorithmChallenge.create({
    data: {
      programId,
      subjectId,
      authorId: admin.id,
      revisions: { create: { number: 1, title, difficulty: difficulty(formData.get("difficulty")), starterCode: DEFAULT_STARTER_CODE } },
    },
  });
  revalidatePath("/admin/algorithms");
  redirect(`/admin/algorithms/${challenge.id}?created=1`);
}

// ---------------------------------------------------------------------------
// Challenge management (Actions menu). Editing, checking and publishing live in
// [id]/builder-actions.ts (the Challenge Builder).
export async function unpublishAlgorithm(challengeId: string) {
  await requireAdmin();
  await requireChallenge(challengeId);
  await prisma.algorithmChallenge.update({ where: { id: challengeId }, data: { status: "DRAFT" } });
  touch(challengeId);
  redirect(`/admin/algorithms/${challengeId}?saved=unpublished`);
}

export async function archiveAlgorithm(challengeId: string) {
  await requireAdmin();
  await requireChallenge(challengeId);
  await prisma.algorithmChallenge.update({ where: { id: challengeId }, data: { status: "ARCHIVED" } });
  touch(challengeId);
  redirect(`/admin/algorithms/${challengeId}?saved=archived`);
}

export async function restoreAlgorithm(challengeId: string) {
  await requireAdmin();
  await requireChallenge(challengeId);
  await prisma.algorithmChallenge.update({ where: { id: challengeId }, data: { status: "DRAFT" } });
  touch(challengeId);
  redirect(`/admin/algorithms/${challengeId}?saved=restored`);
}

/** Deleting is only for challenges no student ever submitted to - otherwise archive keeps the history. */
export async function deleteAlgorithm(challengeId: string) {
  await requireAdmin();
  await requireChallenge(challengeId);
  const submissions = await prisma.algorithmSubmission.count({ where: { challengeId } });
  if (submissions > 0) redirect(`/admin/algorithms/${challengeId}?error=hassubmissions`);
  await prisma.algorithmChallenge.delete({ where: { id: challengeId } });
  revalidatePath("/admin/algorithms");
  redirect("/admin/algorithms?deleted=1");
}
