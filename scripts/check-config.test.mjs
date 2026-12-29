import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRepository, checkIssueForm, checkIssueConfig, checkWorkflow, checkDependabot, topLevelKeys } from "./check-config.mjs";
import { loadConfig, validateConfig, compareWithCatalogue, checkRuleset } from "../org/config.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const clone = (v) => JSON.parse(JSON.stringify(v));

test("this repository passes its own configuration check", () => {
  assert.deepEqual(checkRepository(root), []);
});

test("topLevelKeys reads unindented keys only", () => {
  assert.deepEqual(topLevelKeys("name: x\nbody:\n  - type: input\n    id: a\non:\n"), ["name", "body", "on"]);
});

test("issue form: missing required keys, unknown types, duplicate ids and missing labels are reported", () => {
  const bad = [
    "name: X",
    "colour: red",
    "body:",
    "  - type: input",
    "    id: a",
    "    attributes:",
    "      label: A",
    "  - type: slider",
    "    id: a",
    "    attributes:",
    "      label: B",
    "  - type: dropdown",
    "    id: c",
    "    attributes:",
    "      description: no label and no options",
    "",
  ].join("\n");
  const problems = checkIssueForm(bad, "bad.yml").join("\n");
  assert.match(problems, /missing top-level key description/);
  assert.match(problems, /unsupported top-level key colour/);
  assert.match(problems, /type "slider"/);
  assert.match(problems, /duplicate id a/);
  assert.match(problems, /dropdown needs attributes.label/);
  assert.match(problems, /dropdown needs options/);
});

test("issue form: the shipped bug form is valid", () => {
  const text = readFileSync(join(root, ".github", "ISSUE_TEMPLATE", "bug.yml"), "utf8");
  assert.deepEqual(checkIssueForm(text, "bug.yml"), []);
});

test("issue chooser config needs a boolean and https contact links", () => {
  assert.deepEqual(checkIssueConfig("blank_issues_enabled: false\n", "c.yml"), []);
  const p = checkIssueConfig("blank_issues_enabled: maybe\ncontact_links:\n  - name: A\n    url: mailto:someone@example.com\n", "c.yml").join("\n");
  assert.match(p, /must be true or false/);
  assert.match(p, /needs an https url/);
  assert.match(p, /needs about/);
});

test("workflow and dependabot structure", () => {
  assert.match(checkWorkflow("name: CI\non:\n  push:\njobs:\n", "w.yml").join(), /missing top-level key permissions/);
  assert.match(checkWorkflow("name: CI\n\ton: push\n", "w.yml").join(), /tab character/);
  assert.match(checkDependabot("version: 1\nupdates:\n", "d.yml").join(), /version must be 2/);
});

test("organisation config: invalid values are reported", () => {
  const config = loadConfig(join(root, "org"));
  const c = clone(config);
  c.organisation.member_privileges.default_repository_permission = "owner";
  c.teams[0].repositories["engineering-handbook"] = "superuser";
  c.teams[1].repositories["not-a-repo"] = "push";
  c.repositories[0].settings.allow_merge_commit = true;
  c.repositories[1].topics = ["scale-r", "Upper Case"];
  c.organisation.profile.description = "Contact person@realcompany.co.uk";
  const p = validateConfig(c).join("\n");
  assert.match(p, /default_repository_permission must be one of/);
  assert.match(p, /permission "superuser"/);
  assert.match(p, /not-a-repo is not in repositories.json/);
  assert.match(p, /squash merging only/);
  assert.match(p, /not a valid GitHub topic/);
  assert.match(p, /must include its pillar id p02/);
  assert.match(p, /must use an example domain/);
});

test("every repository needs an owning team with maintain", () => {
  const c = clone(loadConfig(join(root, "org")));
  c.teams.find((t) => t.slug === "data").repositories["data-and-intelligence"] = "push";
  assert.match(validateConfig(c).join("\n"), /data-and-intelligence has no owning team/);
});

test("ruleset shape checks", () => {
  const problems = [];
  checkRuleset({ name: "x", target: "branch", enforcement: "on", bypass_actors: [{ actor_type: "Team", bypass_mode: "sometimes" }], conditions: { ref_name: { include: [] } }, rules: [{ type: "pull_request", parameters: { required_approving_review_count: 11 } }, { type: "required_status_checks", parameters: { required_status_checks: [] } }, { type: "teleport" }] }, "r.json", problems);
  const p = problems.join("\n");
  assert.match(p, /enforcement must be/);
  assert.match(p, /bypass_mode/);
  assert.match(p, /ref_name.exclude must be an array/);
  assert.match(p, /include must not be empty/);
  assert.match(p, /required_approving_review_count/);
  assert.match(p, /dismiss_stale_reviews_on_push must be a boolean/);
  assert.match(p, /non-empty array of \{ context \}/);
  assert.match(p, /"teleport"/);
});

test("shipped rulesets require the check, test and secret-scan status checks", () => {
  const { rulesets } = loadConfig(join(root, "org"));
  const branch = rulesets.find((r) => r.body.name === "protect-default-branch").body;
  const checks = branch.rules.find((r) => r.type === "required_status_checks").parameters.required_status_checks.map((c) => c.context);
  assert.deepEqual(checks, ["check", "test", "secret-scan"]);
  const ci = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
  for (const job of checks) assert.match(ci, new RegExp(`^  ${job}:$`, "m"), `ci.yml has a job named ${job}`);
});

test("release tags cannot be created, moved or deleted except by organisation administrators", () => {
  const { rulesets } = loadConfig(join(root, "org"));
  const tags = rulesets.find((r) => r.body.name === "protect-release-tags").body;
  assert.deepEqual(tags.rules.map((r) => r.type).sort(), ["creation", "deletion", "update"]);
  assert.ok(tags.conditions.ref_name.include.includes("refs/tags/v*"));
  assert.ok(tags.conditions.ref_name.include.includes("refs/tags/tokens-v*"));
  assert.deepEqual(tags.bypass_actors.map((a) => a.actor_type), ["OrganizationAdmin"]);
  const release = readFileSync(join(root, "workflow-templates", "scale-r-release.yml"), "utf8");
  assert.match(release, /git merge-base --is-ancestor "\$GITHUB_SHA"/, "release refuses a tag whose commit is not on the default branch");
});

test("catalogue comparison finds missing teams, repositories and weak permissions", () => {
  const config = loadConfig(join(root, "org"));
  const catalogue = {
    teams: config.teams.map((t) => ({ slug: t.slug })).concat([{ slug: "research" }]),
    repositories: [
      { name: ".github", pillar: "P06", owner_team: "platform", visibility: "public (required)" },
      { name: "engineering-handbook", pillar: "P03", owner_team: "architecture", visibility: "private" },
      { name: "new-repo", pillar: "P07", owner_team: "architecture", visibility: "private" },
    ],
  };
  const p = compareWithCatalogue(catalogue, config).join("\n");
  assert.match(p, /team research is in the catalogue but not in teams.json/);
  assert.match(p, /new-repo is in the catalogue but not in repositories.json/);
  assert.match(p, /engineering-handbook: pillar P02 differs from catalogue P03/);
  assert.match(p, /signature-system is in repositories.json but not in the catalogue/);
  assert.doesNotMatch(p, /\.github:/);
});
