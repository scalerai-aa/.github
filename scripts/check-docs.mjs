#!/usr/bin/env node
// Scale-R documentation checker. Canonical copy: engineering-handbook/tools/check-docs.mjs.
// Other repositories vendor an identical copy at scripts/check-docs.mjs (kept in sync by
// engineering-handbook/tools/sync-vendored.mjs). Standard library only (ADR-0005).
//
// Checks, for every tracked text file under the repository root:
//   - required repository files exist (CONVENTIONS.md §1)
//   - UTF-8 without BOM, LF line endings, final newline
//   - relative Markdown links and images point at files that exist
//   - documentation avoids stock marketing phrases (signature-system: language/)
// Usage: node scripts/check-docs.mjs [repo-root]   (exit 1 on any problem)

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const REQUIRED_FILES = [
  "README.md",
  "ARCHITECTURE.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CHANGELOG.md",
  "LICENSE",
  "AGENTS.md",
  ".github/CODEOWNERS",
  ".gitignore",
  ".editorconfig",
];

const TEXT_EXTENSIONS = new Set([
  ".md", ".mjs", ".js", ".cjs", ".ts", ".tsx", ".json", ".yml", ".yaml", ".sql", ".css",
  ".html", ".txt", ".toml", ".sh", ".svg", ".gitignore", ".editorconfig", "",
]);
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", "coverage", ".output", ".turbo"]);

// Phrases that must not appear as default product or documentation copy (signature-system:
// language/avoid.md). Matched case-insensitively as whole phrases. Quoting them inside
// backticks (for example when documenting this list) is allowed.
export const AVOID_PHRASES = [
  "unlock your potential",
  "supercharge",
  "seamless experience",
  "seamlessly",
  "to the next level",
  "welcome to your dashboard",
  "experience the power of",
  "your journey starts here",
  "revolutionise your",
  "revolutionize your",
  "cutting-edge",
  "game-changer",
  "game changer",
  "best-in-class",
  "world-class",
  "effortlessly",
  "unleash",
];

export function listFiles(root, dir = root, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) listFiles(root, full, out);
    else out.push(full);
  }
  return out;
}

function isText(file) {
  const base = file.split(sep).pop();
  if (base === "LICENSE" || base === "CODEOWNERS") return true;
  return TEXT_EXTENSIONS.has(extname(file).toLowerCase()) && !base.endsWith(".lock");
}

// Removes fenced code blocks and inline code spans so examples are not checked as prose.
export function stripCode(markdown) {
  return markdown.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "").replace(/`[^`\n]*`/g, "");
}

export function findLinks(markdown) {
  const links = [];
  const text = stripCode(markdown);
  const re = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = re.exec(text))) links.push(m[1]);
  const refRe = /^\s*\[[^\]]+\]:\s*(\S+)/gm;
  while ((m = refRe.exec(text))) links.push(m[1]);
  return links;
}

export function isExternal(link) {
  return /^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith("//") || link.startsWith("#");
}

export function checkFile(root, file, content) {
  const problems = [];
  const rel = relative(root, file).split(sep).join("/");
  const buf = content;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) problems.push(`${rel}: starts with a UTF-8 byte-order mark`);
  const text = buf.toString("utf8");
  if (text.includes("\r\n")) problems.push(`${rel}: uses CRLF line endings (use LF)`);
  if (text.length > 0 && !text.endsWith("\n")) problems.push(`${rel}: missing final newline`);
  if (extname(file).toLowerCase() === ".md") {
    for (const link of findLinks(text)) {
      if (isExternal(link)) continue;
      const target = decodeURIComponent(link.split("#")[0].split("?")[0]);
      if (!target) continue;
      const abs = target.startsWith("/") ? join(root, target) : resolve(dirname(file), target);
      if (!existsSync(abs)) problems.push(`${rel}: broken link -> ${link}`);
    }
    const prose = stripCode(text).toLowerCase();
    for (const phrase of AVOID_PHRASES) {
      if (prose.includes(phrase)) problems.push(`${rel}: uses the stock phrase "${phrase}" (see signature-system: language/avoid.md)`);
    }
  }
  return problems;
}

export function checkRepository(root, { required = REQUIRED_FILES } = {}) {
  const problems = [];
  for (const f of required) if (!existsSync(join(root, f))) problems.push(`missing required file: ${f}`);
  for (const file of listFiles(root)) {
    if (!isText(file)) continue;
    problems.push(...checkFile(root, file, readFileSync(file)));
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const problems = checkRepository(root);
  if (problems.length) {
    console.error(`check-docs: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("check-docs: ok");
}
