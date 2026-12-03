"use client";

import { useCallback, useRef, useState } from "react";
import type { ArenaResult } from "@/lib/arenapets/economy";

/**
 * Wraps an ArenaPets server action call:
 * - one request at a time (repeat clicks are ignored while pending),
 * - a network failure is reported as `unknown` - the outcome is not known, so
 *   the UI must NOT claim success or failure; retrying with the SAME
 *   idempotency key is safe (the server replays the original result).
 */
export type CallOutcome = { kind: "result"; result: ArenaResult } | { kind: "unknown" };

export function useArenaCall() {
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const call = useCallback(async (fn: () => Promise<ArenaResult>): Promise<CallOutcome | null> => {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    try {
      return { kind: "result", result: await fn() };
    } catch {
      return { kind: "unknown" };
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  return { pending, call };
}
