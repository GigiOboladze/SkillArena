"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * App-wide double-submit guard for POST forms (server actions).
 *
 * Measured before this existed: double-clicking "Create game" created two
 * HootArena games and double-clicking "Add note" saved the same note twice -
 * each click is an independent server-action call and most forms have no
 * pending state of their own. This blocks a repeat submit of the SAME form
 * while its first submission is still in flight.
 *
 * A form counts as in flight from its submit event until the first of:
 *   - React resets it (it does so automatically when the action finishes),
 *   - the user edits a field in it (a deliberate new submission),
 *   - the route changes,
 *   - a safety timeout (PENDING_MS), so nothing can stay locked.
 *
 * It runs in the capture phase on document, before React's own listener on
 * the app root, so a blocked submit never reaches the action at all.
 * Opt-outs: method="get" forms (search/filter), and forms marked
 * data-allow-resubmit (rapid repeats are intended, e.g. Move up / Move down).
 * Server-side protections (unique constraints, conditional updates) still
 * apply independently - this only removes the accidental duplicates.
 */
const PENDING_MS = 5000;

export function SubmitGuard() {
  const pathname = usePathname();

  useEffect(() => {
    const pending = new Map<HTMLFormElement, number>();
    const release = (form: HTMLFormElement) => {
      const t = pending.get(form);
      if (t !== undefined) window.clearTimeout(t);
      pending.delete(form);
      form.removeAttribute("data-sa-pending");
    };
    const onSubmit = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if ((form.getAttribute("method") || "").toLowerCase() === "get" || form.hasAttribute("data-allow-resubmit")) return;
      if (pending.has(form)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      form.setAttribute("data-sa-pending", "");
      pending.set(form, window.setTimeout(() => release(form), PENDING_MS));
    };
    const onReset = (e: Event) => {
      if (e.target instanceof HTMLFormElement) release(e.target);
    };
    const onEdit = (e: Event) => {
      const form = (e.target as Element | null)?.closest?.("form");
      if (form && pending.has(form)) release(form);
    };
    document.addEventListener("submit", onSubmit, true);
    document.addEventListener("reset", onReset, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    return () => {
      document.removeEventListener("submit", onSubmit, true);
      document.removeEventListener("reset", onReset, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      for (const form of [...pending.keys()]) release(form);
    };
    // Re-arming on every route change also releases anything still pending.
  }, [pathname]);

  return null;
}
