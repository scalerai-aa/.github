#!/usr/bin/env node
// Applies the declarative organisation configuration in org/ through the GitHub REST API.
//
//   node org/apply.mjs                                   dry run: prints the plan, makes no network calls
//   node org/apply.mjs --apply --org scalerai-aa          applies (needs GITHUB_TOKEN with admin:org)
//   options: --rulesets repo|org|none (default repo), --config <dir>
//
// Rules: dry run by default; reads current state before every write (idempotent); creates or
// updates, never deletes (differences are reported as drift); never changes repository
// visibility; stops on the first error; never prints the token. Standard library only (ADR-0005).

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, validateConfig, CONFIG_DIR } from "./config.mjs";

export const API_BASE = "https://api.github.com";
export const API_VERSION = "2022-11-28";
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

export class UsageError extends Error {}

export class ApiError extends Error {
  constructor(method, path, status, message) {
    super(`${method} ${path} failed: HTTP ${status}${message ? `: ${message}` : ""}`);
    this.status = status;
  }
}

export function parseArgs(argv) {
  const opts = { apply: false, org: null, rulesets: "repo", config: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") opts.apply = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--org" || a === "--rulesets" || a === "--config") {
      const v = argv[++i];
      if (!v || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
      opts[a.slice(2)] = v;
    } else throw new UsageError(`unknown argument: ${a}`);
  }
  if (!["repo", "org", "none"].includes(opts.rulesets)) throw new UsageError("--rulesets must be repo, org or none");
  return opts;
}

export function redact(text, token) {
  const s = String(text);
  return token ? s.split(token).join("[redacted]") : s;
}

function globToRegExp(pattern) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
}

export function matchesRepository(name, condition) {
  if (!condition) return true;
  const hit = (p) => p === "~ALL" || globToRegExp(p).test(name);
  return condition.include.some(hit) && !condition.exclude.some(hit);
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

// The plan: an ordered list of steps. Repositories come before teams so that team permissions
// refer to repositories that are known to exist; rulesets come after access is in place.
export function planSteps(config, { org, rulesets = "repo" }) {
  const steps = [];
  const o = config.organisation;
  const orgBody = { ...o.profile, ...o.member_privileges };
  steps.push({ kind: "organisation", method: "PATCH", path: `/orgs/${org}`, body: orgBody, summary: `profile and member privileges (${Object.keys(orgBody).join(", ")})` });
  for (const r of config.repositories) {
    const body = { description: r.description, ...r.settings };
    steps.push({ kind: "repository", method: "PATCH", path: `/repos/${org}/${r.name}`, body, repo: r.name, visibility: r.visibility, summary: `settings (${Object.keys(body).join(", ")}); expects visibility ${r.visibility}` });
    steps.push({ kind: "topics", method: "PUT", path: `/repos/${org}/${r.name}/topics`, body: { names: [...r.topics] }, repo: r.name, summary: `topics ${r.topics.join(", ")}` });
  }
  for (const t of config.teams) {
    steps.push({ kind: "team", method: "POST|PATCH", path: `/orgs/${org}/teams`, slug: t.slug, body: { name: t.name, description: t.description, privacy: t.privacy }, summary: `team ${t.slug} (${t.privacy})` });
  }
  for (const t of config.teams) {
    for (const [repo, permission] of Object.entries(t.repositories)) {
      steps.push({ kind: "team-repository", method: "PUT", path: `/orgs/${org}/teams/${t.slug}/repos/${org}/${repo}`, body: { permission }, summary: `team ${t.slug} gets ${permission} on ${repo}` });
    }
  }
  for (const { body } of rulesets === "none" ? [] : config.rulesets) {
    if (rulesets === "org") {
      steps.push({ kind: "ruleset", method: "POST|PUT", path: `/orgs/${org}/rulesets`, body, name: body.name, summary: `organisation ruleset ${body.name}` });
    } else {
      const { repository_name: repoCondition, ...conditions } = body.conditions;
      const repoBody = { ...body, conditions };
      for (const r of config.repositories) {
        if (!matchesRepository(r.name, repoCondition)) continue;
        steps.push({ kind: "ruleset", method: "POST|PUT", path: `/repos/${org}/${r.name}/rulesets`, body: repoBody, name: body.name, repo: r.name, summary: `repository ruleset ${body.name} on ${r.name}` });
      }
    }
  }
  steps.push({ kind: "drift", method: "GET", path: `/orgs/${org}/teams, /orgs/${org}/repos${rulesets === "org" ? `, /orgs/${org}/rulesets` : ""}`, summary: "list teams, repositories and rulesets not in this configuration (never deleted)" });
  return steps;
}

export function describeStep(step) {
  switch (step.kind) {
    case "team":
      return `GET ${step.path}/${step.slug}, then POST ${step.path} (create) or PATCH ${step.path}/${step.slug} (update): ${step.summary}`;
    case "ruleset":
      return `GET ${step.path}, then POST ${step.path} (create) or PUT ${step.path}/{id} (update, matched by name): ${step.summary}`;
    case "drift":
      return `GET ${step.path}: ${step.summary}`;
    case "team-repository":
      return `PUT ${step.path}: ${step.summary}`;
    default:
      return `GET ${step.path}, then ${step.method} ${step.path} if different: ${step.summary}`;
  }
}

export function createClient({ fetchImpl, token, baseUrl = API_BASE }) {
  async function request(method, path, body, { allow404 = false } = {}) {
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "scale-r-org-apply",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (err) {
      throw new ApiError(method, path, "network error", redact(err.message, token));
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (res.status === 404 && allow404) return { status: 404, data, headers: res.headers };
    if (res.status < 200 || res.status >= 300) {
      const message = data && typeof data.message === "string" ? data.message.slice(0, 300) : "";
      throw new ApiError(method, path, res.status, redact(message, token));
    }
    return { status: res.status, data, headers: res.headers };
  }
  async function getAll(path) {
    const items = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data } = await request("GET", `${path}${sep}per_page=${PAGE_SIZE}&page=${page}`);
      const list = Array.isArray(data) ? data : [];
      items.push(...list);
      if (list.length < PAGE_SIZE) break;
    }
    return items;
  }
  return { request, getAll };
}

