// Loads and validates the declarative organisation configuration in org/.
// Standard library only (ADR-0005). Used by org/apply.mjs and scripts/check-config.mjs.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const CONFIG_DIR = dirname(fileURLToPath(import.meta.url));
export const PILLAR_IDS = ["P01", "P02", "P03", "P04", "P05", "P06", "P07", "P08"];
export const DEFAULT_REPOSITORY_PERMISSIONS = ["none", "read", "write", "admin"];
export const TEAM_REPOSITORY_PERMISSIONS = ["pull", "triage", "push", "maintain", "admin"];
export const TEAM_PRIVACY = ["secret", "closed"];
export const RULESET_TARGETS = ["branch", "tag", "push"];
export const RULESET_ENFORCEMENT = ["disabled", "active", "evaluate"];
export const BYPASS_MODES = ["always", "pull_request"];
// Rule types this configuration may use. Extend the list deliberately when a new rule is adopted.
export const RULE_TYPES = [
  "creation",
  "update",
  "deletion",
  "non_fast_forward",
  "required_linear_history",
  "required_signatures",
  "pull_request",
  "required_status_checks",
];
export const MEMBER_PRIVILEGE_KEYS = [
  "default_repository_permission",
  "members_can_create_repositories",
  "members_can_create_public_repositories",
  "members_can_create_private_repositories",
];
export const PROFILE_KEYS = ["name", "description", "blog", "email", "location"];
export const REPOSITORY_SETTING_KEYS = [
  "has_issues",
  "has_projects",
  "has_wiki",
  "allow_squash_merge",
  "allow_merge_commit",
  "allow_rebase_merge",
  "delete_branch_on_merge",
  "squash_merge_commit_title",
  "squash_merge_commit_message",
];
const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const REPO_NAME = /^[A-Za-z0-9._-]+$/;
// GitHub topic format: lowercase letters, digits and hyphens, starting with a letter or digit, at most 50 characters.
const TOPIC = /^[a-z0-9][a-z0-9-]{0,49}$/;
const PERMISSION_RANK = { pull: 1, triage: 2, push: 3, maintain: 4, admin: 5 };

export function permissionRank(permission) {
  return PERMISSION_RANK[permission] ?? 0;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`${file}: invalid JSON (${err.message})`);
  }
}

export function loadConfig(dir = CONFIG_DIR) {
  const rulesetDir = join(dir, "rulesets");
  const rulesets = existsSync(rulesetDir)
    ? readdirSync(rulesetDir)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((file) => ({ file: `rulesets/${file}`, body: readJson(join(rulesetDir, file)) }))
    : [];
  return {
    organisation: readJson(join(dir, "organisation.json")),
    teams: readJson(join(dir, "teams.json")),
    repositories: readJson(join(dir, "repositories.json")),
    rulesets,
  };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isString = (v) => typeof v === "string" && v.length > 0;

// This repository is public: any email address in configuration must use a reserved example domain.
function findEmails(value, path, problems) {
  if (typeof value === "string") {
    for (const m of value.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]+)/g)) {
      const domain = m[1].toLowerCase();
      if (!/(^|\.)example(\.(com|org|net))?$/.test(domain)) problems.push(`${path}: email address "${m[0]}" must use an example domain in a public repository`);
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => findEmails(v, `${path}[${i}]`, problems));
  } else if (isObject(value)) {
    for (const [k, v] of Object.entries(value)) findEmails(v, `${path}.${k}`, problems);
  }
}

