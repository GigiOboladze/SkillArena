"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { QUIZ_MAX_TAB_SWITCHES } from "@/lib/quiz-constants";

/**
 * Quiz anti-cheat, client side. Mounted once in the quiz layout, so it stays
 * alive across question-to-question navigation (the old per-page monitor was
 * unmounted by every navigation - including the timer's auto-advance while
 * the tab was hidden - and silently dropped the departure it was about to
 * report). Active on the question pages and the pre-submit review page.
 *
 * Detection is unchanged: a departure is a `visibilitychange` to hidden (tab
 * switch, minimise, app switch) or a window `blur` while visible (another
 * window focused). One departure counts once until the student is back. It
 * is confirmed only if the page is still alive 400ms later; a reload fires
 * `pagehide` first and cancels it, so refreshing never counts.
 *
 * Delivery is what changed - the server is the only authority, and the
 * client's job is to make sure every confirmed departure reaches it exactly
 * once:
 * - each departure gets a random event id and is queued in sessionStorage
 *   BEFORE sending, so a reload, crash or killed request can't lose it;
 * - it is POSTed with `keepalive` (survives the page being hidden/unloaded)
 *   to /quiz/[id]/integrity and retried with backoff, plus on `online`,
 *   on return to the tab and on mount, until the server acknowledges it;
 * - the server dedupes by event id, so the retries can never double-count;
 * - the state is reconciled with the server on mount and every return to the
 *   tab, so a failure recorded by another tab or a lost response is noticed
 *   without a manual refresh;
 * - while any departure is unacknowledged the quiz is locked behind an
 *   overlay, so nothing (answering, submitting) can race ahead of a
 *   violation the server hasn't ruled on yet. The UI only says "failed" once
 *   the server has said so.
 */

const MAX = QUIZ_MAX_TAB_SWITCHES;
const CONFIRM_MS = 400;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 15000;

type ServerState = { status: "NONE" | "IN_PROGRESS" | "COMPLETED" | "FAILED"; tabSwitchCount: number; failed: boolean };
type Phase = "active" | "failed" | "closed" | "signed-out";

type IntegrityContext = {
  /** Server-confirmed count (capped at MAX + 1). Unacknowledged departures show as the lock overlay, never as a count. */
  displayCount: number;
  maxAllowed: number;
  /** Lets a server-rendered page hand down the count it rendered with. */
  syncServerCount: (count: number) => void;
};

const Ctx = createContext<IntegrityContext | null>(null);

