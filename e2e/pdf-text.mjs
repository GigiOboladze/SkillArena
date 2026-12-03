// Minimal text extractor for the PDFs SkillArena's report engine writes
// (pdfkit, embedded Type0/Identity-H fonts with ToUnicode CMaps). Test-only:
// it lets the e2e suites assert what a report actually PRINTS - the student's
// own answers, "Not answered", no answer key - instead of trusting the loader.
//
// Scope is deliberately small: uncompressed or FlateDecode streams with a
// direct /Length, hex text strings shown with Tj / TJ, positioned with Tm / Td.
// That is everything pdfkit emits; anything else is ignored.
import zlib from "node:zlib";

function parseObjects(buf) {
  const s = buf.toString("latin1");
  const objs = new Map();
  const head = /(\d+) 0 obj\s*/g;
  let m;
  while ((m = head.exec(s))) {
    const id = Number(m[1]);
    const start = head.lastIndex;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    let body = s.slice(start, end);
    let data = null;
    const streamAt = body.search(/\bstream\r?\n/);
    if (streamAt >= 0) {
      const dict = body.slice(0, streamAt);
      const len = Number(/\/Length (\d+)/.exec(dict)?.[1] ?? NaN);
      let dataStart = start + streamAt + "stream".length;
      if (s[dataStart] === "\r") dataStart++;
      if (s[dataStart] === "\n") dataStart++;
      let raw = buf.subarray(dataStart, Number.isFinite(len) ? dataStart + len : s.indexOf("endstream", dataStart));
      if (/\/FlateDecode/.test(dict)) raw = zlib.inflateSync(raw);
      data = raw;
      body = dict;
      // Skip past the stream so bytes inside it are never parsed as objects.
      head.lastIndex = s.indexOf("endobj", dataStart + raw.length > dataStart ? dataStart : start) + 6;
    } else {
      head.lastIndex = end + 6;
    }
    objs.set(id, { dict: body, data });
  }
  return objs;
}

function parseCMap(text) {
  const map = new Map();
  const hexToStr = (h) => {
    let out = "";
    for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    return out;
  };
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(p[1], 16), hexToStr(p[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const lo = parseInt(p[1], 16);
      const hi = parseInt(p[2], 16);
      if (p[3].startsWith("[")) {
        const dsts = [...p[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToStr(x[1]));
        dsts.forEach((d, i) => map.set(lo + i, d));
      } else {
        const base = hexToStr(p[3].slice(1, -1));
        for (let c = lo; c <= hi; c++) {
          map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - lo)));
        }
      }
    }
  }
  return map;
}

/**
 * Returns { pages: string[], text: string, fontNames: string[], info: string }.
 * Each page is its lines top-to-bottom; pieces on the same baseline are joined
 * left-to-right.
 */
