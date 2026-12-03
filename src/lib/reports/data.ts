import "server-only";
// Authorization + data resolution for the four Academic Reports.
//
// Every loader independently re-derives WHO is asking from the signed session
// (never from the request), checks the same capability + per-resource scope the
// rest of the app uses for that resource, checks the resource's state, and only
// then reads the minimum fields needed. Anything the caller may not see comes
// back as `not-found` - the same answer as a resource that does not exist, so
// ids cannot be probed. Loaders only read; nothing here writes to the
// database, so downloading a report can never change a score, an attempt, a
// session result, ArenaPoints or ArenaPets.
import { prisma } from "@/lib/prisma";
import { getCurrentStaff, getCurrentStudent } from "@/lib/session";
import { can } from "@/lib/authz";
import { canManageQuiz } from "@/lib/scope";
import { canAdminManageGame } from "@/lib/hootarena/access";
import { HOOT_QUESTION_SECONDS } from "@/lib/hootarena/scoring";
import { optionLetter } from "./formatting";
import { parseQuizSubmissionSnapshot } from "./snapshot";
import { hootQuestionSuccessRate } from "./statistics";
import type {
  LecturerHootReport,
  LecturerQuizReport,
  ReportOption,
  StudentAnswerStatus,
  StudentHootReport,
  StudentQuizReport,
  StudentReportQuestion,
} from "./types";

export type ReportFailure = {
  ok: false;
  /** 401 not signed in, 404 not found / not yours, 409 exists but not available (yet). */
  status: 401 | 404 | 409;
  message: string;
};
export type ReportResult<T> = { ok: true; report: T } | ReportFailure;

const MSG = {
  signedOut: "Your session has ended. Please sign in again.",
  notFound: "This report is not available.",
  noQuestions: "This quiz has no questions yet. Add a question before downloading its report.",
  sessionNotFinished: "The session report becomes available once the game has finished.",
  sessionEmpty: "No questions were presented in this session, so there is nothing to report.",
  attemptInProgress: "Your submission report becomes available after you submit the quiz.",
  attemptFailed: "A submission report is not available for a quiz that was automatically failed.",
  legacyUnavailable:
    "This quiz was submitted before SkillArena kept exact copies of submissions, and the quiz has been changed since, " +
    "so an accurate submission report can't be produced.",
  hootNotFinished: "Your submission report becomes available once the host ends the game.",
} as const;

const unauthenticated: ReportFailure = { ok: false, status: 401, message: MSG.signedOut };
const notFound: ReportFailure = { ok: false, status: 404, message: MSG.notFound };
const unavailable = (message: string): ReportFailure => ({ ok: false, status: 409, message });

function toOptions(options: Array<{ text: string; isCorrect: boolean }>): ReportOption[] {
  return options.map((o, i) => ({ letter: optionLetter(i), text: o.text, isCorrect: o.isCorrect }));
}

// --------------------------------------------------------------------------
// 1. Lecturer Quiz Report - the assignment itself (current quiz definition)
// --------------------------------------------------------------------------

/**
 * Same gate as the quiz management page and every quiz server action:
 * a staff role with `quizzes.manage`, then canManageQuiz for THIS quiz
 * (Super Admin: any; legacy Admin: own program; Lecturer: own subjects/groups;
 * Middle/Senior Captain: quizzes they created). Junior Captains and Success
 * Managers have no `quizzes.manage`, so they never reach the answer key.
 */
export async function loadLecturerQuizReport(quizId: string): Promise<ReportResult<LecturerQuizReport>> {
  const staff = await getCurrentStaff();
  if (!staff) return (await getCurrentStudent()) ? notFound : unauthenticated;
  if (!can(staff, "quizzes.manage")) return notFound;
  if (!(await canManageQuiz(staff, quizId))) return notFound;

  const quiz = await prisma.homework.findFirst({
    where: { id: quizId, mode: "QUIZ" },
    select: {
      title: true,
      subject: { select: { name: true } },
      questions: {
        orderBy: { order: "asc" },
        select: { text: true, options: { orderBy: { order: "asc" }, select: { text: true, isCorrect: true } } },
      },
    },
  });
  if (!quiz) return notFound;
  if (quiz.questions.length === 0) return unavailable(MSG.noQuestions);

  return {
    ok: true,
    report: {
      kind: "lecturer-quiz",
      title: quiz.title,
      subjectName: quiz.subject?.name ?? null,
      questions: quiz.questions.map((q, i) => ({ number: i + 1, text: q.text, options: toOptions(q.options) })),
    },
  };
}

// --------------------------------------------------------------------------
// HootArena: which questions a session actually presented
// --------------------------------------------------------------------------

/**
 * A game's questions are locked the moment it leaves LOBBY (every edit/delete
 * action requires LOBBY), so the HootQuestion/HootOption rows of a finished
 * game ARE the historical content of that session. A question was presented
 * if it was stamped when shown (presentedAt) or, for games played before that
 * stamp existed, if the game reached its position (questions are shown by
 * `order`, see startHootQuestion in server.ts).
 */
