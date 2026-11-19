"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import { QuizTimer, QuizTimerCard } from "@/components/QuizTimer";
import { TabSwitchMonitor } from "@/components/TabSwitchMonitor";
import { QUIZ_MAX_TAB_SWITCHES } from "@/lib/quiz-constants";

/**
 * The live per-question timer. When it reaches 0 it moves on to the next
 * question (or the review step) exactly once - the server-side deadline is
 * what actually locks the question; this only advances the UI.
 */
export function QuestionTimer({
  initialRemainingSeconds,
  expired,
  nextHref,
}: {
  initialRemainingSeconds: number;
  expired: boolean;
  nextHref: string;
}) {
  const router = useRouter();
  const navigatedRef = useRef(false);

  const goNext = useCallback(() => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    router.push(nextHref);
    router.refresh();
  }, [router, nextHref]);

  return expired ? <QuizTimerCard seconds={0} /> : <QuizTimer initialRemainingSeconds={initialRemainingSeconds} onExpire={goNext} />;
}

/** Anti-cheat tab-switch counter; on failure it sends the student to their (failed) result. */
export function QuestionTabSwitches({ quizId, tabSwitchCount }: { quizId: string; tabSwitchCount: number }) {
  const router = useRouter();
  const goToResult = useCallback(() => {
    router.push(`/quiz/${quizId}/result`);
  }, [router, quizId]);

  return (
    <TabSwitchMonitor quizId={quizId} initialCount={tabSwitchCount} maxAllowed={QUIZ_MAX_TAB_SWITCHES} onFailed={goToResult} />
  );
}
