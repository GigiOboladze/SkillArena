"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";
import { QuizTimer, QuizTimerCard } from "@/components/QuizTimer";
import { QuizIntegrityChip } from "../../QuizIntegrityGuard";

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

/**
 * Anti-cheat tab-switch counter. Detection, reporting and the redirect on
 * failure all live in the layout-level QuizIntegrityGuard; this only shows
 * the count. `quizId` is kept for the call site's sake.
 */
export function QuestionTabSwitches({ tabSwitchCount }: { quizId: string; tabSwitchCount: number }) {
  return <QuizIntegrityChip serverCount={tabSwitchCount} />;
}
