# Contributing to Scale-R repositories

This is the organisation-wide default. GitHub shows it for every Scale-R repository that has no `CONTRIBUTING.md` of its own; repositories that have one add their own rules and link back here. The binding rules are in engineering-handbook `CONVENTIONS.md`. The foundation repositories named on this page (engineering-handbook, ai-system, security and the others) are private and readable by organisation members only; this page is the working summary, and where the two differ, `CONVENTIONS.md` wins.

## Keep the guide current

If your change alters how something works (a command, a rule, a check, a file name, a step), update `engineering-handbook: GUIDE.md`, the guide for everyone joining Scale-R, and add a line to its change history, even for a small change. Open that pull request alongside this one; the pull request template asks for it.

## Before you start

- Find or open an issue using one of the issue forms. Bugs need reproduction steps; features need acceptance criteria and a pillar (P01–P08).
- Changes to a standard use the "Standard change" form; architecture decisions start with the "Architecture decision proposal" form.
- Check engineering-handbook `PILLARS.md` for the canonical location of the topic. Change it there and link to it elsewhere; do not copy it.

## Branches

| Prefix | Use |
| --- | --- |
| `feature/<short-name>` | New capability |
| `fix/<short-name>` | Defect fix |
| `docs/<short-name>` | Documentation only |
| `agent/<agent-name>/<short-name>` | Work produced by an AI agent |

Short names are lowercase kebab-case. Branch from `main` and keep the branch to one change.

## Commits

- Imperative subject under 72 characters: "Add release tag ruleset", not "Added" or "Adds".
- The body explains why the change is needed, not what the diff already shows.
- Never commit secrets, tokens, personal data, production data or client data. Fixtures are synthetic and use `example.com` addresses. Every repository runs the Scale-R secret scanner in CI (security: `tools/secret-scan.mjs`).

## Pull requests

- Fill in every section of the pull request template. Write "Not applicable" with a reason rather than deleting a section.
- Link the requirement or issue IDs the change satisfies.
- Run `npm run check` and `npm test` locally and paste the real results.
- Pull requests are squash-merged; the pull request title becomes the commit subject, so it follows the commit rules above.
- Keep pull requests reviewable: one change, ideally under 400 changed lines excluding generated files.

## Reviews

- `main` accepts changes only through pull requests with one approving review from a code owner, the `check`, `test` and `secret-scan` status checks passing, and all review threads resolved. The last push must be approved by someone other than its author.
- Changes to workflows, authentication, authorisation, secrets handling, dependencies or `SECURITY.md` also need `@scalerai-aa/security`.
- Review the work against its requirement and the standard it claims to follow. State the rule and the evidence when you request a change.
- An author never verifies their own work. Verification is recorded by an independent reviewer (engineering-handbook `GOVERNANCE.md`).

## Status vocabulary

Reports, trackers and pull requests use exactly these words (engineering-handbook `CONVENTIONS.md` §4):

| Status | Meaning |
| --- | --- |
| Planned | Agreed to do; nothing exists yet. |
| Generated | Produced by a generator or an AI agent; not yet reviewed. |
| Implemented | Written and reviewed by its author; runs. |
| Tested | Automated checks exercise it and pass. |
| Verified | An independent reviewer confirmed it against its requirement. |
| Approved | The accountable human accepted it. |
| Deployment-ready | Approved, and its release checklist passes. |
| Blocked | Cannot proceed without something outside the team's control. |
| Needs research | Knowledge is insufficient to write a rule honestly. |

A document existing is not evidence that the capability it describes works.

## Working with AI agents

AI agents follow the repository's `AGENTS.md` and the universal constitution in ai-system `constitution/`. They work on `agent/` branches, report their output as `Generated`, and never merge, release or change organisation settings.

## Changes to this repository

This repository (`.github`) is public and holds organisation-wide files. In addition to the rules above:

- Nothing confidential: no internal hostnames, people's personal email addresses, client names, credentials or plans.
- Changes under `org/` and `workflow-templates/` need review from `@scalerai-aa/platform` and `@scalerai-aa/security`. Run `npm run plan` and paste the relevant part of the dry-run plan in the pull request.
- Changing a default community file changes it for every repository that has no file of its own. Say so in the pull request.

See [README.md](https://github.com/scalerai-aa/.github/blob/main/README.md) for the layout and [governance/](https://github.com/scalerai-aa/.github/blob/main/governance/repository-lifecycle.md) for organisation procedures.
