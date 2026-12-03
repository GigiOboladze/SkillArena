// Shared PDF engine for every Academic Report (pdfkit, server-side, in memory).
//
// pdfkit draws text but does not do per-glyph font fallback, and its own
// wrapper cannot measure mixed-font paragraphs reliably. Reports mix Georgian,
// English, code and math symbols in one line, so this module does its own
// (small) typesetting:
//
//  - fonts: Noto Sans Georgian (Georgian + Latin) and Noto Sans Mono (Latin,
//    Greek, Cyrillic, arrows, math, box drawing), regular and bold, bundled
//    in assets/reports/fonts (SIL OFL). Each code point is drawn with the
//    first font of its chain that actually has the glyph, so Georgian inside
//    code, or "≤ → λ" inside a Georgian sentence, never turns into empty boxes;
//  - every paragraph is measured and wrapped here, word by word (long words
//    and long code lines break by character), preserving the author's line
//    breaks and indentation - so block heights are exact and nothing is ever
//    clipped or drawn past the page edge;
//  - pagination keeps each question block on one page when it fits, moves it
//    whole to the next page when it does not, and only splits a block that is
//    taller than a full page (between lines, never inside one, and never
//    leaving a question's heading alone at the bottom of a page);
//  - page numbers ("Page 2 of 5") are written after layout, when the total
//    is known.
//
// Not marked "server-only" so it can be exercised directly by the report test
// scripts; it has no access to the database or the session - it only renders
// an already-authorized, already-normalized report object.
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

// --------------------------------------------------------------------------
// Assets
// --------------------------------------------------------------------------

type FontKey = "sans" | "sansBold" | "mono" | "monoBold";

const FONT_FILES: Record<FontKey, string> = {
  sans: "NotoSansGeorgian-Regular.ttf",
  sansBold: "NotoSansGeorgian-Bold.ttf",
  mono: "NotoSansMono-Regular.ttf",
  monoBold: "NotoSansMono-Bold.ttf",
};

const FALLBACK: Record<FontKey, FontKey[]> = {
  sans: ["sans", "mono"],
  sansBold: ["sansBold", "monoBold"],
  mono: ["mono", "sans"],
  monoBold: ["monoBold", "sansBold"],
};

type Assets = { fonts: Record<FontKey, Buffer>; logo: Buffer; logoRatio: number };
let assets: Assets | null = null;

/** Bundled fonts + the official light-background logo, read from disk once per process. */
function loadAssets(): Assets {
  if (assets) return assets;
  const root = process.cwd();
  const fontDir = path.join(root, "assets", "reports", "fonts");
  const fonts = Object.fromEntries(
    (Object.keys(FONT_FILES) as FontKey[]).map((k) => [k, fs.readFileSync(path.join(fontDir, FONT_FILES[k]))]),
  ) as Record<FontKey, Buffer>;
  // The official SkillArena lockup with the dark-ink "Skill" wordmark - the
  // variant made for light backgrounds (see src/components/Logo.tsx).
  const logo = fs.readFileSync(path.join(root, "public", "brand", "skillarena-logo-light.png"));
  // PNG IHDR: width/height at bytes 16..23.
  const logoRatio = logo.readUInt32BE(16) / logo.readUInt32BE(20);
  assets = { fonts, logo, logoRatio };
  return assets;
}

// --------------------------------------------------------------------------
// Page geometry and palette (points; 1 mm = 2.8346 pt)
// --------------------------------------------------------------------------

const MM = 72 / 25.4;
export const PAGE = {
  width: 595.28, // A4
  height: 841.89,
  marginX: 20 * MM,
  marginTop: 20 * MM,
  contentBottom: 841.89 - 22 * MM,
};
export const CONTENT_WIDTH = PAGE.width - 2 * PAGE.marginX;

export const COLORS = {
  ink: "#111827",
  body: "#1f2937",
  muted: "#4b5563",
  faint: "#6b7280",
  rule: "#d9dce3",
  hairline: "#e7e9ee",
  accent: "#5b3fd9", // SkillArena violet, darkened for print contrast
  codeFill: "#f4f4f7",
};

// Vertical metrics shared by both Noto families (ascender 1.068, descender 0.292 em).
const ASCENT = 1.068;
const DESCENT = 0.292;

// --------------------------------------------------------------------------
// Typesetting
// --------------------------------------------------------------------------

