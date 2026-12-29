#!/usr/bin/env node
// Validates this repository's machine-read files. Standard library only (ADR-0005).
//   - every *.json file parses
//   - org/ configuration passes the shape checks in org/config.mjs
//   - issue forms and the issue template chooser have the required structure
//   - workflow templates each have a matching .properties.json with name and description
//   - workflows and dependabot.yml have their required top-level keys
//   - optional: --catalogue <path> compares org/ with engineering-handbook catalogue.json
// YAML is checked structurally by line parsing (top-level keys, body item types, ids); it is not
// a full YAML parser. Usage: node scripts/check-config.mjs [--catalogue <path>]   (exit 1 on problems)

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative, sep, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles } from "./check-docs.mjs";
import { loadConfig, validateConfig, compareWithCatalogue } from "../org/config.mjs";

export const ISSUE_FORM_KEYS = ["name", "description", "title", "labels", "assignees", "projects", "type", "body"];
export const ISSUE_FORM_REQUIRED = ["name", "description", "body"];
export const BODY_TYPES = ["markdown", "textarea", "input", "dropdown", "checkboxes"];

export function topLevelKeys(text) {
  const keys = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Za-z_][\w-]*):(\s|$)/);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function commonYamlProblems(text, file) {
  const problems = [];
  if (/\t/.test(text)) problems.push(`${file}: contains a tab character (YAML indentation must use spaces)`);
  const keys = topLevelKeys(text);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length) problems.push(`${file}: duplicate top-level key(s) ${[...new Set(dup)].join(", ")}`);
  return { problems, keys };
}

export function checkIssueForm(text, file) {
  const { problems, keys } = commonYamlProblems(text, file);
  for (const k of ISSUE_FORM_REQUIRED) if (!keys.includes(k)) problems.push(`${file}: missing top-level key ${k}`);
  for (const k of keys) if (!ISSUE_FORM_KEYS.includes(k)) problems.push(`${file}: unsupported top-level key ${k}`);
  const lines = text.split("\n");
  const bodyStart = lines.findIndex((l) => /^body:\s*$/.test(l));
  if (bodyStart === -1) return problems;
  const bodyLines = [];
  for (let i = bodyStart + 1; i < lines.length && !/^\S/.test(lines[i]); i++) bodyLines.push(lines[i]);
  const items = [];
  for (const line of bodyLines) {
    const m = line.match(/^\s+-\s+type:\s*(\S+)\s*$/);
    if (m) items.push({ type: m[1], lines: [] });
    else if (items.length) items.at(-1).lines.push(line);
  }
  if (items.length === 0) problems.push(`${file}: body has no items`);
  if (!items.some((i) => i.type !== "markdown")) problems.push(`${file}: body needs at least one non-markdown field`);
  const ids = new Set();
  items.forEach((item, n) => {
    const at = `${file}: body[${n}]`;
    if (!BODY_TYPES.includes(item.type)) problems.push(`${at}: type "${item.type}" is not one of ${BODY_TYPES.join(", ")}`);
    const block = item.lines.join("\n");
    if (!/^\s+attributes:\s*$/m.test(block)) problems.push(`${at}: missing attributes`);
    const id = block.match(/^\s+id:\s*(\S+)\s*$/m)?.[1];
    if (item.type !== "markdown") {
      if (!id) problems.push(`${at}: ${item.type} needs an id`);
      if (!/^\s+label:\s*\S/m.test(block)) problems.push(`${at}: ${item.type} needs attributes.label`);
    } else if (!/^\s+value:\s*\S/m.test(block)) problems.push(`${at}: markdown needs attributes.value`);
    if (id) {
      if (!/^[A-Za-z0-9_-]+$/.test(id)) problems.push(`${at}: id "${id}" may contain only letters, digits, - and _`);
      if (ids.has(id)) problems.push(`${at}: duplicate id ${id}`);
      ids.add(id);
    }
    if ((item.type === "dropdown" || item.type === "checkboxes") && !/^\s+options:\s*$/m.test(block)) problems.push(`${at}: ${item.type} needs options`);
  });
  return problems;
}

export function checkIssueConfig(text, file) {
  const { problems, keys } = commonYamlProblems(text, file);
  for (const k of keys) if (!["blank_issues_enabled", "contact_links"].includes(k)) problems.push(`${file}: unsupported top-level key ${k}`);
  const blank = text.match(/^blank_issues_enabled:\s*(\S+)\s*$/m)?.[1];
  if (!["true", "false"].includes(blank)) problems.push(`${file}: blank_issues_enabled must be true or false`);
  const links = text.split(/^\s+-\s+name:/m).slice(1);
  links.forEach((l, i) => {
    if (!/^\s+url:\s*https:\/\/\S+\s*$/m.test(l)) problems.push(`${file}: contact_links[${i}] needs an https url`);
    if (!/^\s+about:\s*\S/m.test(l)) problems.push(`${file}: contact_links[${i}] needs about`);
  });
  return problems;
}

export function checkWorkflow(text, file) {
  const { problems, keys } = commonYamlProblems(text, file);
  for (const k of ["name", "on", "permissions", "jobs"]) if (!keys.includes(k)) problems.push(`${file}: missing top-level key ${k}`);
  return problems;
}

