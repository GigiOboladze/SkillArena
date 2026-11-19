"use client";

import { useEffect } from "react";

// Every popover / overflow menu in the app is a native <details> (works with
// no JavaScript). This adds the two behaviours people expect from a menu,
// once, for all of them: tapping/clicking outside closes it, and Escape
// closes the innermost one and returns focus to its toggle.
const SELECTOR = "details.sa-pop, details.sa-menu, details.sa-more, details.sa-sched-pick";

export function DisclosureManager() {
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      // Floating layers rendered outside the popover (a dropdown's option
      // list, a dialog) belong to whatever opened them - not "outside".
      if (target instanceof Element && target.closest('.sa-dropdown, [role="listbox"], [role="dialog"], [role="alertdialog"]')) return;
      document.querySelectorAll<HTMLDetailsElement>(`${SELECTOR}[open]`).forEach((d) => {
        // A tap on the details element itself can only be its phone backdrop (::after).
        if (target && (target === d || !d.contains(target))) d.open = false;
      });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Something else (a dropdown, a dialog) already handled this Escape.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Only the open popover the user is actually in (focus inside it).
      const active = document.activeElement;
      const open = [...document.querySelectorAll<HTMLDetailsElement>(`${SELECTOR}[open]`)].filter((d) => active && d.contains(active));
      const innermost = open[open.length - 1];
      if (!innermost) return;
      innermost.open = false;
      innermost.querySelector<HTMLElement>(":scope > summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return null;
}
