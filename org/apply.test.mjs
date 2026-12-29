import { test } from "node:test";
import assert from "node:assert/strict";
import { main, planSteps, parseArgs, redact, matchesRepository } from "./apply.mjs";
import { loadConfig } from "./config.mjs";

// Synthetic, obviously fake value. Tests never use real credentials or the real API.
const TOKEN = "test-token-not-real-0001";
const ORG = "scalerai-aa";

function response(status, body, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => lower[k.toLowerCase()] ?? null },
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  };
}

// A small in-memory stand-in for the parts of the GitHub REST API that apply.mjs uses.
function fakeGitHub({ repos, teams = [], rulesets = {}, scopes = "admin:org, repo", failOn = null, echoToken = false } = {}) {
  const config = loadConfig();
  const state = {
    org: { login: ORG, two_factor_requirement_enabled: true },
    repos: new Map((repos ?? config.repositories.map((r) => r.name)).map((n) => [n, { name: n, visibility: n === ".github" ? "public" : "private", topics: [] }])),
    teams: new Map(teams.map((t) => [t.slug, { ...t }])),
    teamRepos: new Map(),
    rulesets: new Map(Object.entries(rulesets)),
    nextId: 100,
  };
  const calls = [];
  const fetchImpl = async (url, init) => {
    const method = init.method;
    const u = new URL(url);
    const path = u.pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, query: u.search, body, auth: init.headers.Authorization });
    if (failOn && failOn.method === method && failOn.path === path) {
      return response(422, { message: echoToken ? `Validation failed for ${TOKEN}` : "Validation failed" });
    }
    const page = Number(u.searchParams.get("page") ?? "1");
    const paged = (list) => response(200, page === 1 ? list : []);
    let m;
    if ((m = path.match(/^\/orgs\/([^/]+)$/))) {
      if (method === "GET") return response(200, state.org, { "X-OAuth-Scopes": scopes });
      if (method === "PATCH") return response(200, Object.assign(state.org, body));
    }
    if ((m = path.match(/^\/repos\/[^/]+\/([^/]+)$/))) {
      const repo = state.repos.get(m[1]);
      if (!repo) return response(404, { message: "Not Found" });
      if (method === "GET") return response(200, repo);
      if (method === "PATCH") return response(200, Object.assign(repo, body));
    }
    if ((m = path.match(/^\/repos\/[^/]+\/([^/]+)\/topics$/))) {
      const repo = state.repos.get(m[1]);
      if (method === "GET") return response(200, { names: repo.topics });
      if (method === "PUT") {
        repo.topics = body.names;
        return response(200, { names: repo.topics });
      }
    }
    if (path === `/orgs/${ORG}/teams`) {
      if (method === "GET") return paged([...state.teams.values()]);
      if (method === "POST") {
        const slug = body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        state.teams.set(slug, { slug, ...body });
        return response(201, state.teams.get(slug));
      }
    }
    if ((m = path.match(/^\/orgs\/[^/]+\/teams\/([^/]+)$/))) {
      const team = state.teams.get(m[1]);
      if (!team) return response(404, { message: "Not Found" });
      if (method === "GET") return response(200, team);
      if (method === "PATCH") return response(200, Object.assign(team, body));
    }
    if ((m = path.match(/^\/orgs\/[^/]+\/teams\/([^/]+)\/repos\/[^/]+\/([^/]+)$/)) && method === "PUT") {
      state.teamRepos.set(`${m[1]}/${m[2]}`, body.permission);
      return response(204);
    }
    if (path === `/orgs/${ORG}/repos` && method === "GET") return paged([...state.repos.values()]);
    if ((m = path.match(/^(\/(?:orgs\/[^/]+|repos\/[^/]+\/[^/]+)\/rulesets)(?:\/(\d+))?$/))) {
      const scope = m[1];
      const list = state.rulesets.get(scope) ?? [];
      state.rulesets.set(scope, list);
      if (method === "GET" && !m[2]) return paged(list);
      if (method === "POST") {
        const rs = { id: state.nextId++, ...body };
        list.push(rs);
        return response(201, rs);
      }
      if (method === "PUT" && m[2]) {
        const rs = list.find((r) => r.id === Number(m[2]));
        Object.assign(rs, body);
        return response(200, rs);
      }
    }
    return response(404, { message: `fake GitHub has no route for ${method} ${path}` });
  };
  return { fetchImpl, calls, state };
}