function changedFields(current, desired) {
  return Object.keys(desired).filter((k) => JSON.stringify(current?.[k] ?? null) !== JSON.stringify(desired[k]));
}

async function executeStep(step, client, ctx) {
  const { request, getAll } = client;
  switch (step.kind) {
    case "organisation": {
      const { data, headers } = await request("GET", step.path);
      const scopes = headers?.get?.("x-oauth-scopes");
      if (scopes != null && !scopes.split(",").map((s) => s.trim()).includes("admin:org")) {
        throw new UsageError("the token does not have the admin:org scope; create a token with admin:org and try again");
      }
      if (data && data.two_factor_requirement_enabled === false) ctx.notes.push("two-factor authentication is not required yet: enable it in the web interface (org/README.md)");
      const changed = changedFields(data, step.body);
      if (changed.length === 0) return "unchanged";
      await request("PATCH", step.path, pick(step.body, changed));
      return `updated ${changed.join(", ")}`;
    }
    case "repository": {
      const { status, data } = await request("GET", step.path, undefined, { allow404: true });
      if (status === 404) throw new UsageError(`repository ${step.repo} does not exist or the token cannot see it; create it in the web interface first (org/README.md, step 2)`);
      if (data.visibility && data.visibility !== step.visibility) ctx.drift.push(`repository ${step.repo} is ${data.visibility} but the configuration expects ${step.visibility}; change it in the web interface if the owner approves (apply.mjs never changes visibility)`);
      const changed = changedFields(data, step.body);
      if (changed.length === 0) return "unchanged";
      await request("PATCH", step.path, pick(step.body, changed));
      return `updated ${changed.join(", ")}`;
    }
    case "topics": {
      const { data } = await request("GET", step.path);
      const current = [...(data?.names ?? [])].sort();
      const desired = [...step.body.names].sort();
      if (JSON.stringify(current) === JSON.stringify(desired)) return "unchanged";
      await request("PUT", step.path, step.body);
      return "updated";
    }
    case "team": {
      const teamPath = `${step.path}/${step.slug}`;
      const { status, data } = await request("GET", teamPath, undefined, { allow404: true });
      if (status === 404) {
        await request("POST", step.path, step.body);
        return "created";
      }
      const changed = changedFields(data, step.body);
      if (changed.length === 0) return "unchanged";
      await request("PATCH", teamPath, pick(step.body, changed));
      return `updated ${changed.join(", ")}`;
    }
    case "team-repository": {
      await request("PUT", step.path, step.body);
      return "set";
    }
    case "ruleset": {
      const listPath = step.repo ? `${step.path}?includes_parents=false` : step.path;
      const existing = await getAll(listPath);
      const scope = step.repo ?? "organisation";
      ctx.rulesetsSeen.set(scope, existing.map((r) => r.name));
      const match = existing.find((r) => r.name === step.name);
      if (match) {
        await request("PUT", `${step.path}/${match.id}`, step.body);
        return `updated (id ${match.id})`;
      }
      await request("POST", step.path, step.body);
      return "created";
    }
    case "drift": {
      const teams = await getAll(`/orgs/${ctx.org}/teams`);
      for (const t of teams) if (!ctx.config.teams.some((c) => c.slug === t.slug)) ctx.drift.push(`team ${t.slug} exists but is not in teams.json`);
      const repos = await getAll(`/orgs/${ctx.org}/repos?type=all`);
      for (const r of repos) if (!ctx.config.repositories.some((c) => c.name === r.name)) ctx.drift.push(`repository ${r.name} exists but is not in repositories.json`);
      const configured = new Set(ctx.config.rulesets.map((r) => r.body.name));
      for (const [scope, names] of ctx.rulesetsSeen) {
        for (const n of names) if (!configured.has(n)) ctx.drift.push(`ruleset ${n} on ${scope} is not in rulesets/`);
      }
      return `${ctx.drift.length} drift item(s)`;
    }
    default:
      throw new Error(`unknown step kind ${step.kind}`);
  }
}

