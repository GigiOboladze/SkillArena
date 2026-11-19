"use client";

import { useEffect, useState } from "react";

export function QuizTimer({
  initialRemainingSeconds,
  onExpire,
}: {
  initialRemainingSeconds: number;
  onExpire: () => void;
}) {
  const [seconds, setSeconds] = useState(initialRemainingSeconds);
  const [syncedTo, setSyncedTo] = useState(initialRemainingSeconds);

  if (syncedTo !== initialRemainingSeconds) {
    setSyncedTo(initialRemainingSeconds);
    setSeconds(initialRemainingSeconds);
  }

  useEffect(() => {
    if (seconds <= 0) {
      onExpire();
      return;
    }
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds]);

  return <QuizTimerCard seconds={Math.max(0, seconds)} />;
}

function mmss(total: number) {
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** The "Time Remaining 01:32" card. Also used on its own (at 0) once a question's time has run out. */
export function QuizTimerCard({ seconds }: { seconds: number }) {
  const state = seconds <= 0 ? "is-expired" : seconds <= 10 ? "is-critical" : seconds <= 30 ? "is-warning" : "";
  return (
    <div className={`sa-qt-timer ${state}`} role="timer" aria-live="off" aria-label={`Time remaining ${seconds} seconds`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="sa-qt-timer-icon" aria-hidden>
        <circle cx="12" cy="13.5" r="7.5" />
        <path d="M12 9.5v4l2.5 1.6M9.5 2.5h5M12 2.5V6M18.4 6.6l1.3-1.3" />
      </svg>
      <span className="flex flex-col leading-none">
        <span className="sa-qt-timer-label">Time Remaining</span>
        <span className="sa-qt-timer-value">{mmss(seconds)}</span>
      </span>
    </div>
  );
}
