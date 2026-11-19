"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { IconCopy, IconExpand, IconShrink } from "./icons";

function subscribeFullscreen(cb: () => void) {
  document.addEventListener("fullscreenchange", cb);
  return () => document.removeEventListener("fullscreenchange", cb);
}

/** Presentation mode: toggles browser fullscreen for the whole page. Esc always exits (browser behaviour). */
export function FullscreenButton() {
  const isFs = useSyncExternalStore(
    subscribeFullscreen,
    () => !!document.fullscreenElement,
    () => false
  );
  const supported = useSyncExternalStore(
    () => () => {},
    () => typeof document.documentElement.requestFullscreen === "function",
    () => true
  );
  if (!supported) return null;
  return (
    <button
      type="button"
      className="ha-icon-btn"
      onClick={() => {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen().catch(() => {});
      }}
      aria-label={isFs ? "Exit fullscreen" : "Enter fullscreen presentation mode"}
      title={isFs ? "Exit fullscreen (Esc)" : "Fullscreen"}
    >
      {isFs ? <IconShrink /> : <IconExpand />}
    </button>
  );
}

/** Copies text and shows a short confirmation toast. */
export function CopyButton({
  value,
  label,
  children,
  className = "ha-icon-btn",
}: {
  value: string;
  label: string;
  children?: ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Older/insecure contexts: fall back to a hidden textarea.
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {}
      ta.remove();
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  }

  return (
    <>
      <button type="button" className={className} onClick={copy} aria-label={`Copy ${label}`} title={`Copy ${label}`}>
        {children ?? <IconCopy />}
      </button>
      {copied && (
        <span className="ha-toast" role="status">
          Copied {label}
        </span>
      )}
    </>
  );
}

/** Accessible confirm dialog - replaces window.confirm so the projector view stays on-brand. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="ha-modal-backdrop" onClick={onCancel}>
      <div
        className="ha-panel ha-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ha-confirm-title"
        aria-describedby="ha-confirm-msg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="ha-confirm-title" className="text-xl font-extrabold">
          {title}
        </h2>
        <p id="ha-confirm-msg" className="ha-muted mt-2">
          {message}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button ref={cancelRef} type="button" className="ha-btn ha-btn-outline" style={{ minHeight: "2.9rem" }} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="ha-btn ha-btn-danger" style={{ minHeight: "2.9rem" }} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Form submit button with a pending state, so a slow network never invites a double submit. */
export function PendingSubmit({ children, pendingLabel }: { children: ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="ha-btn ha-btn-primary ha-btn-block ha-btn-lg" disabled={pending} aria-busy={pending || undefined}>
      {pending ? (
        <>
          <span className="ha-spinner" aria-hidden />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </button>
  );
}