export function checkDependabot(text, file) {
  const { problems, keys } = commonYamlProblems(text, file);
  if (!/^version:\s*2\s*$/m.test(text)) problems.push(`${file}: version must be 2`);
  if (!keys.includes("updates")) problems.push(`${file}: missing updates`);
  if (!/^\s+-\s+package-ecosystem:\s*\S/m.test(text)) problems.push(`${file}: updates need a package-ecosystem`);
  return problems;
}

export function checkWorkflowTemplates(dir) {
  const problems = [];
  if (!existsSync(dir)) return problems;
  const files = readdirSync(dir);
  for (const f of files.filter((f) => f.endsWith(".yml"))) {
    const at = `workflow-templates/${f}`;
    problems.push(...checkWorkflow(readFileSync(join(dir, f), "utf8"), at));
    const props = f.replace(/\.yml$/, ".properties.json");
    if (!files.includes(props)) {
      problems.push(`${at}: missing workflow-templates/${props}`);
      continue;
    }
    let meta;
    try {
      meta = JSON.parse(readFileSync(join(dir, props), "utf8"));
    } catch {
      continue; // reported by the JSON validity check
    }
    for (const k of ["name", "description"]) if (typeof meta[k] !== "string" || !meta[k]) problems.push(`workflow-templates/${props}: ${k} is required`);
    if ("iconName" in meta && !/^(octicon [a-z0-9-]+|[a-z0-9-]+)$/.test(meta.iconName)) problems.push(`workflow-templates/${props}: iconName must be "octicon <name>" or an SVG file name without extension`);
    if ("iconName" in meta && !meta.iconName.startsWith("octicon ") && !files.includes(`${meta.iconName}.svg`)) problems.push(`workflow-templates/${props}: icon ${meta.iconName}.svg does not exist`);
    for (const k of ["categories", "filePatterns"]) {
      if (k in meta && (!Array.isArray(meta[k]) || meta[k].some((v) => typeof v !== "string"))) problems.push(`workflow-templates/${props}: ${k} must be an array of strings`);
    }
    for (const p of meta.filePatterns ?? []) {
      try {
        new RegExp(p);
      } catch {
        problems.push(`workflow-templates/${props}: filePattern ${p} is not a valid regular expression`);
      }
    }
  }
  for (const f of files.filter((f) => f.endsWith(".properties.json"))) {
    if (!files.includes(f.replace(/\.properties\.json$/, ".yml"))) problems.push(`workflow-templates/${f}: has no matching workflow file`);
  }
  return problems;
}

export function checkJsonFiles(root) {
  const problems = [];
  for (const file of listFiles(root)) {
    if (!file.endsWith(".json")) continue;
    try {
      JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      problems.push(`${relative(root, file).split(sep).join("/")}: invalid JSON (${err.message})`);
    }
  }
  return problems;
}

export function checkRepository(root, { catalogue } = {}) {
  const problems = checkJsonFiles(root);
  if (problems.length) return problems;
  const config = loadConfig(join(root, "org"));
  problems.push(...validateConfig(config).map((p) => `org/${p}`));
  const templates = join(root, ".github", "ISSUE_TEMPLATE");
  if (!existsSync(templates)) problems.push(".github/ISSUE_TEMPLATE is missing");
  else for (const f of readdirSync(templates)) {
    const text = readFileSync(join(templates, f), "utf8");
    const at = `.github/ISSUE_TEMPLATE/${f}`;
    if (f === "config.yml") problems.push(...checkIssueConfig(text, at));
    else if (f.endsWith(".yml") || f.endsWith(".yaml")) problems.push(...checkIssueForm(text, at));
  }
  if (!existsSync(join(root, ".github", "PULL_REQUEST_TEMPLATE.md"))) problems.push(".github/PULL_REQUEST_TEMPLATE.md is missing");
  const workflows = join(root, ".github", "workflows");
  if (existsSync(workflows)) for (const f of readdirSync(workflows).filter((f) => /\.ya?ml$/.test(f))) {
    problems.push(...checkWorkflow(readFileSync(join(workflows, f), "utf8"), `.github/workflows/${f}`));
  }
  const dependabot = join(root, ".github", "dependabot.yml");
  if (existsSync(dependabot)) problems.push(...checkDependabot(readFileSync(dependabot, "utf8"), ".github/dependabot.yml"));
  problems.push(...checkWorkflowTemplates(join(root, "workflow-templates")));
  for (const f of ["CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "SECURITY.md", "SUPPORT.md", "profile/README.md"]) {
    if (!existsSync(join(root, f))) problems.push(`missing community file ${f}`);
  }
  if (catalogue) {
    const cat = JSON.parse(readFileSync(catalogue, "utf8"));
    problems.push(...compareWithCatalogue(cat, config).map((p) => `catalogue: ${p}`));
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--catalogue");
  const catalogue = i === -1 ? undefined : resolve(args[i + 1] ?? "");
  if (catalogue && !existsSync(catalogue)) {
    console.error(`check-config: catalogue not found at ${catalogue}`);
    process.exit(1);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const problems = checkRepository(root, { catalogue });
  if (problems.length) {
    console.error(`check-config: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`check-config: ok${catalogue ? ` (compared with ${basename(catalogue)})` : ""}`);
}
