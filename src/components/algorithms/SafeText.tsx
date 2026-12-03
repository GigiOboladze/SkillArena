import type { ReactNode } from "react";

/**
 * Renders a problem statement written in a small Markdown subset:
 *   blank-line separated paragraphs, ```fenced code```, `inline code`,
 *   **bold**, "- " / "1. " lists and "## " / "### " headings.
 *
 * XSS-safe by construction: the text is split into plain strings and every
 * piece becomes a React text node - nothing is ever passed as HTML
 * (no dangerouslySetInnerHTML), so "<script>" just shows as text.
 */
export function SafeText({ text, className = "" }: { text: string; className?: string }) {
  if (!text.trim()) return null;
  return <div className={`sa-al-prose ${className}`}>{renderBlocks(text)}</div>;
}

function renderBlocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      i++; // closing fence (or end)
      out.push(
        <pre key={key++} className="sa-al-code">
          <code>{code.join("\n")}</code>
        </pre>
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{2,4})\s+(.*)$/.exec(line);
    if (heading) {
      out.push(<h4 key={key++}>{inline(heading[2])}</h4>);
      i++;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      out.push(<ul key={key++}>{items.map((t, k) => <li key={k}>{inline(t)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ""));
      out.push(<ol key={key++}>{items.map((t, k) => <li key={k}>{inline(t)}</li>)}</ol>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith("```") && !/^\s*([-*]|\d+[.)])\s+/.test(lines[i]) && !/^#{2,4}\s/.test(lines[i])) {
      para.push(lines[i++]);
    }
    out.push(
      <p key={key++}>
        {para.map((t, k) => (
          <span key={k}>
            {k > 0 && <br />}
            {inline(t)}
          </span>
        ))}
      </p>
    );
  }
  return out;
}

/** `code` and **bold** inside a line; everything else is literal text. */
function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) parts.push(<code key={k++}>{m[1]}</code>);
    else parts.push(<strong key={k++}>{m[2]}</strong>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