export function extractPdfText(buf) {
  const objs = parseObjects(buf);
  const ref = (txt, key) => {
    const r = new RegExp(`/${key} (\\d+) 0 R`).exec(txt);
    return r ? Number(r[1]) : null;
  };
  // Font resource name -> ToUnicode map (pdfkit names fonts document-wide).
  const fonts = new Map();
  const fontNames = [];
  const fontBase = new Map(); // resource name -> BaseFont (e.g. "...NotoSansGeorgian-Bold")
  for (const { dict } of objs.values()) {
    const block = /\/Font\s*<<([\s\S]*?)>>/.exec(dict);
    if (!block) continue;
    for (const f of block[1].matchAll(/\/(\w+)\s+(\d+)\s+0\s+R/g)) {
      if (fonts.has(f[1])) continue;
      const fontObj = objs.get(Number(f[2]));
      const tu = fontObj && ref(fontObj.dict, "ToUnicode");
      const cmap = tu != null && objs.get(tu)?.data ? parseCMap(objs.get(tu).data.toString("latin1")) : new Map();
      fonts.set(f[1], cmap);
      const base = /\/BaseFont \/([^\s/]+)/.exec(fontObj?.dict ?? "");
      if (base) {
        fontNames.push(base[1]);
        fontBase.set(f[1], base[1]);
      }
    }
  }
  // Pages in document order.
  const root = [...objs.values()].find((o) => /\/Type \/Pages/.test(o.dict) && !/\/Parent/.test(o.dict));
  const order = [];
  const walk = (dict) => {
    const kids = /\/Kids \[([^\]]*)\]/.exec(dict);
    for (const k of kids ? kids[1].matchAll(/(\d+) 0 R/g) : []) {
      const o = objs.get(Number(k[1]));
      if (!o) continue;
      if (/\/Type \/Pages/.test(o.dict)) walk(o.dict);
      else order.push(o);
    }
  };
  if (root) walk(root.dict);

  const allPieces = [];
  const pages = order.map((page, pageIndex) => {
    const contentIds = [];
    const arr = /\/Contents \[([^\]]*)\]/.exec(page.dict);
    if (arr) for (const c of arr[1].matchAll(/(\d+) 0 R/g)) contentIds.push(Number(c[1]));
    else if (ref(page.dict, "Contents") != null) contentIds.push(ref(page.dict, "Contents"));
    const content = contentIds.map((id) => objs.get(id)?.data?.toString("latin1") ?? "").join("\n");
    const pieces = [];
    let font = null;
    let x = 0;
    let y = 0;
    const tokens = content.match(/\[(?:[^\]\\]|\\.)*\]|<[0-9a-fA-F\s]*>|\/[^\s/[\]<>()]+|-?\d*\.?\d+|[A-Za-z*'"]+/g) ?? [];
    const stack = [];
    const decode = (hex) => {
      const cmap = fonts.get(font) ?? new Map();
      const h = hex.replace(/\s+/g, "");
      let out = "";
      for (let i = 0; i + 4 <= h.length; i += 4) out += cmap.get(parseInt(h.slice(i, i + 4), 16)) ?? "�";
      return out;
    };
    for (const t of tokens) {
      if (t === "Tf") { font = String(stack[stack.length - 2] ?? "").replace(/^\//, ""); stack.length = 0; }
      else if (t === "Tm") { x = Number(stack[stack.length - 2]); y = Number(stack[stack.length - 1]); stack.length = 0; }
      else if (t === "Td" || t === "TD") { x += Number(stack[stack.length - 2]); y += Number(stack[stack.length - 1]); stack.length = 0; }
      else if (t === "Tj") { const s = stack[stack.length - 1]; if (s?.startsWith("<")) pieces.push({ page: pageIndex, x, y, f: fontBase.get(font) ?? "", s: decode(s.slice(1, -1)) }); stack.length = 0; }
      else if (t === "TJ") {
        const a = stack[stack.length - 1] ?? "";
        const s = [...a.matchAll(/<([0-9a-fA-F\s]*)>/g)].map((p) => decode(p[1])).join("");
        pieces.push({ page: pageIndex, x, y, f: fontBase.get(font) ?? "", s });
        stack.length = 0;
      } else if (/^[A-Za-z*'"]+$/.test(t)) stack.length = 0;
      else stack.push(t);
    }
    allPieces.push(...pieces);
    const lines = new Map();
    for (const p of pieces) {
      const key = Math.round(p.y * 2) / 2;
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(p);
    }
    return [...lines.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, ps]) => ps.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  });

  const infoId = Number(/\/Info (\d+) 0 R/.exec(buf.toString("latin1"))?.[1] ?? NaN);
  // Document-info values are usually indirect string objects: resolve them.
  const decodePdfString = (raw) => {
    const t = raw.trim();
    if (t.startsWith("<") && !t.startsWith("<<")) {
      const h = t.slice(1, -1).replace(/\s+/g, "");
      const bytes = Buffer.from(h, "hex");
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return bytes.subarray(2).swap16().toString("utf16le");
      return bytes.toString("latin1");
    }
    if (t.startsWith("(")) {
      const lit = t
        .slice(1, t.lastIndexOf(")"))
        .replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)))
        .replace(/\\([()\\])/g, "$1");
      if (lit.charCodeAt(0) === 0xfe && lit.charCodeAt(1) === 0xff) {
        return Buffer.from(lit.slice(2), "latin1").swap16().toString("utf16le");
      }
      return lit;
    }
    return t;
  };
  const infoDict = Number.isFinite(infoId) ? objs.get(infoId)?.dict ?? "" : "";
  const info = [...infoDict.matchAll(/\/(\w+)\s+(?:(\d+) 0 R|(\([^)]*\)|<[^>]*>))/g)]
    .map((m) => `${m[1]}: ${decodePdfString(m[2] ? objs.get(Number(m[2]))?.dict ?? "" : m[3])}`)
    .join("\n");
  return { pages, text: pages.join("\n\f\n"), fontNames, info, pieces: allPieces };
}

/**
 * Text drawn in a bold font, as runs: consecutive bold pieces on one baseline
 * of one page joined with spaces, with an option's leading letter ("C. ")
 * removed. On SkillArena reports bold marks the correct option (lecturer) or
 * the student's own selection (student), besides headings and labels.
 */
export function boldTexts(buf) {
  const { pieces } = extractPdfText(buf);
  const out = [];
  let run = [];
  let last = null;
  const flush = () => {
    const text = run.join(" ").replace(/\s+/g, " ").trim().replace(/^[A-Z]{1,2}\.\s*/, "");
    if (text) out.push(text);
    run = [];
  };
  for (const p of pieces) {
    const bold = /Bold/.test(p.f);
    const newLine = last && (last.page !== p.page || Math.abs(last.y - p.y) > 0.25);
    if (!bold || newLine) flush();
    if (bold) run.push(p.s);
    last = p;
  }
  flush();
  return out;
}

/** Whitespace-collapsed text, for robust `includes` checks. */
export const flat = (s) => s.replace(/\s+/g, " ");