function newEventId(): string {
  // getRandomValues works on plain-http LAN addresses too (randomUUID needs a secure context).
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// sessionStorage can throw (storage disabled / quota); fall back to memory.
const memoryQueue = new Map<string, string[]>();
function readQueue(key: string): string[] {
  try {
    const raw = window.sessionStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return memoryQueue.get(key) ?? [];
  }
}
function writeQueue(key: string, ids: string[]) {
  memoryQueue.set(key, ids);
  try {
    if (ids.length) window.sessionStorage.setItem(key, JSON.stringify(ids));
    else window.sessionStorage.removeItem(key);
  } catch {
    // memory copy above is the fallback
  }
}

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function QuizIntegrityGuard({ quizId, children }: { quizId: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const active = pathname.startsWith(`/quiz/${quizId}/q/`) || pathname === `/quiz/${quizId}/review`;
  const queueKey = `sa-quiz-integrity:${quizId}`;

  const [serverCount, setServerCount] = useState(0);
  const [pending, setPending] = useState<string[]>([]);
  const [phase, setPhase] = useState<Phase>("active");
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

  const phaseRef = useRef<Phase>("active");
  const inFlight = useRef(false);
  const again = useRef(false);
  const retryTimer = useRef<number | null>(null);
  const retryDelay = useRef(RETRY_MIN_MS);

  const syncServerCount = useCallback((count: number) => {
    setServerCount((c) => Math.max(c, count));
  }, []);

  const applyServerState = useCallback(
    (s: ServerState) => {
      setServerCount((c) => Math.max(c, s.tabSwitchCount));
      if (phaseRef.current !== "active") return;
      if (s.failed || s.status === "FAILED") {
        phaseRef.current = "failed";
        setPhase("failed");
        writeQueue(queueKey, []);
        setPending([]);
        router.replace(`/quiz/${quizId}/result`);
      } else if (s.status === "COMPLETED") {
        // Submitted (possibly in another tab): nothing left to guard.
        phaseRef.current = "closed";
        setPhase("closed");
        writeQueue(queueKey, []);
        setPending([]);
        router.replace(`/quiz/${quizId}/result`);
      }
    },
    [queueKey, quizId, router]
  );

  /** POSTs to the integrity endpoint. Returns the state, or null on a transient failure (retry later). */
  const post = useCallback(
    async (eventId: string | null): Promise<ServerState | "drop" | null> => {
      let res: Response;
      try {
        res = await fetch(`/quiz/${quizId}/integrity`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(eventId ? { eventId } : {}),
          keepalive: true,
          cache: "no-store",
          credentials: "same-origin",
          redirect: "manual",
        });
      } catch {
        return null; // offline / request killed while hidden
      }
      if (res.type === "opaqueredirect" || res.status === 401) {
        // Session gone (proxy redirect or invalidated). Never drop the
        // event - it is still queued and will be sent after re-login.
        phaseRef.current = "signed-out";
        setPhase("signed-out");
        return null;
      }
      if (res.status === 400 || res.status === 403) return "drop"; // can never succeed
      if (!res.ok) return null;
      try {
        return (await res.json()) as ServerState;
      } catch {
        return null;
      }
    },
    [quizId]
  );

  const flush = useCallback(async () => {
    if (inFlight.current) {
      again.current = true;
      return;
    }
    if (phaseRef.current === "signed-out") return;
    inFlight.current = true;
    try {
      do {
        again.current = false;
        const queue = readQueue(queueKey);
        setPending(queue); // e.g. restored from sessionStorage after a reload
        // Send the queued departures one by one (oldest first); with an empty
        // queue, a plain state read reconciles with the server.
        const targets: (string | null)[] = queue.length ? queue : [null];
        for (const id of targets) {
          if (phaseRef.current !== "active") break;
          const result = await post(id);
          if (result === null) {
            // Transient: back off and try again (also on online/visible/focus).
            if (retryTimer.current === null && phaseRef.current === "active") {
              const delay = retryDelay.current;
              retryDelay.current = Math.min(RETRY_MAX_MS, delay * 2);
              retryTimer.current = window.setTimeout(() => {
                retryTimer.current = null;
                void flush();
              }, delay);
            }
            return;
          }
          retryDelay.current = RETRY_MIN_MS;
          if (id) {
            const rest = readQueue(queueKey).filter((x) => x !== id);
            writeQueue(queueKey, rest);
            setPending(rest);
          }
          if (result !== "drop") applyServerState(result);
        }
      } while (again.current && phaseRef.current === "active");
    } finally {
      inFlight.current = false;
    }
  }, [applyServerState, post, queueKey]);

  const kick = useCallback(() => {
    if (retryTimer.current !== null) {
      window.clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    retryDelay.current = RETRY_MIN_MS;
    void flush();
  }, [flush]);

  // Reconcile + resend anything queued (e.g. across a reload) whenever the
  // guard becomes active.
  useEffect(() => {
    if (!active) return;
    kick();
  }, [active, kick]);

  // Departure detection.
  useEffect(() => {
    if (!active) return;
    let away = false;
    let unloading = false;
    let confirmTimer: number | null = null;

    const commit = () => {
      if (phaseRef.current !== "active") return;
      const id = newEventId();
      const queue = [...readQueue(queueKey), id];
      writeQueue(queueKey, queue); // persisted BEFORE sending
      setPending(queue);
      void flush();
    };

    const departure = () => {
      if (away || unloading || phaseRef.current !== "active") return;
      away = true;
      confirmTimer = window.setTimeout(() => {
        confirmTimer = null;
        if (!unloading) commit();
      }, CONFIRM_MS);
    };

    const back = () => {
      away = false;
      kick(); // reconcile + resend on every return
    };

    const onVisibility = () => (document.hidden ? departure() : back());
    const onBlur = () => {
      if (document.visibilityState === "visible") departure();
    };
    const onPageHide = (e: PageTransitionEvent) => {
      const wasConfirming = confirmTimer !== null;
      if (confirmTimer !== null) {
        window.clearTimeout(confirmTimer);
        confirmTimer = null;
      }
      // Going into the back/forward cache means navigating away from the
      // quiz, not reloading - that departure is real: record it now. A
      // reload/close (persisted = false) is never counted.
      if (e.persisted && wasConfirming) commit();
      unloading = true;
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        unloading = false;
        back();
      }
    };
    const onOnline = () => kick();

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", back);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", back);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onOnline);
      // Leaving the guarded pages (e.g. client navigation to the result)
      // while a departure is still being confirmed: it was real, keep it.
      if (confirmTimer !== null) {
        window.clearTimeout(confirmTimer);
        if (!unloading) commit();
      }
    };
  }, [active, flush, kick, queueKey]);

  useEffect(
    () => () => {
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current);
    },
    []
  );

  const displayCount = Math.min(MAX + 1, serverCount);
  const ctx = useMemo<IntegrityContext>(() => ({ displayCount, maxAllowed: MAX, syncServerCount }), [displayCount, syncServerCount]);

  // Locked while a departure is unacknowledged, or once the attempt is over.
  const locked = active && (pending.length > 0 || phase !== "active");
  const wouldFail = serverCount + pending.length > MAX;

  let title: string;
  let detail: string;
  if (phase === "failed") {
    title = "This quiz has failed";
    detail = "Leaving the quiz was detected too many times. Opening your result…";
  } else if (phase === "closed") {
    title = "This quiz is already submitted";
    detail = "Opening your result…";
  } else if (phase === "signed-out") {
    title = "You were signed out";
    detail = "Sign in again to continue this quiz. Your progress is saved.";
  } else if (!online) {
    title = "Waiting for connection";
    detail = "Reconnect to the internet to continue. Your answers are saved.";
  } else {
    title = wouldFail ? "Verifying quiz integrity…" : "Syncing…";
    detail = wouldFail
      ? "Leaving the quiz was detected. Checking with the server."
      : "Recording that you left the quiz. This only takes a moment.";
  }

  return (
    <Ctx.Provider value={ctx}>
      {/* display: contents - only here to carry `inert` over the whole quiz while locked. */}
      <div className="sa-quiz-guarded" inert={locked || undefined}>
        {children}
      </div>
      {locked && (
        <div className="sa-quiz-lock" role="alertdialog" aria-modal="true" aria-labelledby="sa-quiz-lock-title" aria-describedby="sa-quiz-lock-detail">
          <div className={`sa-quiz-lock-card ${phase === "failed" ? "is-danger" : ""}`}>
            {phase === "active" && online && <span className="sa-quiz-lock-spinner" aria-hidden />}
            <h2 id="sa-quiz-lock-title">{title}</h2>
            <p id="sa-quiz-lock-detail">{detail}</p>
            {phase === "signed-out" && (
              <a className="sa-qt-btn is-primary" href={`/login?from=${encodeURIComponent(pathname)}`}>
                Sign in
              </a>
            )}
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

/**
 * The tab-switch chip on the question page. Shows the server-confirmed
 * count (the guard's latest, or the one this page was rendered with,
 * whichever is higher - counts only ever go up) and feeds the
 * server-rendered count back into the guard.
 */
export function QuizIntegrityChip({ serverCount }: { serverCount: number }) {
  const ctx = useContext(Ctx);
  const sync = ctx?.syncServerCount;
  useEffect(() => {
    sync?.(serverCount);
  }, [sync, serverCount]);

  const count = Math.max(ctx?.displayCount ?? 0, serverCount);
  const maxAllowed = ctx?.maxAllowed ?? MAX;

  // `maxAllowed` switches are tolerated; the next one fails the quiz, so the
  // final warning belongs on the LAST tolerated switch (count === maxAllowed).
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
        Tab switches{" "}
        <strong>
          {count} / {maxAllowed + 1}
        </strong>
      </span>
      {message && <p className="sa-qt-tabs-msg">{message}</p>}
    </div>
  );
}