function checkOrganisation(org, problems) {
  const p = "organisation.json";
  if (!isObject(org)) return problems.push(`${p}: must be an object`);
  if (!isString(org.login) || !SLUG.test(org.login)) problems.push(`${p}: login must be a lowercase organisation name`);
  if (!isObject(org.profile)) problems.push(`${p}: profile must be an object`);
  else {
    for (const k of Object.keys(org.profile)) if (!PROFILE_KEYS.includes(k)) problems.push(`${p}: profile.${k} is not a supported profile field`);
    if (typeof org.profile.description === "string" && org.profile.description.length > 160) problems.push(`${p}: profile.description exceeds 160 characters`);
  }
  const mp = org.member_privileges;
  if (!isObject(mp)) problems.push(`${p}: member_privileges must be an object`);
  else {
    for (const k of Object.keys(mp)) if (!MEMBER_PRIVILEGE_KEYS.includes(k)) problems.push(`${p}: member_privileges.${k} is not supported`);
    if (!DEFAULT_REPOSITORY_PERMISSIONS.includes(mp.default_repository_permission)) problems.push(`${p}: member_privileges.default_repository_permission must be one of ${DEFAULT_REPOSITORY_PERMISSIONS.join(", ")}`);
    for (const k of MEMBER_PRIVILEGE_KEYS.slice(1)) if (k in mp && typeof mp[k] !== "boolean") problems.push(`${p}: member_privileges.${k} must be a boolean`);
  }
  if ("web_ui_settings" in org) {
    if (!Array.isArray(org.web_ui_settings)) problems.push(`${p}: web_ui_settings must be an array`);
    else org.web_ui_settings.forEach((s, i) => {
      for (const k of ["setting", "value", "reason", "where"]) if (!isString(s?.[k])) problems.push(`${p}: web_ui_settings[${i}].${k} is required`);
    });
  }
}

function checkRepositories(repos, problems) {
  const p = "repositories.json";
  if (!Array.isArray(repos) || repos.length === 0) return problems.push(`${p}: must be a non-empty array`);
  const seen = new Set();
  repos.forEach((r, i) => {
    const at = `${p}[${i}]`;
    if (!isObject(r)) return problems.push(`${at}: must be an object`);
    if (!isString(r.name) || !REPO_NAME.test(r.name)) problems.push(`${at}: name is invalid`);
    if (seen.has(r.name)) problems.push(`${at}: duplicate repository ${r.name}`);
    seen.add(r.name);
    if (!PILLAR_IDS.includes(r.pillar)) problems.push(`${at}: pillar must be one of P01-P08`);
    if (!isString(r.description)) problems.push(`${at}: description is required`);
    else if (r.description.length > 200) problems.push(`${at}: description exceeds the Scale-R limit of 200 characters`);
    if (!["public", "private"].includes(r.visibility)) problems.push(`${at}: visibility must be public or private`);
    if (!Array.isArray(r.topics) || r.topics.length === 0 || r.topics.length > 20) problems.push(`${at}: topics must be an array of 1 to 20 topics`);
    else {
      for (const t of r.topics) if (typeof t !== "string" || !TOPIC.test(t)) problems.push(`${at}: topic "${t}" is not a valid GitHub topic`);
      if (PILLAR_IDS.includes(r.pillar) && !r.topics.includes(r.pillar.toLowerCase())) problems.push(`${at}: topics must include its pillar id ${r.pillar.toLowerCase()}`);
      if (!r.topics.includes("scale-r")) problems.push(`${at}: topics must include scale-r`);
    }
    if (!isObject(r.settings)) problems.push(`${at}: settings must be an object`);
    else {
      for (const [k, v] of Object.entries(r.settings)) {
        if (!REPOSITORY_SETTING_KEYS.includes(k)) problems.push(`${at}: settings.${k} is not supported`);
        else if (!k.startsWith("squash_merge_commit") && typeof v !== "boolean") problems.push(`${at}: settings.${k} must be a boolean`);
      }
      if (r.settings.allow_squash_merge !== true || r.settings.allow_merge_commit !== false || r.settings.allow_rebase_merge !== false) problems.push(`${at}: Scale-R allows squash merging only`);
      if (r.settings.has_wiki !== false) problems.push(`${at}: has_wiki must be false (documentation lives in the repository)`);
      if (r.settings.delete_branch_on_merge !== true) problems.push(`${at}: delete_branch_on_merge must be true`);
    }
  });
}