export type TextStyle = { font: "sans" | "mono"; bold?: boolean; color: string };
export type Span = { text: string; style: TextStyle };

type Piece = { text: string; key: FontKey; color: string; width: number; space: boolean };
export type Line = { pieces: Piece[]; width: number };

type GlyphFont = { hasGlyphForCodePoint?: (cp: number) => boolean };
const coverage: Record<FontKey, Map<number, boolean>> = {
  sans: new Map(),
  sansBold: new Map(),
  mono: new Map(),
  monoBold: new Map(),
};

export class ReportCanvas {
  readonly doc: PDFKit.PDFDocument;
  y = PAGE.marginTop;
  private readonly chunks: Buffer[] = [];
  private readonly done: Promise<Buffer>;
  private readonly logoRatio: number;
  private readonly logo: Buffer;

  constructor(info: { title: string; subject: string }) {
    const a = loadAssets();
    this.logo = a.logo;
    this.logoRatio = a.logoRatio;
    this.doc = new PDFDocument({
      size: "A4",
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
      lang: "en",
      displayTitle: true,
      // Metadata: document title and generic authorship only - never a
      // student's name, username or any id.
      info: { Title: info.title, Subject: info.subject, Author: "SkillArena", Creator: "SkillArena", Producer: "SkillArena" },
    });
    for (const k of Object.keys(FONT_FILES) as FontKey[]) this.doc.registerFont(k, a.fonts[k]);
    this.doc.on("data", (c: Buffer) => this.chunks.push(c));
    this.done = new Promise((resolve, reject) => {
      this.doc.on("end", () => resolve(Buffer.concat(this.chunks)));
      this.doc.on("error", reject);
    });
    this.newPage();
  }

  newPage() {
    this.doc.addPage({ size: "A4", margin: 0 });
    this.y = PAGE.marginTop;
  }

  get atPageTop() {
    return this.y <= PAGE.marginTop + 0.01;
  }

  // ---- glyph coverage -----------------------------------------------------

  private hasGlyph(key: FontKey, cp: number): boolean {
    const cache = coverage[key];
    const hit = cache.get(cp);
    if (hit !== undefined) return hit;
    this.doc.font(key);
    const embedded = (this.doc as unknown as { _font?: { font?: GlyphFont } })._font?.font;
    // If pdfkit's internals ever change shape, fall back to "covered": the
    // primary font is then used for everything, as plain pdfkit would.
    const has = typeof embedded?.hasGlyphForCodePoint === "function" ? embedded.hasGlyphForCodePoint(cp) : true;
    cache.set(cp, has);
    return has;
  }

  private fontFor(primary: FontKey, cp: number): FontKey {
    if (cp <= 0x7e && cp >= 0x20) return primary; // both families cover ASCII
    for (const k of FALLBACK[primary]) if (this.hasGlyph(k, cp)) return k;
    return primary;
  }

  measure(text: string, key: FontKey, size: number): number {
    return this.doc.font(key).fontSize(size).widthOfString(text);
  }

  /** Splits one token into same-font runs. */
  private runs(token: string, style: TextStyle, size: number, space: boolean): Piece[] {
    const primary: FontKey = style.font === "mono" ? (style.bold ? "monoBold" : "mono") : style.bold ? "sansBold" : "sans";
    const out: Piece[] = [];
    let buf = "";
    let bufKey: FontKey | null = null;
    for (const ch of token) {
      const key = this.fontFor(primary, ch.codePointAt(0)!);
      if (bufKey !== null && key !== bufKey) {
        out.push({ text: buf, key: bufKey, color: style.color, width: this.measure(buf, bufKey, size), space });
        buf = "";
      }
      bufKey = key;
      buf += ch;
    }
    if (buf && bufKey) out.push({ text: buf, key: bufKey, color: style.color, width: this.measure(buf, bufKey, size), space });
    return out;
  }