async function run(argv, { env = {}, fake = fakeGitHub() } = {}) {
  const lines = [];
  const code = await main({ argv, env, fetchImpl: fake.fetchImpl, log: (l) => lines.push(l), error: (l) => lines.push(l) });
  return { code, output: lines.join("\n"), calls: fake.calls, state: fake.state };
}

const writes = (calls) => calls.filter((c) => c.method !== "GET");

test("dry run makes zero network calls, even when a token is present", async () => {
  const { code, output, calls } = await run([], { env: { GITHUB_TOKEN: TOKEN } });
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
  assert.match(output, /DRY RUN for organisation scalerai-aa/);
  assert.match(output, /PATCH \/orgs\/scalerai-aa/);
  assert.ok(!output.includes(TOKEN));
});

test("dry run with --org prints the plan without calling the API", async () => {
  const { code, calls } = await run(["--org", ORG, "--rulesets", "org"]);
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
});

test("plan order: organisation, repositories and topics, teams, team access, rulesets, drift", () => {
  const steps = planSteps(loadConfig(), { org: ORG });
  const order = ["organisation", "repository", "topics", "team", "team-repository", "ruleset", "drift"];
  const kinds = steps.map((s) => s.kind);
  assert.equal(kinds[0], "organisation");
  assert.equal(kinds.at(-1), "drift");
  const lastRepo = kinds.lastIndexOf("topics");
  const firstTeam = kinds.indexOf("team");
  const lastTeam = kinds.lastIndexOf("team");
  const firstAccess = kinds.indexOf("team-repository");
  const firstRuleset = kinds.indexOf("ruleset");
  assert.ok(lastRepo < firstTeam && lastTeam < firstAccess && kinds.lastIndexOf("team-repository") < firstRuleset);
  for (const k of kinds) assert.ok(order.includes(k));
  assert.ok(steps.every((s) => !/DELETE/.test(s.method)));
});

test("repository-level rulesets drop the repository_name condition; organisation level keeps it", () => {
  const config = loadConfig();
  const repoSteps = planSteps(config, { org: ORG, rulesets: "repo" }).filter((s) => s.kind === "ruleset");
  assert.equal(repoSteps.length, config.rulesets.length * config.repositories.length);
  assert.ok(repoSteps.every((s) => !("repository_name" in s.body.conditions)));
  const orgSteps = planSteps(config, { org: ORG, rulesets: "org" }).filter((s) => s.kind === "ruleset");
  assert.equal(orgSteps.length, config.rulesets.length);
  assert.ok(orgSteps.every((s) => "repository_name" in s.body.conditions && s.path === `/orgs/${ORG}/rulesets`));
});

test("--rulesets none plans no ruleset steps (Free plan with private repositories)", () => {
  assert.equal(planSteps(loadConfig(), { org: ORG, rulesets: "none" }).filter((s) => s.kind === "ruleset").length, 0);
});

test("refuses --apply without a token and makes no calls", async () => {
  const { code, output, calls } = await run(["--apply", "--org", ORG]);
  assert.equal(code, 2);
  assert.equal(calls.length, 0);
  assert.match(output, /requires the GITHUB_TOKEN/);
});

test("refuses --apply without --org or with a different organisation", async () => {
  const a = await run(["--apply"], { env: { GITHUB_TOKEN: TOKEN } });
  assert.equal(a.code, 2);
  assert.equal(a.calls.length, 0);
  const b = await run(["--apply", "--org", "someone-else"], { env: { GITHUB_TOKEN: TOKEN } });
  assert.equal(b.code, 2);
  assert.equal(b.calls.length, 0);
});