export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  fetchImpl = globalThis.fetch,
  log = console.log,
  error = console.error,
  configDir = CONFIG_DIR,
} = {}) {
  const token = env.GITHUB_TOKEN || "";
  const out = (line) => log(redact(line, token));
  const err = (line) => error(redact(line, token));
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`apply: ${e.message}`);
    return 2;
  }
  if (opts.help) {
    out("usage: node org/apply.mjs [--apply --org <login>] [--rulesets repo|org|none] [--config <dir>]");
    return 0;
  }
  let config;
  try {
    config = loadConfig(opts.config ? resolve(opts.config) : configDir);
  } catch (e) {
    err(`apply: ${e.message}`);
    return 2;
  }
  const problems = validateConfig(config);
  if (problems.length) {
    err(`apply: configuration has ${problems.length} problem(s):`);
    for (const p of problems) err(`  - ${p}`);
    return 2;
  }
  const login = config.organisation.login;
  if (opts.apply) {
    if (!opts.org) {
      err(`apply: --apply requires --org ${login} so the target organisation is stated explicitly`);
      return 2;
    }
    if (opts.org !== login) {
      err(`apply: --org ${opts.org} does not match organisation.json login ${login}`);
      return 2;
    }
    if (!token) {
      err("apply: --apply requires the GITHUB_TOKEN environment variable (a token with the admin:org scope); nothing was changed");
      return 2;
    }
    if (typeof fetchImpl !== "function") {
      err("apply: global fetch is not available; use Node.js 22 or newer");
      return 2;
    }
  }
  const org = opts.org ?? login;
  const steps = planSteps(config, { org, rulesets: opts.rulesets });

  if (!opts.apply) {
    out(`DRY RUN for organisation ${org} (rulesets at ${opts.rulesets} level). No network calls are made.`);
    steps.forEach((s, i) => out(`${String(i + 1).padStart(3)}. ${describeStep(s)}`));
    out("Settings that must be set in the web interface:");
    for (const s of config.organisation.web_ui_settings ?? []) out(`  - ${s.setting}: ${s.value} (${s.where})`);
    out(`To apply: GITHUB_TOKEN=<token with admin:org> node org/apply.mjs --apply --org ${org}${opts.rulesets === "repo" ? "" : ` --rulesets ${opts.rulesets}`}`);
    return 0;
  }

  const client = createClient({ fetchImpl, token });
  const ctx = { org, config, drift: [], notes: [], rulesetsSeen: new Map() };
  out(`APPLY to organisation ${org} (rulesets at ${opts.rulesets} level).`);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    try {
      const result = await executeStep(step, client, ctx);
      out(`${String(i + 1).padStart(3)}. ${step.summary}: ${result}`);
    } catch (e) {
      err(`apply: stopped at step ${i + 1} (${step.summary}): ${e.message}`);
      err("apply: later steps were not run. Fix the cause and run again; completed steps are safe to repeat.");
      return 1;
    }
  }
  if (ctx.drift.length) {
    out("Drift (reported only; nothing is deleted):");
    for (const d of ctx.drift) out(`  - ${d}`);
  }
  for (const n of ctx.notes) out(`Note: ${n}`);
  out("apply: done");
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}