  /**
   * Wraps spans into lines no wider than `maxWidth`. Author line breaks and
   * leading indentation are kept; a soft-wrapped line drops the whitespace it
   * was wrapped at. Tokens wider than a whole line are split by character.
   */
  layout(spans: Span[], size: number, maxWidth: number): Line[] {
    const lines: Line[] = [];
    let cur: Piece[] = [];
    let curW = 0;
    let soft = false;

    const push = (wrapped: boolean) => {
      while (cur.length && cur[cur.length - 1].space) curW -= cur.pop()!.width;
      lines.push({ pieces: cur, width: Math.max(0, curW) });
      cur = [];
      curW = 0;
      soft = wrapped;
    };
    const append = (pieces: Piece[]) => {
      for (const p of pieces) {
        cur.push(p);
        curW += p.width;
      }
    };

    spans.forEach((span) => {
      const segments = span.text.split("\n");
      segments.forEach((segment, si) => {
        if (si > 0) push(false);
        for (const token of segment.match(/\s+|\S+/g) ?? []) {
          const isSpace = /^\s+$/.test(token);
          const pieces = this.runs(token, span.style, size, isSpace);
          const w = pieces.reduce((s, p) => s + p.width, 0);
          if (isSpace) {
            if (cur.length === 0 && soft) continue;
            if (curW + w > maxWidth) {
              push(true);
              continue;
            }
            append(pieces);
            continue;
          }
          if (curW + w <= maxWidth) {
            append(pieces);
            continue;
          }
          if (w <= maxWidth && cur.length > 0) {
            push(true);
            append(pieces);
            continue;
          }
          // Longer than a whole line: break by character.
          for (const p of pieces) {
            let chunk = "";
            for (const ch of p.text) {
              const next = chunk + ch;
              const nextW = this.measure(next, p.key, size);
              if (curW + nextW > maxWidth && (chunk || cur.length > 0)) {
                if (chunk) append([{ ...p, text: chunk, width: this.measure(chunk, p.key, size) }]);
                push(true);
                chunk = ch;
              } else {
                chunk = next;
              }
            }
            if (chunk) append([{ ...p, text: chunk, width: this.measure(chunk, p.key, size) }]);
          }
        }
      });
    });
    push(false);
    return lines;
  }

  /** Draws one laid-out line whose box starts at (x, top). */
  drawLine(line: Line, x: number, top: number, size: number, lineHeight: number) {
    const y = top + (lineHeight - (ASCENT + DESCENT) * size) / 2;
    let cx = x;
    // Merge neighbouring pieces of the same font/colour into one draw call.
    const merged: Piece[] = [];
    for (const p of line.pieces) {
      const last = merged[merged.length - 1];
      if (last && last.key === p.key && last.color === p.color) {
        last.text += p.text;
        last.width += p.width;
      } else merged.push({ ...p });
    }
    for (const p of merged) {
      this.doc.font(p.key).fontSize(size).fillColor(p.color).text(p.text, cx, y, { lineBreak: false });
      cx += p.width;
    }
  }

  /** Single line, truncated with an ellipsis to fit (running heads only). */
  fitOneLine(text: string, style: TextStyle, size: number, maxWidth: number): Line {
    const flat = text.replace(/\s+/g, " ").trim();
    const full = this.layout([{ text: flat, style }], size, Number.MAX_SAFE_INTEGER)[0];
    if (full.width <= maxWidth) return full;
    let chars = [...flat];
    while (chars.length > 1) {
      chars = chars.slice(0, -1);
      const l = this.layout([{ text: chars.join("").trimEnd() + "…", style }], size, Number.MAX_SAFE_INTEGER)[0];
      if (l.width <= maxWidth) return l;
    }
    return full;
  }

  // ---- drawing primitives -------------------------------------------------

  rule(x1: number, x2: number, y: number, color = COLORS.rule, width = 0.6) {
    this.doc.save().moveTo(x1, y).lineTo(x2, y).lineWidth(width).strokeColor(color).stroke().restore();
  }

  /** A vector check mark (no font needed), inside the box (x, y, size). */
  check(x: number, y: number, size: number, color = COLORS.accent) {
    this.doc
      .save()
      .lineWidth(Math.max(1.1, size * 0.16))
      .lineCap("round")
      .lineJoin("round")
      .strokeColor(color)
      .moveTo(x + size * 0.08, y + size * 0.55)
      .lineTo(x + size * 0.4, y + size * 0.86)
      .lineTo(x + size * 0.94, y + size * 0.16)
      .stroke()
      .restore();
  }

