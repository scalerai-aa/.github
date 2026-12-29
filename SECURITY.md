# Security policy

This is the organisation-wide default security policy for Scale-R repositories. The full policies (secure development lifecycle, vulnerability handling and incident response) live in the private `security` repository (members only): security `standards/sdl.md`, `standards/supply-chain.md` and `runbooks/incident-response.md`.

## Reporting a vulnerability

Do not open a public issue, discussion or pull request for a suspected vulnerability.

Report it privately through GitHub's private vulnerability reporting form: **[Report a vulnerability](https://github.com/scalerai-aa/.github/security/advisories/new)** (you need a GitHub account; only you and the Scale-R security maintainers can see the report). For a vulnerability in another Scale-R repository, use that repository's own "Report a vulnerability" button under its Security tab if it has one, or this form. Include:

- the affected repository, product or URL;
- a description of the issue and its impact;
- steps to reproduce, or a proof of concept that does not access other people's data;
- your name and how to contact you, if you want to be credited or contacted.

Never include credentials, personal data or data belonging to anyone else in a report. If you came across such data, tell us what kind of data it was and where, and delete your copy.

## What happens next

| Step | Target |
| --- | --- |
| Acknowledgement of your report | within 3 working days |
| Initial assessment and severity | within 10 working days |
| Fix or mitigation plan for confirmed issues | agreed with you, based on severity |

These are Scale-R's targets, not contractual commitments. We will tell you when the issue is fixed and, with your agreement, credit you.

## Good-faith research

We will not pursue action against research that:

- stays within the scope of your own accounts and test data;
- avoids degrading service, destroying data or accessing other people's data;
- gives us reasonable time to fix the issue before any disclosure.

This statement is not legal advice and grants no permission beyond it.

## Supported versions

Each repository states its supported versions in its own `SECURITY.md`. Without such a statement, only the latest release (or `main` for repositories without releases) receives fixes.

## Scope of this repository

This repository (`.github`) contains documentation, issue and pull request templates, starter workflows and the organisation configuration script `org/apply.mjs`. In scope here:

- `org/apply.mjs` printing, logging or sending a token anywhere other than the `Authorization` header to `api.github.com`;
- `org/apply.mjs` deleting anything, changing repository visibility, or making a network call in dry-run mode;
- organisation configuration or rulesets that grant more access than `org/teams.json` documents;
- starter workflows with excessive `permissions` or unpinned third-party actions.
