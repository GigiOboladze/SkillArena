"use server";

import { redirect, notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentStudent } from "@/lib/session";
import {
  getVisibleQuiz,
  getAttempt,
  startOrGetAttempt,
  getOrCreateAttemptAnswer,
  QUIZ_QUESTION_POINTS,
  QUIZ_MAX_TAB_SWITCHES,
  QUIZ_TAB_SWITCH_FAILURE_REASON,
} from "@/lib/quiz";
import { isStudentEligibleForQuiz } from "@/lib/subjects";

async function requireStudent() {
  const student = await getCurrentStudent();
  if (!student) redirect("/login");
  return student;
}

/** Loads the quiz + the student's own attempt, verifying the attempt is genuinely theirs and still IN_PROGRESS. */
async function requireActiveAttempt(quizId: string) {
  const student = await requireStudent();
  const attempt = await getAttempt(student.id, quizId);
  if (!attempt) redirect(`/quiz/${quizId}`);
  if (attempt.status !== "IN_PROGRESS") redirect(`/quiz/${quizId}/result`);
  return { student, attempt };
}

export async function startQuiz(quizId: string) {
  const student = await requireStudent();
  const [quiz, existing] = await Promise.all([getVisibleQuiz(quizId), getAttempt(student.id, quizId)]);
  if (!quiz || quiz.status !== "OPEN") notFound();

  if (existing) {
    redirect(existing.status === "IN_PROGRESS" ? `/quiz/${quizId}/q/0` : `/quiz/${quizId}/result`);
  }

  // Re-verified here, not just at the dashboard listing - a student must not
  // be able to start a quiz outside their subject/group eligibility just by
  // knowing (or guessing) its URL.
  const eligible = await isStudentEligibleForQuiz(student, quizId, quiz.subjectId);
  if (!eligible) notFound();

  await startOrGetAttempt(student.id, quizId, quiz.questions.length);
  redirect(`/quiz/${quizId}/q/0`);
}

export async function selectAnswer(quizId: string, questionId: string, optionId: string, formData: FormData) {
  void formData;
  const { attempt } = await requireActiveAttempt(quizId);

  // Both ids must really belong to this quiz. A server action is an
  // independently invocable endpoint, so neither can be taken on trust:
  // without this, a client could create AttemptAnswer rows pointing at other
  // quizzes' questions (starting their 100s clocks), and a non-existent
  // optionId would reach the database as a foreign-key violation and surface
  // as an unhandled 500. Not score-exploitable either way - submitQuizAttempt
  // grades against each question's own correct option - but neither value has
  // any business being written unvalidated.
  const question = await prisma.question.findFirst({
    where: { id: questionId, homeworkId: quizId },
    select: { id: true, options: { where: { id: optionId }, select: { id: true } } },
  });
  if (!question || question.options.length === 0) notFound();

  const row = await getOrCreateAttemptAnswer(attempt.id, questionId);
  if (Date.now() < row.deadlineAt.getTime()) {
    await prisma.attemptAnswer.update({
      where: { id: row.id },
      data: { selectedOptionId: optionId, answeredAt: new Date() },
    });
  }
  // Past the deadline, the selection is silently ignored - the question is locked.

  revalidatePath(`/quiz/${quizId}/q`);
}

/**
 * Reports a detected tab/window/focus switch. Server-authoritative: the
 * count and the failure decision both live here, never trusted from the
 * client. Returns the fresh count so the client can update its banner.
 */
