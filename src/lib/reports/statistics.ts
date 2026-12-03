// HootArena per-question success rate - the one place it is computed.
//
// Definition (Academic Reports):
//
//   success rate = participants who answered correctly
//                  / participants who submitted a valid answer to that question
//                  x 100
//
// - Correctness is the server's own verdict stored on the response when it was
//   accepted (HootResponse.isCorrect, computed against that session's locked
//   answer key). Points, speed bonuses and leaderboard scores play no part.
// - Each participant counts at most once per question (the first accepted
//   response wins; the database also enforces one row per player+question).
// - A response with no valid selected option (empty after discarding ids that
//   do not belong to the question) is not a submitted answer: it is excluded
//   from both numerator and denominator.
// - Participants who never answered are excluded from the denominator.
// - No valid answers at all -> `no-responses` ("N/A"), never 0%.
//
// Rounding: to the nearest whole percent, except that a rate that is not
// exactly 100% never prints as 100%, and a rate above 0% never prints as 0%
// (199 of 200 is 99%, 1 of 300 is 1%) - a rounded figure must not claim that
// everyone, or no one, got it right when that is not true.
//
// This is independent of the live game's own reveal statistics (server.ts,
// buildHootRevealPayload), which are unchanged.
import type { SuccessRate } from "./types";

export function successRate(correct: number, answered: number): SuccessRate {
  if (!Number.isFinite(correct) || !Number.isFinite(answered) || answered <= 0) return { kind: "no-responses" };
  const c = Math.max(0, Math.min(Math.trunc(correct), Math.trunc(answered)));
  const a = Math.trunc(answered);
  let percent = Math.round((c / a) * 100);
  if (c < a && percent === 100) percent = 99;
  if (c > 0 && percent === 0) percent = 1;
  return { kind: "rate", correct: c, answered: a, percent };
}

export type HootResponseForStats = {
  playerId: string;
  selectedOptionIds: string[];
  isCorrect: boolean;
  answeredAt: Date;
};

/**
 * Success rate for one question of one session. `responses` must already be
 * scoped to that session and question; `validOptionIds` are that question's
 * own option ids (anything else in a selection is ignored).
 */
export function hootQuestionSuccessRate(responses: HootResponseForStats[], validOptionIds: ReadonlySet<string>): SuccessRate {
  const firstByPlayer = new Map<string, HootResponseForStats>();
  for (const r of [...responses].sort((x, y) => x.answeredAt.getTime() - y.answeredAt.getTime())) {
    if (!firstByPlayer.has(r.playerId)) firstByPlayer.set(r.playerId, r);
  }
  let answered = 0;
  let correct = 0;
  for (const r of firstByPlayer.values()) {
    if (!r.selectedOptionIds.some((id) => validOptionIds.has(id))) continue;
    answered++;
    if (r.isCorrect) correct++;
  }
  return successRate(correct, answered);
}
