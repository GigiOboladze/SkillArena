"use server";

import { prisma } from "@/lib/prisma";
import { getAlgorithmsAdmin } from "@/lib/algorithms/access";
import { latestRevision, startNewRevision, validateLatestRevision } from "@/lib/algorithms/authoring";
import { ALGO_LIMITS, DIFFICULTY_LABELS } from "@/lib/algorithms/constants";
import type { BuilderFields, CheckResult, DraftPatch, EditResult, PublishResult, SaveResult } from "@/lib/algorithms/builder-types";
import type { AlgorithmDifficulty } from "@/generated/prisma/client";

/**
 * Server side of the Challenge Builder (/admin/algorithms/[id]).
 *
 * Every action re-checks the algorithms.manage capability (SUPER_ADMIN only).
 * Content edits only touch the LATEST revision and only while it isn't frozen
 * (a published revision is frozen - "Edit challenge" starts an editable copy),
 * so students are always graded against exactly what was published.
 *
 * Autosave sends small patches. Each carries the challenge version the client
 * last saw (challenge.updatedAt); if it no longer matches, someone else changed
 * the challenge and NOTHING is written - the editor asks for a reload instead of
 * silently overwriting their work.
 *
 * No revalidatePath here on purpose: every Algorithms page is rendered per
 * request (auth cookies), and a revalidation would re-render the builder under
 * the editor's feet while it is autosaving.
 */

