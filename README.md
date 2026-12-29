# .github

Pillar **P06 Infrastructure & Integration**. This is the Scale-R organisation repository: the public organisation profile, the default community health files every repository inherits, issue and pull request templates, starter workflows, organisation governance procedures, and the declarative organisation configuration (`org/`) with the script that applies it. Owning team: `platform`.

It is not for engineering standards (engineering-handbook), security policy detail (security) or product code. It must stay free of confidential content because GitHub requires it to be public for the profile and the defaults to work.

## Contents

| Path | What it is | How GitHub uses it |
| --- | --- | --- |
| `profile/README.md` | Organisation profile | Shown on the organisation's page when this repository is public |
| `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md` | Default community health files | Used by every repository that has no file of its own |
| `.github/ISSUE_TEMPLATE/` | Issue forms (bug, feature, ADR proposal, standard change) and the chooser `config.yml` | Default issue templates for repositories without their own |
| `.github/PULL_REQUEST_TEMPLATE.md` | Pull request template | Default for repositories without their own |
| `workflow-templates/` | Starter workflows `scale-r-ci` and `scale-r-release` with metadata | Offered under Actions, "New workflow", for the organisation |
| `org/` | Organisation, team, repository and ruleset configuration; `apply.mjs` | Applied through the REST API by an owner ([org/README.md](org/README.md)) |
| `governance/` | Release, dependency, audit, documentation and repository-lifecycle procedures | Read by people and agents |

Sources (Last verified: 2026-12-29):

- Default community health files come from a public `.github` repository, placed at its root or in `.github/`; `LICENSE` cannot be a default (https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file).
- The organisation profile is `profile/README.md` in the public `.github` repository; a members-only profile would be `profile/README.md` in a private `.github-private` repository, which is not used yet (https://docs.github.com/en/organizations/collaborating-with-groups-in-organizations/customizing-your-organizations-profile).
- Workflow templates live in `workflow-templates/` of the organisation's `.github` repository, each with a `.properties.json` file (`name`, `description` required; `iconName`, `categories`, `filePatterns` optional), and may use the `$default-branch` placeholder (https://docs.github.com/en/actions/how-tos/reuse-automations/create-workflow-templates). `Needs research`: whether templates in a public `.github` repository are offered to private repositories, and who may create them; that page does not say.

## Before publishing

The owner must complete these before making this repository public:

1. Enable private vulnerability reporting on this repository: security and conduct reports both arrive through it (`SECURITY.md`, `CODE_OF_CONDUCT.md`). If a monitored role address is added later, add it alongside the form; never a person's private address.
2. An independent security review of every file and of the first commit for anything confidential.
3. The owner's approval of the visibility change, recorded in the decision log.

Until it is public, GitHub does not show the profile or the defaults.

## Use

```sh
npm run check   # documentation checks, JSON validity, org/ shape checks, issue form and workflow structure
npm test        # node --test: apply.mjs with a fake API, and the validators
npm run plan    # dry run of org/apply.mjs: prints the API calls, makes no network calls
npm run check:catalogue   # compares org/ with ../engineering-handbook/catalogue.json (needs that checkout)
```

There are no dependencies to install. Node.js 22 or newer.

## Verify

`npm run check` and `npm test` pass, and CI runs the same with the secret scan. Applying the configuration to the organisation is an owner action with a token that has the `admin:org` scope ([org/README.md](org/README.md)).