function wasPresented(q: { order: number; presentedAt: Date | null }, currentQuestionIndex: number) {
  return q.presentedAt !== null || q.order <= currentQuestionIndex;
}

// --------------------------------------------------------------------------
// 2. Lecturer HootArena Session Report
// --------------------------------------------------------------------------

/**
 * Same gate as hosting/managing the game: a staff role with `hoot.host`, and
 * canAdminManageGame (the Super Admin, or the staff member who created it).
 * HootArena has no program/subject/group targeting, so there is no other scope.
 * One HootGame row is one session (its own PIN), so statistics can never mix
 * sessions: every response read below is filtered by this game's id.
 */
export async function loadLecturerHootReport(gameId: string): Promise<ReportResult<LecturerHootReport>> {
  const staff = await getCurrentStaff();
  if (!staff) return (await getCurrentStudent()) ? notFound : unauthenticated;
  if (!can(staff, "hoot.host")) return notFound;

  const game = await prisma.hootGame.findUnique({
    where: { id: gameId },
    select: { id: true, title: true, pin: true, hostId: true, status: true, currentQuestionIndex: true, finishedAt: true, startedAt: true, createdAt: true },
  });
  if (!game || !canAdminManageGame(staff, game)) return notFound;
  if (game.status !== "FINISHED") return unavailable(MSG.sessionNotFinished);

  const questions = await prisma.hootQuestion.findMany({
    where: { gameId: game.id },
    orderBy: { order: "asc" },
    select: {
      id: true,
      order: true,
      text: true,
      presentedAt: true,
      options: { orderBy: { order: "asc" }, select: { id: true, text: true, isCorrect: true } },
    },
  });
  const presented = questions.filter((q) => wasPresented(q, game.currentQuestionIndex));
  if (presented.length === 0) return unavailable(MSG.sessionEmpty);

  const responses = await prisma.hootResponse.findMany({
    where: { gameId: game.id, questionId: { in: presented.map((q) => q.id) } },
    select: { questionId: true, playerId: true, selectedOptionIds: true, isCorrect: true, answeredAt: true },
  });
  const byQuestion = new Map<string, typeof responses>();
  for (const r of responses) byQuestion.set(r.questionId, [...(byQuestion.get(r.questionId) ?? []), r]);

  return {
    ok: true,
    report: {
      kind: "lecturer-hoot",
      title: game.title,
      session: {
        pin: game.pin,
        completedAt: game.finishedAt ?? game.startedAt ?? game.createdAt,
        totalQuestions: questions.length,
        presentedQuestions: presented.length,
      },
      questions: presented.map((q, i) => ({
        number: i + 1,
        text: q.text,
        options: toOptions(q.options),
        successRate: hootQuestionSuccessRate(byQuestion.get(q.id) ?? [], new Set(q.options.map((o) => o.id))),
      })),
    },
  };
}

// --------------------------------------------------------------------------
// 3. Student Quiz Submission Report
// --------------------------------------------------------------------------

/**
 * One question for a STUDENT report: every option (letter + text) and whether
 * this student selected it. Correctness is deliberately dropped here - even
 * when the source (a submission snapshot) has it - so the answer key never
 * reaches a student template. A selection id that is not one of the
 * question's options is ignored, never printed.
 */
function studentQuestion(
  number: number,
  text: string,
  options: ReadonlyArray<{ id: string; text: string }>,
  selectedIds: ReadonlySet<string>,
  unanswered: Exclude<StudentAnswerStatus, "answered"> = "not-answered",
): StudentReportQuestion {
  const printed = options.map((o, i) => ({ letter: optionLetter(i), text: o.text, selected: selectedIds.has(o.id) }));
  return { number, text, options: printed, status: printed.some((o) => o.selected) ? "answered" : unanswered };
}

const selection = (id: string | null | undefined): ReadonlySet<string> => new Set(id ? [id] : []);

/**
 * The signed-in student's OWN attempt only: the attempt is looked up by
 * (session student id, quiz id) - there is no attempt id in the request to
 * tamper with. Only a COMPLETED (submitted) attempt has a report; an
 * IN_PROGRESS or anti-cheat FAILED attempt does not. A low score is still a
 * completed submission.
 */
