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
} from "@/lib/quiz";
import { isStudentEligibleForQuiz } from "@/lib/subjects";
import { getAttemptIntegrityState, recordTabSwitch } from "@/lib/quiz-integrity";
import { buildQuizSubmissionSnapshot } from "@/lib/reports/snapshot";
import type { Prisma } from "@/generated/prisma/client";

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
 * Legacy entry point, kept so an old client bundle still open in a student's
 * browser during a deploy keeps reporting. The quiz pages now report through
 * the POST /quiz/[id]/integrity route (QuizIntegrityGuard), which carries a
 * client event id for idempotency. Both share the same atomic, row-locked
 * implementation in src/lib/quiz-integrity.ts; a call here has no client id,
 * so every call counts once - exactly the old behaviour.
 */
export async function reportTabSwitch(quizId: string): Promise<{ tabSwitchCount: number; failed: boolean }> {
  const student = await requireStudent();
  const state = await recordTabSwitch(student.id, quizId, null);
  if (state.failed) revalidatePath("/dashboard");
  return { tabSwitchCount: state.tabSwitchCount, failed: state.failed };
}

export async function submitQuizAttempt(quizId: string) {
  const { student, attempt } = await requireActiveAttempt(quizId);

  // Heals (fails) an attempt that is somehow IN_PROGRESS with a violation
  // count already past the limit, instead of grading it.
  const integrity = await getAttemptIntegrityState(student.id, quizId);
  if (integrity.status !== "IN_PROGRESS") redirect(`/quiz/${quizId}/result`);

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

  // The exact questions/options that were just graded and the student's
  // selections, frozen for their Academic Report (see reports/snapshot.ts).
  // Written by the same conditional UPDATE as the COMPLETED status below, so
  // it exists if and only if this submission is the one that took effect.
  const submissionSnapshot = buildQuizSubmissionSnapshot(
    quiz.title,
    quiz.questions,
    new Map(answers.map((a) => [a.questionId, a.selectedOptionId])),
  ) as unknown as Prisma.InputJsonObject;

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
      // tabSwitchCount guard: belt-and-braces with the row-locked violation
      // path - an over-the-limit attempt can never be graded.
      where: { id: attempt.id, status: "IN_PROGRESS", tabSwitchCount: { lte: QUIZ_MAX_TAB_SWITCHES } },
      data: { status: "COMPLETED", score, totalQuestions, completedAt: new Date(), submissionSnapshot },
    }),
  ]);

  revalidatePath("/dashboard");
  revalidatePath("/dashboard/leaderboard");
  redirect(`/quiz/${quizId}/result`);
}