const clean = (v: unknown, max: number) => String(v ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").slice(0, max);
const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const isDifficulty = (v: unknown): v is AlgorithmDifficulty => typeof v === "string" && v in DIFFICULTY_LABELS;
/** Changes to these mean an earlier successful check no longer proves anything. */
const GRADING_FIELDS: (keyof BuilderFields)[] = ["referenceSolution", "timeLimitMs", "memoryLimitMb"];

// ---------------------------------------------------------------------------
// Autosave
export async function saveChallengeDraft(challengeId: string, patch: DraftPatch): Promise<SaveResult> {
  if (!(await getAlgorithmsAdmin())) return { ok: false, code: "forbidden", message: "You don't have access to Algorithms." };
  const id = String(challengeId);
  const challenge = await prisma.algorithmChallenge.findUnique({
    where: { id },
    select: { id: true, programId: true, subjectId: true, status: true, publishedRevisionId: true, updatedAt: true, _count: { select: { submissions: true } } },
  });
  if (!challenge) return { ok: false, code: "notfound", message: "This challenge no longer exists." };
  if (challenge.updatedAt.toISOString() !== String(patch?.base)) {
    return { ok: false, code: "conflict", message: "This challenge was changed somewhere else (another tab or admin). Reload to see the latest version." };
  }
  const rev = await latestRevision(id);
  if (!rev) return { ok: false, code: "notfound", message: "This challenge has no content to edit." };
  if (rev.frozen) return { ok: false, code: "frozen", message: "This version is live. Click “Edit challenge” to make changes." };
  const invalid = (message: string): SaveResult => ({ ok: false, code: "invalid", message });

  // ---- revision fields ----
  const f = patch.fields ?? {};
  const data: Record<string, unknown> = {};
  let gradingChanged = false;
  if ("title" in f) {
    const title = clean(f.title, ALGO_LIMITS.titleChars).trim();
    data.title = title; // may be empty in a draft; publishing requires one
  }
  for (const k of ["description", "inputFormat", "outputFormat", "constraints"] as const) {
    if (k in f) data[k] = clean(f[k], ALGO_LIMITS.textChars);
  }
  if ("difficulty" in f) {
    if (!isDifficulty(f.difficulty)) return invalid("Choose Easy, Medium or Hard.");
    data.difficulty = f.difficulty;
  }
  for (const k of ["starterCode", "referenceSolution"] as const) {
    if (k in f) {
      const code = clean(f[k], ALGO_LIMITS.sourceBytes * 2);
      if (bytes(code) > ALGO_LIMITS.sourceBytes) return invalid("Code is limited to 64 KB.");
      data[k] = code;
    }
  }
  if ("timeLimitMs" in f) {
    const t = Math.round(Number(f.timeLimitMs));
    if (!Number.isFinite(t) || t < ALGO_LIMITS.timeLimitMs.min || t > ALGO_LIMITS.timeLimitMs.max) {
      return invalid(`The time limit must be between ${ALGO_LIMITS.timeLimitMs.min / 1000} and ${ALGO_LIMITS.timeLimitMs.max / 1000} seconds.`);
    }
    data.timeLimitMs = t;
  }
  if ("memoryLimitMb" in f) {
    const m = Math.round(Number(f.memoryLimitMb));
    if (!Number.isFinite(m) || m < ALGO_LIMITS.memoryLimitMb.min || m > ALGO_LIMITS.memoryLimitMb.max) {
      return invalid(`The memory limit must be between ${ALGO_LIMITS.memoryLimitMb.min} and ${ALGO_LIMITS.memoryLimitMb.max} MB.`);
    }
    data.memoryLimitMb = m;
  }
  if (GRADING_FIELDS.some((k) => k in f)) gradingChanged = true;

  // ---- audience (challenge-level) ----
  let audience: { programId: string; subjectId: string | null; groupIds: string[] } | null = null;
  if (patch.audience) {
    const programId = String(patch.audience.programId || challenge.programId);
    const subjectId = patch.audience.subjectId ? String(patch.audience.subjectId) : null;
    const groupIds = [...new Set((patch.audience.groupIds ?? []).map(String))];
    if (programId !== challenge.programId) {
      if (challenge.publishedRevisionId || challenge._count.submissions > 0) return invalid("The program can't change after a challenge has been published.");
      if (!(await prisma.program.findUnique({ where: { id: programId }, select: { id: true } }))) return invalid("That program doesn't exist.");
    }
    if (subjectId) {
      const subject = await prisma.subject.findFirst({ where: { id: subjectId, programId }, select: { groups: { select: { id: true } } } });
      if (!subject) return invalid("That subject isn't part of the chosen program.");
      if (groupIds.some((g) => !subject.groups.some((x) => x.id === g))) return invalid("Some chosen groups aren't part of the subject.");
    } else if (groupIds.length) {
      return invalid("Choose a subject before choosing groups.");
    }
    if (challenge.status === "PUBLISHED" && (!subjectId || groupIds.length === 0)) {
      return invalid("A live challenge needs a subject and at least one group. Unpublish it first to remove everyone.");
    }
    audience = { programId, subjectId, groupIds };
  }

  // ---- test cases ----
  const created: Record<string, string> = {};
  const c = patch.cases;
  let caseOps: null | { upsertExisting: CaseUpsert[]; upsertNew: CaseUpsert[]; remove: string[]; order: string[] } = null;
  if (c) {
    const existing = await prisma.algorithmTestCase.findMany({ where: { revisionId: rev.id }, select: { id: true } });
    const own = new Set(existing.map((x) => x.id));
    const remove = [...new Set((c.remove ?? []).map(String))].filter((x) => own.has(x));
    const upserts = (c.upsert ?? []).slice(0, ALGO_LIMITS.maxTestCases * 2);
    for (const u of upserts) {
      if (u.id && !own.has(String(u.id))) return { ok: false, code: "conflict", message: "A test case was changed somewhere else. Reload to see the latest version." };
      if (bytes(String(u.input ?? "")) > ALGO_LIMITS.caseInputBytes) return invalid("A test input is too long (64 KB max).");
      if (bytes(String(u.expectedOutput ?? "")) > ALGO_LIMITS.caseExpectedBytes) return invalid("An expected output is too long (64 KB max).");
    }
    const upsertNew = upserts.filter((u) => !u.id);
    const total = own.size - remove.length + upsertNew.length;
    if (total > ALGO_LIMITS.maxTestCases) return invalid(`A challenge can have at most ${ALGO_LIMITS.maxTestCases} tests.`);
    caseOps = { upsertExisting: upserts.filter((u) => u.id), upsertNew, remove, order: (c.order ?? []).map(String) };
    gradingChanged = true;
  }

  // ---- write everything in one transaction, guarded by the version ----
  const caseData = (u: CaseUpsert) => ({
    input: clean(u.input, ALGO_LIMITS.caseInputBytes),
    expectedOutput: clean(u.expectedOutput, ALGO_LIMITS.caseExpectedBytes),
    isHidden: !!u.isHidden,
    isEnabled: u.isEnabled !== false,
    explanation: clean(u.explanation, 2000),
    note: clean(u.note, 500),
  });
  try {
    const version = await prisma.$transaction(async (tx) => {
      const now = new Date();
      const bumped = await tx.algorithmChallenge.updateMany({
        where: { id, updatedAt: challenge.updatedAt },
        data: {
          updatedAt: now,
          ...(audience ? { programId: audience.programId, subjectId: audience.subjectId } : {}),
        },
      });
      if (bumped.count !== 1) throw new ConflictError();
      if (audience) {
        await tx.algorithmTargetGroup.deleteMany({ where: { challengeId: id } });
        if (audience.groupIds.length) await tx.algorithmTargetGroup.createMany({ data: audience.groupIds.map((groupId) => ({ challengeId: id, groupId })) });
      }
      if (caseOps) {
        if (caseOps.remove.length) await tx.algorithmTestCase.deleteMany({ where: { revisionId: rev.id, id: { in: caseOps.remove } } });
        for (const u of caseOps.upsertExisting) await tx.algorithmTestCase.update({ where: { id: String(u.id) }, data: caseData(u) });
        for (const u of caseOps.upsertNew) {
          const row = await tx.algorithmTestCase.create({ data: { revisionId: rev.id, order: 9999, ...caseData(u) }, select: { id: true } });
          created[String(u.key)] = row.id;
        }
        // Renumber in the order the editor shows (keys -> ids); anything not listed keeps its place at the end.
        const all = await tx.algorithmTestCase.findMany({ where: { revisionId: rev.id }, orderBy: { order: "asc" }, select: { id: true } });
        const ids = new Set(all.map((x) => x.id));
        const ordered: string[] = [];
        for (const k of caseOps.order) {
          const cid = created[k] ?? k;
          if (ids.has(cid) && !ordered.includes(cid)) ordered.push(cid);
        }
        for (const x of all) if (!ordered.includes(x.id)) ordered.push(x.id);
        for (const [order, cid] of ordered.entries()) await tx.algorithmTestCase.update({ where: { id: cid }, data: { order } });
      }
      await tx.algorithmRevision.update({ where: { id: rev.id }, data: { ...data, ...(gradingChanged ? { validatedAt: null } : {}) } });
      return now;
    });
    return { ok: true, version: version.toISOString(), created, validationCleared: gradingChanged };
  } catch (err) {
    if (err instanceof ConflictError) {
      return { ok: false, code: "conflict", message: "This challenge was changed somewhere else (another tab or admin). Reload to see the latest version." };
    }
    throw err;
  }
}

class ConflictError extends Error {}
type CaseUpsert = NonNullable<DraftPatch["cases"]>["upsert"][number];

// ---------------------------------------------------------------------------
// Check (reference solution against every enabled test, in the real sandbox)
export async function checkChallenge(challengeId: string): Promise<CheckResult> {
  if (!(await getAlgorithmsAdmin())) return { ok: false, problems: ["You don't have access to Algorithms."], cases: [], validatedAt: null };
  const id = String(challengeId);
  const report = await validateLatestRevision(id);
  const rev = await latestRevision(id);
  return { ...report, validatedAt: rev?.validatedAt ? rev.validatedAt.toISOString() : null };
}

// ---------------------------------------------------------------------------
// Publish
export async function publishChallenge(challengeId: string): Promise<PublishResult> {
  if (!(await getAlgorithmsAdmin())) return { ok: false, message: "You don't have access to Algorithms." };
  const id = String(challengeId);
  const challenge = await prisma.algorithmChallenge.findUnique({ where: { id }, select: { status: true, subjectId: true, publishedRevisionId: true } });
  const rev = await latestRevision(id);
  if (!challenge || !rev) return { ok: false, message: "This challenge no longer exists." };
  if (challenge.status === "ARCHIVED") return { ok: false, message: "This challenge is archived. Restore it as a draft first (Actions menu)." };

  // Re-publishing the already-frozen published version (after an unpublish)
  // needs no new run - its content is exactly what passed before.
  const sameRevision = rev.frozen && rev.id === challenge.publishedRevisionId;
  if (!sameRevision) {
    const report = await validateLatestRevision(id); // the real check runs again - never trusted from the browser
    if (!report.ok) return { ok: false, message: "Your challenge needs to pass the check before publishing.", problems: report.problems };
  } else {
    const groups = await prisma.algorithmTargetGroup.count({ where: { challengeId: id } });
    if (!challenge.subjectId || groups === 0) return { ok: false, message: "Choose a subject and at least one group before publishing." };
  }
  const now = new Date();
  await prisma.$transaction([
    prisma.algorithmRevision.update({ where: { id: rev.id }, data: { frozen: true, publishedAt: rev.publishedAt ?? now } }),
    prisma.algorithmChallenge.update({ where: { id }, data: { status: "PUBLISHED", publishedRevisionId: rev.id, updatedAt: now } }),
  ]);
  return { ok: true, version: now.toISOString() };
}

// ---------------------------------------------------------------------------
// Editing a live challenge: an editable copy; students keep the published one
export async function startEditingChallenge(challengeId: string): Promise<EditResult> {
  if (!(await getAlgorithmsAdmin())) return { ok: false, message: "You don't have access to Algorithms." };
  const id = String(challengeId);
  if (!(await prisma.algorithmChallenge.findUnique({ where: { id }, select: { id: true } }))) return { ok: false, message: "This challenge no longer exists." };
  await startNewRevision(id);
  await prisma.algorithmChallenge.update({ where: { id }, data: { updatedAt: new Date() } });
  return { ok: true };
}

/** Throws away unpublished changes to a live challenge and goes back to the published version. */
export async function discardChallengeChanges(challengeId: string): Promise<EditResult> {
  if (!(await getAlgorithmsAdmin())) return { ok: false, message: "You don't have access to Algorithms." };
  const id = String(challengeId);
  const challenge = await prisma.algorithmChallenge.findUnique({ where: { id }, select: { publishedRevisionId: true } });
  const rev = await latestRevision(id);
  if (!challenge || !rev || rev.frozen || !challenge.publishedRevisionId) return { ok: false, message: "There are no unpublished changes to discard." };
  await prisma.$transaction([
    prisma.algorithmRevision.delete({ where: { id: rev.id } }),
    prisma.algorithmChallenge.update({ where: { id }, data: { updatedAt: new Date() } }),
  ]);
  return { ok: true };
}