export async function loadStudentQuizReport(quizId: string): Promise<ReportResult<StudentQuizReport>> {
  const student = await getCurrentStudent();
  if (!student) return unauthenticated;

  const attempt = await prisma.quizAttempt.findUnique({
    where: { studentId_homeworkId: { studentId: student.id, homeworkId: quizId } },
    select: {
      status: true,
      completedAt: true,
      totalQuestions: true,
      submissionSnapshot: true,
      homework: { select: { mode: true } },
    },
  });
  if (!attempt || attempt.homework.mode !== "QUIZ") return notFound;
  if (attempt.status === "IN_PROGRESS") return unavailable(MSG.attemptInProgress);
  if (attempt.status === "FAILED") return unavailable(MSG.attemptFailed);

  const identity = { firstName: student.firstName, lastName: student.lastName, username: student.username };
  const submittedAt = attempt.completedAt ?? new Date();

  const snapshot = parseQuizSubmissionSnapshot(attempt.submissionSnapshot);
  if (snapshot) {
    return {
      ok: true,
      report: {
        kind: "student-quiz",
        title: snapshot.title,
        student: identity,
        submittedAt,
        reconstructed: false,
        questions: snapshot.questions.map((q, i) => studentQuestion(i + 1, q.text, q.options, selection(q.selectedOptionId))),
      },
    };
  }

  // Submitted before snapshots existed. The student's own selections are
  // still the original saved rows (AttemptAnswer.selectedOptionId), but the
  // wording is today's. Only produce a report when the quiz structurally
  // still matches what was graded; the document then says it was
  // reconstructed. Otherwise: honestly unavailable.
  const legacy = await prisma.homework.findFirst({
    where: { id: quizId, mode: "QUIZ" },
    select: {
      title: true,
      questions: {
        orderBy: { order: "asc" },
        select: { id: true, text: true, options: { orderBy: { order: "asc" }, select: { id: true, text: true } } },
      },
      quizAttempts: {
        where: { studentId: student.id },
        select: { answers: { select: { questionId: true, selectedOptionId: true, answeredAt: true } } },
      },
    },
  });
  const answers = legacy?.quizAttempts[0]?.answers ?? [];
  if (!legacy || legacy.questions.length === 0 || legacy.questions.length !== attempt.totalQuestions) {
    return unavailable(MSG.legacyUnavailable);
  }
  const questionIds = new Set(legacy.questions.map((q) => q.id));
  const selectedByQuestion = new Map<string, string | null>();
  for (const a of answers) {
    if (!questionIds.has(a.questionId)) return unavailable(MSG.legacyUnavailable);
    // Answered, but the chosen option has since been deleted: the answer can't be shown truthfully.
    if (a.answeredAt && !a.selectedOptionId) return unavailable(MSG.legacyUnavailable);
    selectedByQuestion.set(a.questionId, a.selectedOptionId);
  }

  return {
    ok: true,
    report: {
      kind: "student-quiz",
      title: legacy.title,
      student: identity,
      submittedAt,
      reconstructed: true,
      questions: legacy.questions.map((q, i) => studentQuestion(i + 1, q.text, q.options, selection(selectedByQuestion.get(q.id)))),
    },
  };
}

// --------------------------------------------------------------------------
// 4. Student HootArena Submission Report
// --------------------------------------------------------------------------

/**
 * The signed-in student's OWN participation: the player is looked up by
 * (game id, session student id) - only players who joined while signed in to
 * this account are linked to it (HootPlayer.userId). Only this one player's
 * responses are read; other participants are never loaded.
 */
export async function loadStudentHootReport(gameId: string): Promise<ReportResult<StudentHootReport>> {
  const student = await getCurrentStudent();
  if (!student) return unauthenticated;

  const player = await prisma.hootPlayer.findFirst({
    where: { gameId, userId: student.id },
    select: {
      id: true,
      joinedAt: true,
      game: { select: { title: true, status: true, currentQuestionIndex: true, startedAt: true, finishedAt: true, createdAt: true } },
    },
  });
  if (!player) return notFound;
  const game = player.game;
  if (game.status !== "FINISHED") return unavailable(MSG.hootNotFinished);

  const [questions, responses] = await Promise.all([
    prisma.hootQuestion.findMany({
      where: { gameId },
      orderBy: { order: "asc" },
      select: { id: true, order: true, text: true, presentedAt: true, options: { orderBy: { order: "asc" }, select: { id: true, text: true } } },
    }),
    prisma.hootResponse.findMany({
      where: { gameId, playerId: player.id },
      select: { questionId: true, selectedOptionIds: true },
    }),
  ]);
  const presented = questions.filter((q) => wasPresented(q, game.currentQuestionIndex));
  if (presented.length === 0) return unavailable(MSG.sessionEmpty);
  const responseByQuestion = new Map(responses.map((r) => [r.questionId, r]));
  const answerWindowMs = HOOT_QUESTION_SECONDS * 1000 + 500;

  const questionFor = (q: (typeof presented)[number], number: number): StudentReportQuestion => {
    const r = responseByQuestion.get(q.id);
    // "Not presented" only when the record proves it: no response, and the
    // question's answer window had already closed when this player joined.
    // Without a stamp (presented before stamps existed) it is "not answered".
    const closedBeforeJoin = !r && !!q.presentedAt && player.joinedAt.getTime() > q.presentedAt.getTime() + answerWindowMs;
    return studentQuestion(number, q.text, q.options, new Set(r?.selectedOptionIds ?? []), closedBeforeJoin ? "not-presented" : "not-answered");
  };

  return {
    ok: true,
    report: {
      kind: "student-hoot",
      title: game.title,
      student: { firstName: student.firstName, lastName: student.lastName, username: student.username },
      sessionDate: game.finishedAt ?? game.startedAt ?? game.createdAt,
      questions: presented.map((q, i) => questionFor(q, i + 1)),
    },
  };
}