export async function reportTabSwitch(quizId: string): Promise<{ tabSwitchCount: number; failed: boolean }> {
  const student = await requireStudent();
  const attempt = await getAttempt(student.id, quizId);
  if (!attempt || attempt.status !== "IN_PROGRESS") {
    return { tabSwitchCount: attempt?.tabSwitchCount ?? 0, failed: attempt?.status === "FAILED" };
  }

  // Conditional on status: between the read above and this write the student
  // may have submitted (e.g. the switch was reported a moment after clicking
  // Submit). A plain update would then count a switch against - and on the
  // 3rd switch FAIL - an attempt that is already COMPLETED, wiping its score.
  const incremented = await prisma.quizAttempt.updateMany({
    where: { id: attempt.id, status: "IN_PROGRESS" },
    data: { tabSwitchCount: { increment: 1 } },
  });
  const updated = await prisma.quizAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
  if (incremented.count === 0) {
    return { tabSwitchCount: updated.tabSwitchCount, failed: updated.status === "FAILED" };
  }
  await prisma.quizAttemptEvent.create({ data: { attemptId: attempt.id, type: "TAB_HIDDEN" } });

  if (updated.tabSwitchCount > QUIZ_MAX_TAB_SWITCHES) {
    const failed = await prisma.quizAttempt.updateMany({
      where: { id: attempt.id, status: "IN_PROGRESS" },
      data: {
        status: "FAILED",
        score: 0,
        failureReason: QUIZ_TAB_SWITCH_FAILURE_REASON,
        completedAt: new Date(),
      },
    });
    if (failed.count === 0) {
      // Submitted (or failed by a concurrent report) in between - report the real outcome.
      const current = await prisma.quizAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
      return { tabSwitchCount: current.tabSwitchCount, failed: current.status === "FAILED" };
    }
    await prisma.quizAttemptEvent.create({ data: { attemptId: attempt.id, type: "FAILED" } });
    revalidatePath("/dashboard");
    return { tabSwitchCount: updated.tabSwitchCount, failed: true };
  }

  return { tabSwitchCount: updated.tabSwitchCount, failed: false };
}

export async function submitQuizAttempt(quizId: string) {
  const { attempt } = await requireActiveAttempt(quizId);

  const [quiz, answers] = await Promise.all([
    getVisibleQuiz(quizId),
    prisma.attemptAnswer.findMany({ where: { attemptId: attempt.id } }),
  ]);
  if (!quiz) notFound();

  const answerByQuestion = new Map(answers.map((a) => [a.questionId, a]));

  let score = 0;
  // Grouped into (at most) two updateMany calls instead of one UPDATE per
  // answered question - same rows, same isCorrect values, but a 10-question
  // quiz submitted by a whole class at once now costs 2 statements per
  // student instead of 10 against the small connection pool.
  const correctAnswerIds: string[] = [];
  const incorrectAnswerIds: string[] = [];
  for (const question of quiz.questions) {
    const correctOption = question.options.find((o) => o.isCorrect);
    const answer = answerByQuestion.get(question.id);
    const isCorrect = !!answer?.selectedOptionId && answer.selectedOptionId === correctOption?.id;
    // Uses the shared constant rather than a literal 1. The value is the same,
    // but quiz-constants.ts presents itself as the quiz rule configuration, so
    // a hardcoded literal here meant editing QUIZ_QUESTION_POINTS silently
    // changed nothing - a trap for whoever tunes the rules next.
    if (isCorrect) score += QUIZ_QUESTION_POINTS;
    if (answer) (isCorrect ? correctAnswerIds : incorrectAnswerIds).push(answer.id);
  }

  // `totalQuestions` was snapshotted when the attempt started, but the score
  // above is computed against the quiz's CURRENT questions - and an admin can
  // add or remove questions on a published quiz. Re-stamping it here keeps the
  // stored pair self-consistent, so the result page and dashboard can never
  // render an impossible score like "5 / 3".
  const totalQuestions = quiz.questions.length;

  // The status flip is conditional on still being IN_PROGRESS: if the 3rd
  // tab switch auto-failed this attempt after requireActiveAttempt read it,
  // the failure must stand rather than be overwritten with a score.
  const updates = [];
  if (correctAnswerIds.length) {
    updates.push(prisma.attemptAnswer.updateMany({ where: { id: { in: correctAnswerIds } }, data: { isCorrect: true } }));
  }
  if (incorrectAnswerIds.length) {
    updates.push(prisma.attemptAnswer.updateMany({ where: { id: { in: incorrectAnswerIds } }, data: { isCorrect: false } }));
  }
  await prisma.$transaction([
    ...updates,
    prisma.quizAttempt.updateMany({
      where: { id: attempt.id, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", score, totalQuestions, completedAt: new Date() },
    }),
  ]);

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/leaderboard");
  redirect(`/quiz/${quizId}/result`);
}
