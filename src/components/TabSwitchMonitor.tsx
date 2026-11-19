"use client";

import { useEffect, useRef, useState } from "react";
import { reportTabSwitch } from "@/app/quiz/[id]/actions";

/**
 * Anti-cheat: watches document.visibilitychange (tab switch, minimize, app
 * switch on most platforms) and window blur (covers some cases visibility
 * doesn't, e.g. a second on-screen window on the same desktop) as a proxy
 * for "the student left the quiz". This is the strongest practical signal
 * standard browser APIs expose - it cannot see what the student did outside
 * the browser, and a determined student could work around it (a second
 * physical device, for instance), but every ordinary tab/window/app switch
 * is caught. The count and the fail decision are both re-verified
 * server-side (reportTabSwitch) - this component only displays the result.
 *
 * One "departure" (however it's detected) counts once: `awayRef` blocks a
 * second count until the page is visible/focused again, so a single alt-tab
 * that fires both `blur` and `visibilitychange` doesn't double-count.
 */
export function TabSwitchMonitor({
  quizId,
  initialCount,
  maxAllowed,
  onFailed,
}: {
  quizId: string;
  initialCount: number;
  maxAllowed: number;
  onFailed: () => void;
}) {
  const [count, setCount] = useState(initialCount);
  const [syncedTo, setSyncedTo] = useState(initialCount);
  const awayRef = useRef(false);
  const failedRef = useRef(false);

  // Re-sync when the server hands down a new count (a fresh page render after
  // a reported switch). Done DURING render rather than in an effect: this is
  // React's documented "adjusting state when a prop changes" pattern, and it
  // avoids the extra render pass a setState-in-effect costs - which here
  // briefly displayed the stale counter.
  if (syncedTo !== initialCount) {
    setSyncedTo(initialCount);
    setCount(initialCount);
  }

  useEffect(() => {
    // A reload or a navigation away from the quiz page also hides/blurs the
    // page on its way out (Chrome fires visibilitychange -> "hidden" while
    // unloading). Reporting that immediately counted every refresh as a tab
    // switch - three refreshes could fail a student who never left. So a
    // departure is confirmed only if the page is still alive a moment later:
    // a real tab/app switch keeps the page around (the report fires), an
    // unload fires `pagehide` first and cancels it.
    const CONFIRM_MS = 400;
    let pending: number | null = null;
    let unloading = false;

    async function sendDeparture() {
      const result = await reportTabSwitch(quizId);
      setCount(result.tabSwitchCount);
      if (result.failed) {
        failedRef.current = true;
        onFailed();
      }
    }

    function reportDeparture() {
      if (awayRef.current || failedRef.current || unloading) return;
      awayRef.current = true;
      pending = window.setTimeout(() => {
        pending = null;
        if (!unloading) void sendDeparture();
      }, CONFIRM_MS);
    }

    function onVisibilityChange() {
      if (document.hidden) {
        reportDeparture();
      } else {
        awayRef.current = false;
      }
    }

    function onBlur() {
      if (document.visibilityState === "visible") {
        reportDeparture();
      }
    }

    function onFocus() {
      awayRef.current = false;
    }

    function onPageHide() {
      unloading = true;
      if (pending !== null) {
        window.clearTimeout(pending);
        pending = null;
      }
    }

    function onPageShow(e: PageTransitionEvent) {
      // Restored from the back/forward cache: the page is live again.
      if (e.persisted) {
        unloading = false;
        awayRef.current = false;
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      // Client-side navigation to another quiz screen unmounts this monitor;
      // a departure not yet confirmed belongs to the old screen and is dropped.
      if (pending !== null) window.clearTimeout(pending);
    };
  }, [quizId]);

  // `maxAllowed` switches are tolerated; the next one fails the quiz. So the
  // final warning belongs on the LAST tolerated switch (count === maxAllowed).
  // This previously tested `maxAllowed - count === 1`, which showed "Final
  // warning" after the first switch and the milder message after the second -
  // backwards, at exactly the moment the student most needed the real warning.
  const message =
    count === 0
      ? null
      : count < maxAllowed
        ? `Warning: leaving the quiz has been detected.`
        : count === maxAllowed
          ? `Final warning: one more detected switch will fail this quiz.`
          : `This quiz has failed due to excessive tab switching.`;

  const level = count === 0 ? "" : count < maxAllowed ? "is-warning" : "is-danger";
  return (
    <div className={`sa-qt-tabs ${level}`} role="status" aria-live="polite">
      <span className="sa-qt-tabs-chip">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6L12 3Z" />
        </svg>
        Tab switches <strong>{count} / {maxAllowed + 1}</strong>
      </span>
      {message && <p className="sa-qt-tabs-msg">{message}</p>}
    </div>
  );
}
