# Instructions for AI agents: `.github`

This repository is the Scale-R organisation repository (P06). Follow the universal constitution in ai-system `constitution/` and engineering-handbook `CONVENTIONS.md`; the rules below are specific to this repository.

## This repository is public

Write nothing confidential: no internal hostnames, personal email addresses, client names, credentials, unpublished plans or people's details. Contact addresses are placeholders on `.example` domains until the owner sets them; `npm run check` rejects other email domains in `org/`.

## Never touch the real organisation

- Do not run `node org/apply.mjs --apply`, and do not call the GitHub API by any other means. The dry run (`npm run plan`) is safe and makes no network calls.
- Do not set or read `GITHUB_TOKEN`. Applying configuration is an owner action (org/README.md).
- Tests use the in-memory fake in `org/apply.test.mjs`. Never add a test that reaches the network.

## Changing files

- `org/*.json` must mirror engineering-handbook `catalogue.json`. Change the catalogue first; run `npm run check:catalogue` when it is checked out next to this repository.
- Keep `apply.mjs` guarantees: dry run by default, read before write, never delete, never change visibility, stop on first error, never print the token. Each has a test; keep them passing.
- Ruleset files use the REST body shape only. The required status checks are the CI job names `check` and `test`; never rename those jobs in `workflow-templates/` or `.github/workflows/`.
- Default community files are shown in every repository without its own copy. Use absolute `https://github.com/scalerai-aa/.github/blob/main/...` links in them.
- Issue forms are YAML; keep the structure that `scripts/check-config.mjs` checks (name, description, body; ids; labels; options).
- Do not edit `scripts/check-docs.mjs`; it is vendored.

## Before you finish

Run `npm run check` and `npm test` and report the real results. Report your work as `Generated`; you do not mark your own work `Verified`. Work on an `agent/<agent-name>/<short-name>` branch and do not merge, tag or push.
