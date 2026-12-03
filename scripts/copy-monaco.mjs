// Copies the Monaco editor's prebuilt AMD bundle from node_modules into
// public/monaco/vs so the Algorithms code editor loads it from SkillArena's own
// origin (no third-party CDN at run time). Runs automatically before
// `npm run build` and `npm run dev` (the "prebuild"/"predev" scripts) and is
// safe to run repeatedly.
// Only JavaScript support is copied - other languages and translations are skipped.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "node_modules", "monaco-editor", "min", "vs");
const dest = path.join(root, "public", "monaco", "vs");

if (!existsSync(src)) {
  console.warn("[monaco] monaco-editor is not installed - skipping copy (the code editor will fall back to a plain text editor).");
  process.exit(0);
}

const KEEP_BASIC = new Set(["javascript", "typescript"]);
const KEEP_LANGUAGE = new Set(["typescript"]); // JS/TS IntelliSense worker
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, {
  recursive: true,
  filter: (from) => {
    const rel = path.relative(src, from).split(path.sep);
    if (rel.length === 1 && /^nls\.messages\./.test(rel[0])) return false;
    if (rel[0] === "basic-languages" && rel.length >= 2 && statSync(from).isDirectory() && !KEEP_BASIC.has(rel[1])) return false;
    if (rel[0] === "language" && rel.length >= 2 && statSync(from).isDirectory() && !KEEP_LANGUAGE.has(rel[1])) return false;
    return true;
  },
});
const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(dir, e.name)) : statSync(path.join(dir, e.name)).size), 0);
console.log(`[monaco] copied editor to public/monaco/vs (${(size(dest) / 1048576).toFixed(1)} MB)`);