  /**
   * A vector radio-style marker inside the box (x, y, size): an empty ring, or
   * a ring with a solid centre when `filled`. Used on student reports for "the
   * option this student selected" - deliberately unlike the check mark that
   * means "correct" on lecturer reports. Shape-based, so it survives grayscale.
   */
  radio(x: number, y: number, size: number, filled: boolean) {
    const r = size / 2;
    const cx = x + r;
    const cy = y + r;
    this.doc.save().lineWidth(0.9).strokeColor(filled ? COLORS.ink : COLORS.faint).circle(cx, cy, r - 0.45).stroke();
    if (filled) this.doc.circle(cx, cy, r * 0.5).fillColor(COLORS.ink).fill();
    this.doc.restore();
  }

  fillRect(x: number, y: number, w: number, h: number, color: string) {
    this.doc.save().rect(x, y, w, h).fillColor(color).fill().restore();
  }

  /** Plain ASCII label drawn straight through pdfkit (static labels only). */
  label(text: string, x: number, top: number, size: number, color: string, opts: { bold?: boolean; spacing?: number } = {}) {
    this.doc
      .font(opts.bold ? "sansBold" : "sans")
      .fontSize(size)
      .fillColor(color)
      .text(text, x, top, { lineBreak: false, characterSpacing: opts.spacing ?? 0 });
  }

  labelWidth(text: string, size: number, opts: { bold?: boolean; spacing?: number } = {}) {
    return this.measure(text, opts.bold ? "sansBold" : "sans", size) + (opts.spacing ?? 0) * [...text].length;
  }

  logoBox(height: number) {
    return { width: height * this.logoRatio, height };
  }

  drawLogo(x: number, y: number, height: number) {
    this.doc.image(this.logo, x, y, { height });
  }

  // ---- pagination ---------------------------------------------------------

  /**
   * Places a block of items. Whole block on this page if it fits; otherwise on
   * a fresh page if it fits there; otherwise split between items, never
   * separating an item from a following item it is kept with.
   */
  place(items: Item[]) {
    const pageHeight = PAGE.contentBottom - PAGE.marginTop;
    const visible = (from: number) => {
      let i = from;
      if (this.atPageTop) while (i < items.length && items[i].spacer) i++;
      return i;
    };
    const total = (from: number) => items.slice(from).reduce((s, it) => s + it.h, 0);

    let start = visible(0);
    if (this.y + total(start) > PAGE.contentBottom && total(start) <= pageHeight && !this.atPageTop) {
      this.newPage();
      start = visible(0);
    }

    for (let i = start; i < items.length; i++) {
      const it = items[i];
      if (it.spacer && this.atPageTop) continue;
      // Height of this item plus everything chained to it with keepWithNext.
      let chain = it.h;
      for (let j = i; j < items.length - 1 && items[j].keepWithNext; j++) chain += items[j + 1].h;
      if (this.y + Math.min(chain, pageHeight) > PAGE.contentBottom && !this.atPageTop) {
        this.newPage();
        if (it.spacer) continue;
      }
      it.draw(this.y);
      this.y += it.h;
    }
  }

  // ---- finishing ----------------------------------------------------------

  /** Footer (and a running head after page 1) on every page, then the PDF bytes. */
  async finish(runningHead: string, generatedOn: string, labels: { generatedBy: string; page: (n: number, t: number) => string }) {
    const range = this.doc.bufferedPageRange();
    const footerTop = PAGE.height - 15 * MM;
    for (let i = range.start; i < range.start + range.count; i++) {
      this.doc.switchToPage(i);
      this.rule(PAGE.marginX, PAGE.width - PAGE.marginX, footerTop - 5, COLORS.hairline, 0.5);
      const left = `${labels.generatedBy} · ${generatedOn}`;
      this.label(left, PAGE.marginX, footerTop, 8, COLORS.faint);
      const pageLabel = labels.page(i - range.start + 1, range.count);
      this.label(pageLabel, PAGE.width - PAGE.marginX - this.labelWidth(pageLabel, 8), footerTop, 8, COLORS.faint);
      if (i > range.start) {
        const head = this.fitOneLine(runningHead, { font: "sans", color: COLORS.faint }, 8, CONTENT_WIDTH);
        this.drawLine(head, PAGE.marginX, 11 * MM, 8, 11);
      }
    }
    this.doc.end();
    return this.done;
  }
}

export type Item = {
  h: number;
  draw: (top: number) => void;
  spacer?: boolean;
  keepWithNext?: boolean;
};

export function spacer(h: number, keepWithNext = false): Item {
  return { h, draw: () => {}, spacer: true, keepWithNext };
}
