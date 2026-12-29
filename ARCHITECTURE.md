# Architecture

## Structure

```text
.github/                      (repository root)
├── profile/README.md         organisation profile
├── CODE_OF_CONDUCT.md        default community health files (root)
├── CONTRIBUTING.md
├── SECURITY.md
├── SUPPORT.md
├── .github/
│   ├── ISSUE_TEMPLATE/       issue forms + chooser config (defaults)
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── CODEOWNERS            this repository's owners
│   ├── dependabot.yml        this repository's Actions updates
│   └── workflows/ci.yml      this repository's CI
├── workflow-templates/       organisation starter workflows + .properties.json
├── org/
│   ├── organisation.json     profile, member privileges, web-interface-only settings
│   ├── repositories.json     repository settings and topics
│   ├── teams.json            teams and per-repository permissions
│   ├── rulesets/*.json       ruleset bodies in the REST shape
│   ├── config.mjs            load + validate (shared)
│   ├── apply.mjs             dry-run-first REST applier
│   └── apply.test.mjs        tests against an in-memory fake API
├── governance/               organisation procedures
└── scripts/
    ├── check-docs.mjs        vendored from engineering-handbook tools/ (do not edit)
    ├── check-config.mjs      JSON, org/ shapes, issue forms, workflows, dependabot
    └── check-config.test.mjs
```

Community defaults sit at the root rather than in `.github/` so that this repository's own `CONTRIBUTING.md` and `SECURITY.md` (required by `CONVENTIONS.md`) and the organisation defaults are the same files. Each contains a section on this repository. Links inside default files are absolute `https://github.com/scalerai-aa/.github/...` URLs because GitHub shows them in other repositories, where relative links would not resolve.

## `apply.mjs` design

- `planSteps(config, options)` is a pure function producing the ordered steps. The dry run prints them; the apply executes them. Both use the same list, so the dry run is an exact preview of the order.
- `createClient` wraps `fetch` and is the only code that sees the token; every log line passes through `redact`. Tests inject a fake `fetch`.
- Each step reads before it writes and sends only changed fields. Ruleset steps match by name and use `PUT` to replace.
- `planSteps` never produces a delete, and repository steps never send `visibility`.

## Validation

YAML files are checked by line parsing (top-level keys, body item types, ids, labels, options), not by a YAML parser, so the checks cover structure only. This keeps the repository dependency-free (ADR-0005). GitHub itself remains the final validator of issue forms and workflows; a form with a semantic error shows an error on GitHub's template page.

## Dependencies on other Scale-R repositories

| Repository | What is used | How |
| --- | --- | --- |
| security | `tools/secret-scan.mjs` (vendored as `scripts/secret-scan.mjs`, kept identical by engineering-handbook `tools/sync-vendored.mjs`); `scripts/check-workflows.mjs` rules; policies linked from `SECURITY.md` and `governance/` | Vendored copy run in CI; catalogue-form references |
| engineering-handbook | `catalogue.json` (source of teams and repositories), `CONVENTIONS.md`, `PILLARS.md`, `tools/check-docs.mjs` | Copied into `org/` by hand and compared by `npm run check:catalogue`; `check-docs.mjs` vendored |

## Dependencies

None. Node.js 22 standard library only. The npm package name is `@scale-r/dot-github` because npm names cannot start with a dot.