test("apply on an empty organisation creates teams and rulesets, never deletes", async () => {
  const fake = fakeGitHub();
  const { code, output, calls } = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(code, 0, output);
  const config = loadConfig();
  assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/orgs/${ORG}/teams`).length, config.teams.length);
  assert.equal(fake.state.teamRepos.get("security/.github"), "push");
  assert.equal(fake.state.teamRepos.get("platform/.github"), "maintain");
  assert.equal(fake.state.teamRepos.get("maintainers/os-factory"), "admin");
  assert.ok(calls.every((c) => c.method !== "DELETE"));
  assert.ok(calls.every((c) => c.auth === `Bearer ${TOKEN}`));
  assert.ok(!output.includes(TOKEN));
  assert.match(output, /apply: done/);
});

test("idempotent: an existing team is updated, not created, and a second run creates nothing", async () => {
  const fake = fakeGitHub({ teams: [{ slug: "platform", name: "platform", description: "old description", privacy: "secret" }] });
  const first = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(first.code, 0, first.output);
  assert.ok(first.calls.some((c) => c.method === "PATCH" && c.path === `/orgs/${ORG}/teams/platform`));
  assert.ok(!first.calls.some((c) => c.method === "POST" && c.path === `/orgs/${ORG}/teams` && c.body.name === "platform"));
  const before = fake.calls.length;
  const second = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(second.code, 0, second.output);
  const secondCalls = fake.calls.slice(before);
  assert.equal(secondCalls.filter((c) => c.method === "POST").length, 0);
  assert.equal(secondCalls.filter((c) => c.method === "PATCH").length, 0);
  // Remaining writes are idempotent replacements (team access and rulesets matched by name).
  assert.ok(writes(secondCalls).every((c) => c.method === "PUT"));
  assert.ok(!writes(secondCalls).some((c) => c.path.endsWith("/topics")));
});

test("stops on the first error, redacts the token from the API message", async () => {
  const fake = fakeGitHub({ failOn: { method: "POST", path: `/orgs/${ORG}/teams` }, echoToken: true });
  const { code, output, calls } = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(code, 1);
  assert.match(output, /HTTP 422: Validation failed for \[redacted\]/);
  assert.ok(!output.includes(TOKEN));
  const failed = calls.findIndex((c) => c.method === "POST" && c.path === `/orgs/${ORG}/teams`);
  assert.equal(failed, calls.length - 1, "no call after the failing one");
});

test("a missing repository stops the run with an instruction to create it in the web interface", async () => {
  const fake = fakeGitHub({ repos: [".github"] });
  const { code, output } = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(code, 1);
  assert.match(output, /repository engineering-handbook does not exist.*web interface/);
});

test("refuses a classic token without admin:org", async () => {
  const fake = fakeGitHub({ scopes: "repo, workflow" });
  const { code, output, calls } = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(code, 1);
  assert.match(output, /admin:org/);
  assert.equal(writes(calls).length, 0);
});

test("drift is reported and visibility is never changed", async () => {
  const fake = fakeGitHub({ teams: [{ slug: "legacy", name: "legacy", description: "x", privacy: "closed" }] });
  fake.state.repos.get(".github").visibility = "private";
  const { code, output, calls } = await run(["--apply", "--org", ORG], { env: { GITHUB_TOKEN: TOKEN }, fake });
  assert.equal(code, 0, output);
  assert.match(output, /team legacy exists but is not in teams.json/);
  assert.match(output, /repository \.github is private but the configuration expects public/);
  assert.ok(calls.every((c) => !(c.body && "visibility" in c.body)));
  assert.ok(fake.state.teams.has("legacy"));
});

test("argument parsing and helpers", () => {
  assert.throws(() => parseArgs(["--bogus"]), /unknown argument/);
  assert.throws(() => parseArgs(["--org"]), /needs a value/);
  assert.throws(() => parseArgs(["--rulesets", "enterprise"]), /repo, org or none/);
  assert.equal(redact(`a ${TOKEN} b ${TOKEN}`, TOKEN), "a [redacted] b [redacted]");
  assert.equal(redact("nothing", ""), "nothing");
  assert.ok(matchesRepository("x", { include: ["~ALL"], exclude: [] }));
  assert.ok(!matchesRepository("security", { include: ["~ALL"], exclude: ["sec*"] }));
  assert.ok(matchesRepository("os-factory", { include: ["os-*"], exclude: [] }));
});
