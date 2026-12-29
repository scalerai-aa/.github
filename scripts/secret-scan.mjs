#!/usr/bin/env node
// Scale-R secret scanner (ADR-0009). Node standard library only (ADR-0005).
//
// Scans a repository for committed credentials and exits 1 when it finds any.
// It never prints a matched secret: findings show file, line, column, rule id and a
// redacted preview such as `ghp_****`.
//
// What it scans, in order of precedence:
//   1. explicit paths given on the command line (directories are walked);
//   2. with --staged, the staged contents of added/changed files (pre-commit use);
//   3. otherwise `git ls-files --cached --others --exclude-standard` when the root is in
//      a git work tree, falling back to walking the tree (skipping .git and node_modules).
//
// Suppressions:
//   - `.secret-scan-allow.json` at the root (or --allow-file): {"paths": [globs], "values": [exact values]}
//   - the marker `secret-scan:allow` on the same line as the finding.
//
// Usage: node tools/secret-scan.mjs [--json] [--staged] [--root DIR] [--allow-file FILE]
//                                   [--exclude GLOB]... [--no-untracked] [--max-bytes N] [PATH...]
// Exit codes: 0 no findings, 1 findings, 2 usage or configuration error.

import { readFileSync, readdirSync, statSync, existsSync, lstatSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve, relative, sep, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

export const ALLOW_MARKER = "secret-scan:allow";
export const DEFAULT_ALLOW_FILE = ".secret-scan-allow.json";
export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
export const GENERIC_MIN_LENGTH = 12;
export const GENERIC_MIN_ENTROPY = 3.5;
const WALK_SKIP_DIRS = new Set([".git", "node_modules"]);

// Values that are obviously placeholders. Compared case-insensitively against the secret
// part of a connection string or generic assignment. Repositories add their own through
// the allowlist file's "values".
export const DEFAULT_PLACEHOLDERS = [
  "password", "pass", "passwd", "secret", "changeme", "change-me", "change_me",
  "example", "placeholder", "redacted", "dummy", "sample",
];
// Whole words that mark a value as illustrative rather than real. A value counts as a
// placeholder when one of these is the whole value or a whole word of it, split on
// non-alphanumeric characters ("your-api-key-here", "REPLACE_ME"); a word buried inside a
// longer run of letters and digits does not count, so a random value that happens to contain
// "your" or "todo" is still checked.
export const PLACEHOLDER_WORDS = ["example", "placeholder", "changeme", "your", "dummy", "sample", "redacted", "replace", "todo", "fake"];
// Well-known local development credentials, accepted only when the host is the local machine
// or a single-label host such as a Docker Compose service name (`db`, `postgres`).
export const LOCAL_DEFAULT_CREDENTIALS = ["postgres:postgres", "app:app"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0"]);

const DASH5 = "-".repeat(5);

// Generic assignment keys: anything containing one of these words, as in DB_PASSWORD,
// "api_key", clientSecret or AUTH_TOKEN.
const GENERIC_KEY = String.raw`[A-Za-z0-9_.-]*(?:password|passwd|passphrase|secret|api[_-]?key|apikey|access[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|private[_-]?key|signing[_-]?key|token)[A-Za-z0-9_.-]*`;
const GENERIC_VALUE_CHARS = String.raw`[^\s"'\x60,;()\[\]{}<>]`;

/**
 * Each rule has an id, a description, a global regex and `visible`: how many leading
 * characters of the match are safe to show (a fixed, non-secret prefix), or a function
 * returning the preview. `secretGroup` names the capture group holding the secret part
 * when only part of the match is secret.
 */
export const RULES = [
  {
    id: "private-key",
    description: "PEM or OpenSSH private key block header",
    regex: new RegExp(`${DASH5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?${DASH5}`, "g"),
    preview: () => `${DASH5}BEGIN ****`,
  },
  {
    id: "putty-private-key",
    description: "PuTTY private key file (PuTTY-User-Key-File-N: header)",
    regex: /PuTTY-User-Key-File-\d+:/g,
    preview: () => "PuTTY-User-Key-File-****",
  },
  {
    id: "aws-access-key-id",
    description: "AWS access key id (AKIA, ASIA, ABIA, ACCA prefixes)",
    regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
    visible: 4,
  },
  {
    id: "github-token",
    description: "GitHub token (ghp_, gho_, ghs_, ghu_, ghr_)",
    regex: /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{36,255}\b/g,
    visible: 4,
  },
  {
    id: "github-fine-grained-pat",
    description: "GitHub fine-grained personal access token (github_pat_)",
    regex: /\bgithub_pat_[A-Za-z0-9_]{50,255}\b/g,
    visible: 11,
  },
  {
    id: "gitlab-token",
    description: "GitLab personal access token (glpat-)",
    regex: /\bglpat-[A-Za-z0-9_-]{20,255}/g,
    visible: 6,
  },
  {
    id: "npm-token",
    description: "npm access token (npm_ followed by 36 characters)",
    regex: /\bnpm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/g,
    visible: 4,
  },
  {
    id: "anthropic-api-key",
    description: "Anthropic API key (sk-ant-)",
    regex: /\bsk-ant-[A-Za-z0-9_-]{32,255}/g,
    visible: 7,
    accept: (m) => hasMixedCharacters(m[0].slice(7)),
  },
  {
    id: "openai-api-key",
    description: "OpenAI API key (sk-proj-, sk-svcacct-, sk-admin- or legacy sk-)",
    regex: /\bsk-(?!ant-)(?:(?:proj|svcacct|admin)-)?[A-Za-z0-9_-]{32,255}/g,
    visible: 3,
    accept: (m) => hasMixedCharacters(m[0].slice(3)),
  },
  {
    id: "slack-token",
    description: "Slack token (xoxa-, xoxb-, xoxp-, xoxo-, xoxs-, xoxr-) or app-level token (xapp-)",
    regex: /\b(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,250}/g,
    visible: 5,
  },
  {
    id: "sendgrid-api-key",
    description: "SendGrid API key (SG.<id>.<secret>)",
    regex: /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{16,64}(?![A-Za-z0-9_-])/g,
    visible: 3,
    accept: (m) => hasMixedCharacters(m[0].slice(3)),
  },
  {
    id: "twilio-api-key",
    description: "Twilio API key SID (SK followed by 32 hexadecimal characters)",
    regex: /\bSK[0-9a-f]{32}\b/g,
    visible: 2,
  },
  {
    id: "google-oauth-client-secret",
    description: "Google OAuth client secret (GOCSPX-)",
    regex: /\bGOCSPX-[A-Za-z0-9_-]{24,64}/g,
    visible: 7,
  },
  {
    id: "slack-webhook-url",
    description: "Slack incoming webhook URL",
    regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9_]+\/B[A-Za-z0-9_]+\/[A-Za-z0-9_]+/g,
    visible: "https://hooks.slack.com/services/".length,
  },
  {
    id: "stripe-secret-key",
    description: "Stripe secret or restricted key, live or test mode (sk_live_, sk_test_, rk_live_, rk_test_)",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,255}\b/g,
    visible: 8,
  },
  {
    id: "stripe-webhook-secret",
    description: "Stripe webhook signing secret (whsec_)",
    regex: /\bwhsec_[A-Za-z0-9+/=]{24,255}/g,
    visible: 6,
  },
  {
    id: "azure-storage-account-key",
    description: "Azure connection string AccountKey= or SharedAccessKey= value",
    regex: /\b(AccountKey|SharedAccessKey)=([A-Za-z0-9+/]{32,}={0,2})/g,
    secretGroup: 2,
    preview: (m) => `${m[1]}=****`,
    accept: (m, ctx) => !isPlaceholder(m[2], ctx.allowValues),
  },
  {
    id: "authorization-bearer-token",
    description: "Authorization: Bearer header with a literal token",
    regex: /\bAuthorization["']?[ \t]*[:=,][ \t]*["']?Bearer[ \t]+([A-Za-z0-9._~+/-]{16,}=*)/gi,
    secretGroup: 1,
    preview: () => "Authorization: Bearer ****",
    accept: (m, ctx) => isLikelyGenericSecret(m[1], ctx.text[m.index + m[0].length], ctx.allowValues),
  },
  {
    id: "google-api-key",
    description: "Google API key (AIza followed by 35 characters)",
    regex: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g,
    visible: 4,
  },
  {
    id: "jwt",
    description: "JSON Web Token (header and payload segments start with eyJ)",
    regex: /\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g,
    visible: 3,
  },
  {
    id: "connection-string-credentials",
    description: "URL or connection string with an embedded password (scheme://user:pass@host)",
    regex: /\b([a-z][a-z0-9+.-]{1,30}):\/\/([^\s:/@'"\x60<>]+):([^\s@'"\x60<>]+)@([^\s/'"\x60<>?#]+)/gi,
    secretGroup: 3,
    preview: (m) => `${m[1]}://****:****@****`,
    accept: (m, ctx) =>
      !isPlaceholder(m[3], ctx.allowValues) &&
      // host:port/path@x is a URL path, not user:password@host
      !/^\d{1,5}(?:\/|$)/.test(m[3]) &&
      !isLocalDefaultCredential(m[2], m[3], m[4]),
  },
  {
    id: "generic-secret-assignment",
    description: "password=, secret=, api_key=, token= style assignment with a high-entropy value",
    regex: new RegExp(
      String.raw`(?<![A-Za-z0-9_])(${GENERIC_KEY})["']?[ \t]*(?::=|=>|=|:)[ \t]*(["'\x60]?)(${GENERIC_VALUE_CHARS}{1,512})\2`,
      "gi",
    ),
    secretGroup: 3,
    preview: (m) => `${m[1]}=****`,
    accept: (m, ctx) => isLikelyGenericSecret(m[3], ctx.text[m.index + m[0].length], ctx.allowValues, m[1]),
  },
];

const SPECIFIC_RULE_IDS = new Set(RULES.filter((r) => !r.secretGroup).map((r) => r.id));

/** Shannon entropy in bits per character. */
export function shannonEntropy(value) {
  if (!value) return 0;
  const counts = new Map();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  const n = [...value].length;
  let h = 0;
  for (const c of counts.values()) {
    const p = c / n;
    h -= p * Math.log2(p);
  }
  return h;
}

/** True when a token body mixes letters and digits with enough entropy to be random. */
function hasMixedCharacters(body) {
  return /\d/.test(body) && /[A-Za-z]/.test(body) && shannonEntropy(body) >= GENERIC_MIN_ENTROPY;
}

// Frequent English letter pairs. Words and identifiers are made mostly of these; random
// letters hit them about a third of the time, so the share of frequent pairs inside letter
// runs separates `tokenizerVersion` from `wxcrWjarMdofq`.
const COMMON_BIGRAMS = new Set(
  ("th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ra ce li ch ll be ma si om ur ca el ta la ns di fo ho pe ec pr no ct us ac ot il tr ly nc et ut ss so rs un lo wa ge ie wh ee wi em ad ol rt po we na ul ni ts mo ow pa im mi ai sh ir su id os iv ia am fi ci vi pl ig tu ev ld ry mp fe bl ab gh ty op wo sa ay ex ke fr oo av ag if ap gr od bo sp rd do uc bu ei ov by rm ep tt oc fa ef cu rn sc gi da yo cr cl du ga qu ue ff ba ey ls va um pp ua up lu go ht ru ug ds lt pi rc rr eg au ck ew mu br bi pt ak pu ui rg ib tl ny ki rk ys ob mm fu ph og ms ye ud mb ip ub oi rl gu dr").split(" "),
);
const WORD_BIGRAM_MIN = 0.65;

/** Share of letter pairs inside the runs that are frequent English pairs (1 when no pairs). */
function bigramScore(runs) {
  let pairs = 0;
  let common = 0;
  for (const run of runs) {
    const lower = run.toLowerCase();
    for (let i = 0; i + 1 < lower.length; i++) {
      pairs++;
      if (COMMON_BIGRAMS.has(lower.slice(i, i + 2))) common++;
    }
  }
  return pairs === 0 ? 1 : common / pairs;
}

const VERSION_SEGMENT = /^v\d{1,4}$/i;
const LETTER_OR_DIGIT_RUNS = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g;

/** A run of letters that could be a word or a common abbreviation, not random letters. */
function isWordLike(run) {
  if (run.length <= 4) return true; // abbreviations: x, csrf, api, db, url
  if (run.length > 24) return false;
  return /[aeiouy]/i.test(run) && !/[^aeiouy]{5,}/i.test(run);
}

/**
 * Analyses one separator-free part (camelCase, PascalCase, a word or an abbreviation).
 * Returns "word" (contains a pronounceable run of three or more letters), "code" (a short
 * abbreviation or code such as `csrf`, `x`, `cl100k`) or null for something random-looking.
 */
function classifyPart(part) {
  if (VERSION_SEGMENT.test(part) || /^\d{1,4}$/.test(part)) return "number";
  const runs = part.match(LETTER_OR_DIGIT_RUNS) ?? [];
  const letters = runs.filter((r) => !/^\d/.test(r));
  const digits = runs.filter((r) => /^\d/.test(r));
  const camel =
    letters.length > 0 &&
    !digits.some((d) => d.length > 4) &&
    digits.length <= letters.length &&
    letters.every(isWordLike) &&
    letters.filter((r) => r.length <= 2).length <= Math.ceil(letters.length / 3);
  const longer = letters.filter((r) => r.length >= 3);
  const voweled = longer.filter((r) => /[aeiou]/i.test(r)).length;
  if (camel && voweled > 0 && voweled * 3 >= longer.length && !(part.length <= 6 && digits.length) && bigramScore(letters) >= WORD_BIGRAM_MIN) return "word";
  if (/^[A-Za-z0-9]{1,6}$/.test(part) && /[A-Za-z]/.test(part)) return digits.length ? "digit-code" : "code";
  return null;
}

/**
 * True for code identifiers and prose-like names: camelCase, PascalCase, snake_case,
 * kebab-case or dotted names built from word-like parts, such as `someLongIdentifierName`,
 * `SECURITY_READ_TOKEN_2026`, `x-csrf-token-v2`, `cl100k_base_2024_v3` or `tokens.css`.
 * Random strings fail because they split into many one- or two-letter runs, long digit runs,
 * unpronounceable runs or long parts that are neither words nor short codes. A plain-words
 * passphrase also passes, which is the accepted cost of not flagging every identifier.
 */
export function isIdentifierLike(value) {
  if (!/^[A-Za-z]/.test(value)) return false;
  const kinds = identifierParts(value);
  if (!kinds) return false;
  const words = kinds.filter((k) => k === "word").length;
  return words >= 1 && kinds.filter((k) => k === "digit-code").length <= words;
}

/** Kinds of the separator-delimited parts of a name, or null when any part looks random. */
function identifierParts(value) {
  if (!/^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*$/.test(value)) return null;
  const kinds = value.split(/[-_.]/).map(classifyPart);
  return kinds.includes(null) ? null : kinds;
}

/** A path segment: a name made only of words, abbreviations and short numbers or codes. */
function isPathSegment(segment) {
  const kinds = identifierParts(segment.replace(/^@/, ""));
  if (!kinds) return false;
  const words = kinds.filter((k) => k === "word").length;
  return kinds.filter((k) => k === "digit-code").length <= Math.max(words, 1);
}

/**
 * True for absolute paths and relative paths with at least one slash whose every segment is
 * an identifier or file name: `/var/lib/app/tokens-v2/out`, `packages/tokens/dist/tokens.css`,
 * `./bin/cli.mjs`. Base64 values with slashes fail because their segments are random.
 */
export function isPathLike(value) {
  if (!value.includes("/") || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  const segments = value.replace(/^\//, "").replace(/\/$/, "").split("/");
  if (!value.startsWith("/") && segments.length < 2) return false;
  // The first segment may be a variable or home directory: $HOME/src/..., ${ROOT}/..., ~/...
  if (/^(?:\$\{?[A-Za-z_]\w*\}?|~)$/.test(segments[0])) segments.shift();
  const names = segments.filter((s) => s !== "." && s !== "..");
  return names.every(isPathSegment) && names.some((s) => (identifierParts(s.replace(/^@/, "")) ?? []).includes("word"));
}

/** Whole words of a value, split on anything that is not a letter or digit. */
function plainWords(value) {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** True when the whole value, or a whole word of it, marks it as a placeholder. */
export function hasPlaceholderWord(value) {
  const words = plainWords(value);
  if (words.some((w) => PLACEHOLDER_WORDS.includes(w) || /^x{3,}$/.test(w))) return true;
  for (let i = 0; i + 1 < words.length; i++) if (words[i] === "change" && words[i + 1] === "me") return true;
  return false;
}

function isTemplate(value) {
  // ${VAR}, $(command), %VAR%, double-brace template variables, <placeholder>, ***, and $VAR / $camelVar references.
  if (/^(?:\$\{|\$\(|%|\{\{|<|\*{3,})/.test(value)) return true;
  if (/^\$[A-Za-z_]\w*$/.test(value) && isIdentifierLike(value.slice(1).replace(/_+$/, ""))) return true;
  return /^(?:process\.env|import\.meta\.env|os\.environ|env\.|secrets\.|vars\.)/i.test(value);
}

export function isPlaceholder(value, allowValues = new Set()) {
  if (!value) return true;
  if (allowValues.has(value)) return true;
  const lower = value.toLowerCase();
  if (DEFAULT_PLACEHOLDERS.includes(lower)) return true;
  if (/^(.)\1+$/.test(value)) return true; // xxxxxx, ******
  return isTemplate(value);
}

/** postgres:postgres or app:app against localhost or a single-label (Compose service) host. */
export function isLocalDefaultCredential(user, password, hostPort) {
  if (!LOCAL_DEFAULT_CREDENTIALS.includes(`${user}:${password}`)) return false;
  const host = hostPort.replace(/[),.;]+$/, "").replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return LOCAL_HOSTS.has(host) || /^[a-z][a-z0-9_-]*$/.test(host);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_OR_HASH_KEY = /(?:id|hash|sha\d*)$/i;

export function isLikelyGenericSecret(value, nextChar, allowValues = new Set(), key = "") {
  if (nextChar === "(") return false; // function call: getSecret(...)
  if (value.length < GENERIC_MIN_LENGTH) return false;
  if (isPlaceholder(value, allowValues)) return false;
  if (hasPlaceholderWord(value)) return false;
  // Dotted references such as config.apiKey or settings.auth.token are code, not values.
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) return false;
  // Relative and absolute file paths ("./bin/scale-r-tokens.mjs",
  // "packages/tokens/dist/tokens.css", "/var/lib/app/tokens-v2/out") are references to files.
  if (isPathLike(value)) return false;
  // Scoped npm package names, optionally with a version ("@scalerai-aa/tokens", "@scope/pkg@1.2.3").
  if (/^@[a-z0-9][a-z0-9._~-]*\/[a-z0-9][a-z0-9._~-]*(?:@[\w.^~<>=*-]+)?$/.test(value)) return false;
  // Identifiers and header names (someLongIdentifierName, x-csrf-token-v2) are code or prose.
  if (isIdentifierLike(value)) return false;
  // A UUID or hex digest under a key ending in id, hash or sha* (token_id, secretHash,
  // api_key_sha256) is an identifier or fingerprint, not the secret itself.
  if (ID_OR_HASH_KEY.test(key) && (UUID.test(value) || /^[0-9a-f]+$/i.test(value))) return false;
  return shannonEntropy(value) >= GENERIC_MIN_ENTROPY;
}

/** Redacted preview of a finding; never contains the secret part of the match. */
export function redact(rule, match) {
  if (rule.preview) return rule.preview(match);
  return `${match[0].slice(0, rule.visible ?? 0)}****`;
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function locate(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: index - starts[lo] + 1, lineStart: starts[lo] };
}

/**
 * Scans text and returns findings: {file, line, column, rule, preview}.
 * `allowValues` is a Set of exact values that are never reported.
 */
export function scanText(text, { file = "<input>", allowValues = new Set(), rules = RULES } = {}) {
  const findings = [];
  const claimed = []; // [start, end] ranges matched by specific rules
  const starts = lineStarts(text);
  const ctx = { text, allowValues };
  // Specific rules run first so their matches are claimed before the broader rules look.
  const ordered = [...rules.filter((r) => SPECIFIC_RULE_IDS.has(r.id)), ...rules.filter((r) => !SPECIFIC_RULE_IDS.has(r.id))];
  for (const rule of ordered) {
    rule.regex.lastIndex = 0;
    let m;
    while ((m = rule.regex.exec(text))) {
      if (m[0].length === 0) {
        rule.regex.lastIndex++;
        continue;
      }
      const start = m.index;
      const end = m.index + m[0].length;
      if (rule.accept && !rule.accept(m, ctx)) continue;
      const secret = rule.secretGroup ? m[rule.secretGroup] : m[0];
      if (allowValues.has(secret)) continue;
      if (!SPECIFIC_RULE_IDS.has(rule.id) && claimed.some(([s, e]) => start < e && end > s)) continue;
      const pos = locate(starts, start);
      const lineEnd = text.indexOf("\n", pos.lineStart);
      const lineText = text.slice(pos.lineStart, lineEnd === -1 ? text.length : lineEnd);
      if (lineText.includes(ALLOW_MARKER)) continue;
      if (SPECIFIC_RULE_IDS.has(rule.id)) claimed.push([start, end]);
      findings.push({ file, line: pos.line, column: pos.column, rule: rule.id, preview: redact(rule, m) });
    }
  }
  findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return findings;
}

/** Converts a path glob (`*`, `**`, `?`) to a RegExp over forward-slash relative paths. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** A glob without a slash matches the file name at any depth, as in .gitignore. */
export function matchesGlob(path, glob) {
  const re = globToRegExp(glob.replace(/^\.\//, ""));
  if (re.test(path)) return true;
  if (!glob.includes("/")) return re.test(path.split("/").pop());
  return false;
}

const MATCH_EVERYTHING = new Set(["*", "**", "**/*", "**/**", "/**", "./**"]);

/** Loads and validates the allowlist. Throws on malformed content. */
export function loadAllowlist(file) {
  if (!file || !existsSync(file)) return { paths: [], values: new Set() };
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`allowlist ${file} is not valid JSON: ${err.message}`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(`allowlist ${file} must be a JSON object`);
  const known = new Set(["$comment", "paths", "values"]);
  for (const key of Object.keys(data)) if (!known.has(key)) throw new Error(`allowlist ${file}: unknown key "${key}" (allowed: paths, values, $comment)`);
  const paths = data.paths ?? [];
  const values = data.values ?? [];
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string" && p.length > 0)) throw new Error(`allowlist ${file}: "paths" must be an array of non-empty strings`);
  if (!Array.isArray(values) || !values.every((v) => typeof v === "string" && v.length > 0)) throw new Error(`allowlist ${file}: "values" must be an array of non-empty strings`);
  for (const p of paths) if (MATCH_EVERYTHING.has(p.trim())) throw new Error(`allowlist ${file}: path "${p}" would disable the scanner for every file`);
  return { paths, values: new Set(values) };
}

function toPosix(p) {
  return p.split(sep).join("/");
}

function walk(root, dir, out) {
  for (const name of readdirSync(dir)) {
    if (WALK_SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(root, full, out);
    else if (st.isFile()) out.push(toPosix(relative(root, full)));
  }
  return out;
}

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
}

function splitNul(buf) {
  return buf.toString("utf8").split("\0").filter(Boolean);
}

/** Lists files to scan, relative to root, and how they were found. */
export function listTargets(root, { paths = [], staged = false, untracked = true } = {}) {
  if (paths.length) {
    const out = [];
    for (const p of paths) {
      const abs = isAbsolute(p) ? p : resolve(root, p);
      if (!existsSync(abs)) throw new Error(`path not found: ${p}`);
      if (statSync(abs).isDirectory()) walk(root, abs, out);
      else out.push(toPosix(relative(root, abs)));
    }
    return { mode: "paths", files: [...new Set(out)] };
  }
  if (staged) {
    const files = splitNul(git(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]));
    return { mode: "staged", files };
  }
  try {
    const args = ["ls-files", "-z", "--cached"];
    if (untracked) args.push("--others", "--exclude-standard");
    return { mode: "git", files: [...new Set(splitNul(git(root, args)))] };
  } catch {
    return { mode: "walk", files: walk(root, root, []) };
  }
}

function readTarget(root, file, staged) {
  if (staged) return git(root, ["show", `:${file}`]);
  const abs = join(root, file);
  if (!existsSync(abs)) return null; // listed by git but deleted in the work tree
  const st = statSync(abs);
  if (!st.isFile()) return null; // nested repository or other non-file entry
  return { size: st.size, read: () => readFileSync(abs) };
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/** Scans a repository or path list. Returns {findings, summary}. */
export function scanRepository(root, options = {}) {
  const { paths = [], staged = false, untracked = true, exclude = [], allowFile, maxBytes = DEFAULT_MAX_BYTES } = options;
  const allow = loadAllowlist(allowFile ?? join(root, DEFAULT_ALLOW_FILE));
  const { mode, files } = listTargets(root, { paths, staged, untracked });
  const findings = [];
  const summary = { mode, files_listed: files.length, files_scanned: 0, skipped_allowlisted: 0, skipped_binary: 0, skipped_large: 0, findings: 0 };
  for (const file of files.sort()) {
    if (exclude.some((g) => matchesGlob(file, g))) continue;
    if (allow.paths.some((g) => matchesGlob(file, g))) {
      summary.skipped_allowlisted++;
      continue;
    }
    let buf;
    if (staged) buf = readTarget(root, file, true);
    else {
      const t = readTarget(root, file, false);
      if (!t) continue;
      if (t.size > maxBytes) {
        summary.skipped_large++;
        continue;
      }
      buf = t.read();
    }
    if (buf.length > maxBytes) {
      summary.skipped_large++;
      continue;
    }
    if (isBinary(buf)) {
      summary.skipped_binary++;
      continue;
    }
    summary.files_scanned++;
    findings.push(...scanText(buf.toString("utf8"), { file, allowValues: allow.values }));
  }
  summary.findings = findings.length;
  return { findings, summary };
}

const HELP = `Usage: node tools/secret-scan.mjs [options] [PATH...]

Options:
  --json               machine-readable output
  --staged             scan staged file contents (for a pre-commit hook)
  --root DIR           repository root (default: current directory)
  --allow-file FILE    allowlist (default: <root>/${DEFAULT_ALLOW_FILE})
  --exclude GLOB       skip matching paths (repeatable)
  --no-untracked       in a git repository, scan tracked files only
  --max-bytes N        skip files larger than N bytes (default ${DEFAULT_MAX_BYTES})
  --help               show this help

Exit codes: 0 no findings, 1 findings, 2 usage or configuration error.`;

export function parseArgs(argv) {
  const opts = { json: false, staged: false, root: undefined, allowFile: undefined, exclude: [], untracked: true, maxBytes: DEFAULT_MAX_BYTES, paths: [], help: false };
  const needValue = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      opts.paths.push(...argv.slice(i + 1));
      break;
    } else if (a === "--json") opts.json = true;
    else if (a === "--staged") opts.staged = true;
    else if (a === "--no-untracked") opts.untracked = false;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--root") opts.root = needValue(i++, a);
    else if (a === "--allow-file") opts.allowFile = needValue(i++, a);
    else if (a === "--exclude") opts.exclude.push(needValue(i++, a));
    else if (a === "--max-bytes") {
      const n = Number(needValue(i++, a));
      if (!Number.isInteger(n) || n <= 0) throw new Error("--max-bytes needs a positive integer");
      opts.maxBytes = n;
    } else if (a.startsWith("-")) throw new Error(`unknown option ${a}`);
    else opts.paths.push(a);
  }
  if (opts.staged && opts.paths.length) throw new Error("--staged cannot be combined with explicit paths");
  return opts;
}

/** Runs the CLI and returns the exit code. */
export function run(argv, { cwd = process.cwd(), stdout = (s) => process.stdout.write(s), stderr = (s) => process.stderr.write(s) } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr(`secret-scan: ${err.message}\n${HELP}\n`);
    return 2;
  }
  if (opts.help) {
    stdout(`${HELP}\n`);
    return 0;
  }
  const root = resolve(cwd, opts.root ?? ".");
  let result;
  try {
    result = scanRepository(root, {
      paths: opts.paths,
      staged: opts.staged,
      untracked: opts.untracked,
      exclude: opts.exclude,
      allowFile: opts.allowFile ? resolve(cwd, opts.allowFile) : undefined,
      maxBytes: opts.maxBytes,
    });
  } catch (err) {
    stderr(`secret-scan: ${err.message}\n`);
    return 2;
  }
  const { findings, summary } = result;
  if (opts.json) {
    stdout(`${JSON.stringify({ findings, summary }, null, 2)}\n`);
  } else if (findings.length) {
    stdout(`secret-scan: ${findings.length} finding(s) in ${summary.files_scanned} file(s) scanned (${summary.mode})\n`);
    for (const f of findings) stdout(`  ${f.file}:${f.line}:${f.column}  ${f.rule}  ${f.preview}\n`);
    stdout("Revoke and rotate any real credential first, then remove it (security: runbooks/secret-exposure.md).\n");
  } else {
    stdout(`secret-scan: ok (${summary.files_scanned} file(s) scanned, ${summary.mode}; skipped: ${summary.skipped_allowlisted} allowlisted, ${summary.skipped_binary} binary, ${summary.skipped_large} large)\n`);
  }
  return findings.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
