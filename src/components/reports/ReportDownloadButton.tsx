"use client";

import { useRef, useState, type MouseEvent, type ReactNode } from "react";

// Download control for an Academic Report PDF (one component for all four).
//
// It is a real link to the report route (so it still works without
// JavaScript, and a long-press / "open in new tab" behaves natively), enhanced
// on a plain click to:
//   - show "Preparing PDF..." immediately and ignore repeat clicks meanwhile
//     (the rest of the page stays usable - only this control is busy);
//   - accept the response only if it really is a PDF (status 200,
//     application/pdf, starts with %PDF-) - an error page can never be saved
//     as a ".pdf";
//   - hand the file to the browser's own download/save flow (iOS Safari shows
//     its download prompt / Files sheet) - no success message is invented,
//     because the browser does not tell a page whether the file was saved;
//   - on failure, show the server's short reason (or a generic one) and turn
//     the control into "Try again" - never permanently disabled, no reload.
// Downloading is read-only on the server: repeating it changes nothing.

const GENERIC_ERROR = "Unable to generate the report. Please try again.";

function DocIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5M12 11v6M9.5 14.5 12 17l2.5-2.5" />
    </svg>
  );
}

function filenameFromHeader(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* fall through to the ASCII name */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1] : null;
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Long enough for slow mobile browsers to pick the file up.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ReportDownloadButton({
  href,
  label,
  ariaLabel,
  className = "",
  iconClassName,
  align = "start",
  icon = true,
}: {
  href: string;
  label: ReactNode;
  /** Accessible name when the visible label is short (e.g. "PDF" in a list row). */
  ariaLabel?: string;
  className?: string;
  iconClassName?: string;
  align?: "start" | "center" | "end";
  icon?: boolean;
}) {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function onClick(e: MouseEvent<HTMLAnchorElement>) {
    // Let modified clicks (new tab, save link...) keep their native behaviour.
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setState("busy");
    setError(null);
    try {
      const res = await fetch(href, {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
        headers: { Accept: "application/pdf" },
      });
      // The auth wall answers a signed-out request with a redirect to /login.
      if (res.type === "opaqueredirect" || res.status === 401) throw new Error("Your session has ended. Please sign in again, then retry.");
      if (!res.ok) {
        const isText = (res.headers.get("content-type") ?? "").startsWith("text/plain");
        const text = isText ? (await res.text()).trim().slice(0, 240) : "";
        throw new Error(res.status < 500 && text ? text : GENERIC_ERROR);
      }
      if (!(res.headers.get("content-type") ?? "").includes("application/pdf")) throw new Error(GENERIC_ERROR);
      const blob = await res.blob();
      if (blob.size < 5 || (await blob.slice(0, 5).text()) !== "%PDF-") throw new Error(GENERIC_ERROR);
      saveBlob(new Blob([blob], { type: "application/pdf" }), filenameFromHeader(res.headers.get("content-disposition")) ?? "SkillArena_Report.pdf");
      setState("idle");
    } catch (err) {
      setError(err instanceof Error && err.message && err.message !== "Failed to fetch" ? err.message : "Network error - check your connection and try again.");
      setState("error");
    } finally {
      busy.current = false;
    }
  }

  const isBusy = state === "busy";
  return (
    <span className={`sa-dl is-${align}`}>
      <a
        href={href}
        onClick={onClick}
        className={`sa-dl-btn ${className}`}
        aria-busy={isBusy || undefined}
        aria-disabled={isBusy || undefined}
        aria-label={isBusy ? "Preparing PDF" : state === "error" ? `Try again: ${ariaLabel ?? ""}`.trim() : ariaLabel}
      >
        {isBusy ? <span className="sa-dl-spin" aria-hidden /> : icon ? <DocIcon className={iconClassName} /> : null}
        <span className="sa-dl-label">{isBusy ? "Preparing PDF…" : state === "error" ? "Try again" : label}</span>
      </a>
      <span className="sa-dl-error" role="status" aria-live="polite">
        {state === "error" ? error : ""}
      </span>
    </span>
  );
}
