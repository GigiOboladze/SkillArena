"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Thin top progress bar for in-app navigations.
 *
 * Why it exists: the dashboard and staff areas used to rely on a
 * segment-level loading.tsx skeleton for navigation feedback. React holds
 * back a Suspense boundary's real content for at least 300ms after its
 * fallback appears (react-dom's FALLBACK_THROTTLE_MS), so every navigation -
 * even to a page the server rendered in 40ms - took ~400ms and flashed a
 * skeleton first. Without the skeleton, the old page simply stays until the
 * new one is ready; this bar is the immediate "your click registered"
 * feedback in its place, so a slow navigation never looks stuck.
 *
 * It starts on a click on any same-origin link to a different URL (plain
 * left click, no modifier keys, no target/download) and finishes when the
 * URL actually changes. Shown only after a short delay, so fast navigations
 * don't flicker it.
 */
const SHOW_AFTER_MS = 120;

export function NavigationProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const url = `${pathname}?${search.toString()}`;
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const showTimer = useRef<number | null>(null);
  const startedFrom = useRef<string | null>(null);
  const giveUpTimer = useRef<number | null>(null);

  // URL changed: finish the bar.
  useEffect(() => {
    if (startedFrom.current === null) return;
    startedFrom.current = null;
    if (showTimer.current !== null) {
      window.clearTimeout(showTimer.current);
      showTimer.current = null;
    }
    // A finish animation, then hide.
    const id = window.requestAnimationFrame(() => setState((s) => (s === "loading" ? "done" : "idle")));
    const hide = window.setTimeout(() => setState("idle"), 320);
    return () => {
      window.cancelAnimationFrame(id);
      window.clearTimeout(hide);
    };
  }, [url]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || a.target && a.target !== "_self" || a.hasAttribute("download")) return;
      let next: URL;
      try {
        next = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      if (next.origin !== window.location.origin) return;
      const here = window.location;
      if (next.pathname === here.pathname && next.search === here.search) return; // same page / hash link
      startedFrom.current = `${here.pathname}${here.search}`;
      if (showTimer.current !== null) window.clearTimeout(showTimer.current);
      showTimer.current = window.setTimeout(() => {
        showTimer.current = null;
        if (startedFrom.current !== null) setState("loading");
      }, SHOW_AFTER_MS);
      // Safety net: a click that ends up not changing the URL (e.g. a redirect
      // back to this page) must not leave the bar running forever.
      if (giveUpTimer.current !== null) window.clearTimeout(giveUpTimer.current);
      giveUpTimer.current = window.setTimeout(() => {
        giveUpTimer.current = null;
        if (startedFrom.current === `${window.location.pathname}${window.location.search}`) {
          startedFrom.current = null;
          setState("idle");
        }
      }, 15000);
    };
    // Bubble phase: runs after next/link's own handler has started the navigation.
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  if (state === "idle") return null;
  return <div className={`sa-navprogress is-${state}`} aria-hidden />;
}