function checkTeams(teams, repoNames, problems) {
  const p = "teams.json";
  if (!Array.isArray(teams) || teams.length === 0) return problems.push(`${p}: must be a non-empty array`);
  const seen = new Set();
  teams.forEach((t, i) => {
    const at = `${p}[${i}]`;
    if (!isObject(t)) return problems.push(`${at}: must be an object`);
    if (!isString(t.slug) || !SLUG.test(t.slug)) problems.push(`${at}: slug must be lowercase kebab-case`);
    if (seen.has(t.slug)) problems.push(`${at}: duplicate team ${t.slug}`);
    seen.add(t.slug);
    if (!isString(t.name)) problems.push(`${at}: name is required`);
    else if (t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") !== t.slug) problems.push(`${at}: name "${t.name}" does not produce slug "${t.slug}"`);
    if (!isString(t.description)) problems.push(`${at}: description is required`);
    if (!TEAM_PRIVACY.includes(t.privacy)) problems.push(`${at}: privacy must be secret or closed`);
    if (!isObject(t.repositories)) problems.push(`${at}: repositories must be an object of repository name to permission`);
    else for (const [repo, perm] of Object.entries(t.repositories)) {
      if (!repoNames.has(repo)) problems.push(`${at}: repository ${repo} is not in repositories.json`);
      if (!TEAM_REPOSITORY_PERMISSIONS.includes(perm)) problems.push(`${at}: permission "${perm}" for ${repo} must be one of ${TEAM_REPOSITORY_PERMISSIONS.join(", ")}`);
    }
  });
  for (const repo of repoNames) {
    const owners = teams.filter((t) => isObject(t?.repositories) && t.repositories[repo] === "maintain");
    if (owners.length === 0) problems.push(`${p}: repository ${repo} has no owning team with maintain permission`);
  }
}

function checkRefCondition(cond, at, problems) {
  if (!isObject(cond)) return problems.push(`${at}: must be an object with include and exclude arrays`);
  for (const k of ["include", "exclude"]) {
    if (!Array.isArray(cond[k]) || cond[k].some((v) => !isString(v))) problems.push(`${at}.${k} must be an array of strings`);
  }
  if (Array.isArray(cond.include) && cond.include.length === 0) problems.push(`${at}.include must not be empty`);
}

export function checkRuleset(body, file, problems) {
  const at = file;
  if (!isObject(body)) return problems.push(`${at}: must be an object`);
  const allowed = ["name", "target", "enforcement", "bypass_actors", "conditions", "rules"];
  for (const k of Object.keys(body)) if (!allowed.includes(k)) problems.push(`${at}: unexpected top-level key ${k}`);
  if (!isString(body.name)) problems.push(`${at}: name is required`);
  if (!RULESET_TARGETS.includes(body.target)) problems.push(`${at}: target must be one of ${RULESET_TARGETS.join(", ")}`);
  if (!RULESET_ENFORCEMENT.includes(body.enforcement)) problems.push(`${at}: enforcement must be one of ${RULESET_ENFORCEMENT.join(", ")}`);
  if (!Array.isArray(body.bypass_actors)) problems.push(`${at}: bypass_actors must be an array`);
  else body.bypass_actors.forEach((a, i) => {
    if (!isString(a?.actor_type)) problems.push(`${at}: bypass_actors[${i}].actor_type is required`);
    if (!BYPASS_MODES.includes(a?.bypass_mode)) problems.push(`${at}: bypass_actors[${i}].bypass_mode must be always or pull_request`);
  });
  if (!isObject(body.conditions)) problems.push(`${at}: conditions must be an object`);
  else {
    checkRefCondition(body.conditions.ref_name, `${at}: conditions.ref_name`, problems);
    if ("repository_name" in body.conditions) checkRefCondition(body.conditions.repository_name, `${at}: conditions.repository_name`, problems);
  }
  if (!Array.isArray(body.rules) || body.rules.length === 0) return problems.push(`${at}: rules must be a non-empty array`);
  body.rules.forEach((r, i) => {
    const rat = `${at}: rules[${i}]`;
    if (!RULE_TYPES.includes(r?.type)) return problems.push(`${rat}.type "${r?.type}" is not one of ${RULE_TYPES.join(", ")}`);
    if (r.type === "pull_request") {
      const pr = r.parameters;
      if (!isObject(pr)) return problems.push(`${rat}: pull_request needs parameters`);
      if (!Number.isInteger(pr.required_approving_review_count) || pr.required_approving_review_count < 0 || pr.required_approving_review_count > 10) problems.push(`${rat}: required_approving_review_count must be an integer from 0 to 10`);
      for (const k of ["dismiss_stale_reviews_on_push", "require_code_owner_review", "require_last_push_approval", "required_review_thread_resolution"]) {
        if (typeof pr[k] !== "boolean") problems.push(`${rat}: ${k} must be a boolean`);
      }
    }
    if (r.type === "required_status_checks") {
      const sc = r.parameters;
      if (!isObject(sc)) return problems.push(`${rat}: required_status_checks needs parameters`);
      if (typeof sc.strict_required_status_checks_policy !== "boolean") problems.push(`${rat}: strict_required_status_checks_policy must be a boolean`);
      if (!Array.isArray(sc.required_status_checks) || sc.required_status_checks.length === 0 || sc.required_status_checks.some((c) => !isString(c?.context))) problems.push(`${rat}: required_status_checks must be a non-empty array of { context }`);
    }
  });
}

export function validateConfig(config) {
  const problems = [];
  checkOrganisation(config.organisation, problems);
  checkRepositories(config.repositories, problems);
  const repoNames = new Set(Array.isArray(config.repositories) ? config.repositories.map((r) => r?.name) : []);
  checkTeams(config.teams, repoNames, problems);
  const names = new Set();
  for (const { file, body } of config.rulesets) {
    checkRuleset(body, file, problems);
    if (names.has(body?.name)) problems.push(`${file}: duplicate ruleset name ${body.name}`);
    names.add(body?.name);
  }
  findEmails(config, "config", problems);
  return problems;
}

// Compares the configuration with engineering-handbook: catalogue.json (the source of truth for
// repositories, owners and teams). Returns a list of differences.
export function compareWithCatalogue(catalogue, config) {
  const problems = [];
  const repos = new Map(config.repositories.map((r) => [r.name, r]));
  const teams = new Map(config.teams.map((t) => [t.slug, t]));
  for (const t of catalogue.teams ?? []) if (!teams.has(t.slug)) problems.push(`team ${t.slug} is in the catalogue but not in teams.json`);
  for (const slug of teams.keys()) if (!(catalogue.teams ?? []).some((t) => t.slug === slug)) problems.push(`team ${slug} is in teams.json but not in the catalogue`);
  for (const c of catalogue.repositories ?? []) {
    const r = repos.get(c.name);
    if (!r) {
      problems.push(`repository ${c.name} is in the catalogue but not in repositories.json`);
      continue;
    }
    if (r.pillar !== c.pillar) problems.push(`repository ${c.name}: pillar ${r.pillar} differs from catalogue ${c.pillar}`);
    const expectedVisibility = String(c.visibility).startsWith("public") ? "public" : "private";
    if (r.visibility !== expectedVisibility) problems.push(`repository ${c.name}: visibility ${r.visibility} differs from catalogue ${expectedVisibility}`);
    const owner = teams.get(c.owner_team);
    if (!owner || permissionRank(owner.repositories?.[c.name]) < permissionRank("maintain")) problems.push(`repository ${c.name}: owning team ${c.owner_team} needs at least maintain`);
    const security = teams.get("security");
    if (!security || permissionRank(security.repositories?.[c.name]) < permissionRank("push")) problems.push(`repository ${c.name}: security team needs at least push`);
    const maintainers = teams.get("maintainers");
    if (!maintainers || maintainers.repositories?.[c.name] !== "admin") problems.push(`repository ${c.name}: maintainers team needs admin`);
  }
  for (const name of repos.keys()) if (!(catalogue.repositories ?? []).some((c) => c.name === name)) problems.push(`repository ${name} is in repositories.json but not in the catalogue`);
  return problems;
}
