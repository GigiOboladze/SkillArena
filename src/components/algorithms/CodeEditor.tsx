"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { OnMount } from "@monaco-editor/react";

/**
 * The JavaScript code editor used by the Algorithms pages.
 *
 * Desktop: Monaco (the VS Code editor), loaded lazily and only on the pages
 * that render this component, from SkillArena's own /monaco folder (copied
 * from node_modules at build time - no third-party CDN).
 * Phones/tablets (coarse pointer or narrow screen), or if Monaco fails to
 * load: a plain monospace textarea with Tab-to-indent, which works with
 * on-screen keyboards. Both report every change through onChange, and when
 * `name` is set a hidden input carries the value for ordinary <form> posts.
 */
type Props = {
  value: string;
  onChange?: (value: string) => void;
  name?: string;
  height?: number | string;
  readOnly?: boolean;
  ariaLabel?: string;
  /** Force the plain editor (e.g. tests or user choice). */
  plain?: boolean;
};

type MonacoEditorComponent = typeof import("@monaco-editor/react").default;
let monacoComponent: Promise<MonacoEditorComponent> | null = null;
function loadMonaco(): Promise<MonacoEditorComponent> {
  monacoComponent ??= import("@monaco-editor/react").then((mod) => {
    // Absolute URL: Monaco's web workers resolve this path from inside a
    // worker, where a bare "/monaco/vs" can't be parsed.
    mod.loader.config({ paths: { vs: `${window.location.origin}/monaco/vs` } });
    return mod.default;
  });
  return monacoComponent;
}

function prefersPlainEditor() {
  return window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 760;
}
function subscribeViewport(cb: () => void) {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "vs-dark";
}
function subscribeTheme(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => obs.disconnect();
}

export function CodeEditor({ value, onChange, name, height = 420, readOnly = false, ariaLabel = "Code editor", plain = false }: Props) {
  // Theme and device type are read from the browser (html[data-theme], media
  // queries); the server render assumes dark + plain so markup stays stable.
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "vs-dark");
  const smallDevice = useSyncExternalStore(subscribeViewport, prefersPlainEditor, () => true);
  const usePlain = plain || smallDevice;
  const [Editor, setEditor] = useState<MonacoEditorComponent | null>(null);
  const [failed, setFailed] = useState(false);
  const [internal, setInternal] = useState(value);
  const [prevValue, setPrevValue] = useState(value);

  // Controlled from outside (e.g. "Reset to starter code").
  if (value !== prevValue) {
    setPrevValue(value);
    setInternal(value);
  }

  useEffect(() => {
    if (usePlain || Editor) return;
    let cancelled = false;
    loadMonaco()
      .then((C) => !cancelled && setEditor(() => C))
      .catch(() => !cancelled && setFailed(true));
    // If the bundle can't be fetched, don't leave the student without an editor.
    const fallback = setTimeout(() => !cancelled && setFailed(true), 12_000);
    return () => {
      cancelled = true;
      clearTimeout(fallback);
    };
  }, [usePlain, Editor]);

  const mode = usePlain || (failed && !Editor) ? "plain" : Editor ? "monaco" : "loading";

  const update = (v: string) => {
    setInternal(v);
    onChange?.(v);
  };

  const onMount: OnMount = (editor) => {
    editor.updateOptions({ tabSize: 2 });
  };

  return (
    <div className="sa-al-editor" style={{ height }} data-editor={mode}>
      {name && <input type="hidden" name={name} value={internal} />}
      {mode === "monaco" && Editor ? (
        <Editor
          height="100%"
          defaultLanguage="javascript"
          value={internal}
          theme={theme}
          onChange={(v) => update(v ?? "")}
          onMount={onMount}
          loading={<div className="sa-al-editor-loading">Loading editor…</div>}
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 14,
            fontFamily: "var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace",
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
            wordWrap: "on",
            renderLineHighlight: "line",
            padding: { top: 12, bottom: 12 },
            ariaLabel,
          }}
        />
      ) : mode === "plain" ? (
        <textarea
          className="sa-al-textarea"
          value={internal}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Tab" || readOnly) return;
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: s, selectionEnd: end } = el;
            const next = `${internal.slice(0, s)}  ${internal.slice(end)}`;
            update(next);
            requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
          }}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label={ariaLabel}
        />
      ) : (
        <div className="sa-al-editor-loading">Loading editor…</div>
      )}
    </div>
  );
}
