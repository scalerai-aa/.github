# Organisation configuration

The declarative configuration of the Scale-R GitHub organisation (`scalerai-aa`), and `apply.mjs`, which applies it through the GitHub REST API. This is the canonical home of "Git, GitHub, branching, organisation configuration" (P06, engineering-handbook `PILLARS.md`).

| File | Holds | REST endpoints used |
| --- | --- | --- |
| `organisation.json` | Profile fields, member privileges, settings that only the web interface can change | `GET`/`PATCH /orgs/{org}` |
| `repositories.json` | Each catalogue repository: description, expected visibility, merge settings, topics (including its pillar id) | `GET`/`PATCH /repos/{owner}/{repo}`, `GET`/`PUT /repos/{owner}/{repo}/topics` |
| `teams.json` | Teams from the catalogue, privacy `closed`, and each team's permission per repository | `GET`/`POST`/`PATCH /orgs/{org}/teams…`, `PUT /orgs/{org}/teams/{team_slug}/repos/{owner}/{repo}` |
| `rulesets/*.json` | Ruleset bodies in the REST shape | `GET`/`POST`/`PUT /repos/{owner}/{repo}/rulesets…` or `/orgs/{org}/rulesets…` |
| `config.mjs` | Loader and shape validation used by `apply.mjs` and `npm run check` | none |

Permissions follow the catalogue: the owning team has `maintain` on its repositories, `security` has `push` on every repository (`maintain` on its own), and `maintainers` has `admin` on every repository. Base permission for members is `none`, so access comes only from teams. Members cannot create repositories; a repository starts with a catalogue entry ([repository lifecycle](../governance/repository-lifecycle.md)).

Team membership is not stored here. Membership names people, and this repository is public; owners manage it in the web interface and review it quarterly ([audit procedures](../governance/audit-procedures.md)).

## What `apply.mjs` does and does not do

- **Dry run by default.** Without `--apply` it prints the ordered plan of API calls (method, path, summary) and makes no network calls, even when a token is set.
- **Explicit target.** `--apply` requires `--org scalerai-aa` (matching `organisation.json`) and the `GITHUB_TOKEN` environment variable. It refuses otherwise.
- **Idempotent.** Each step reads the current state first, then creates, updates only the fields that differ, or reports `unchanged`. Rulesets are matched by name and replaced. Running it twice is safe.
- **Never deletes.** Teams, repositories and rulesets that exist but are not configured are listed as drift at the end.
- **Never changes visibility.** A visibility mismatch is reported; publishing a repository is the owner's decision (ADR-0008).
- **Never creates repositories.** A missing repository stops the run with an instruction to create it.
- **Stops on the first error**, printing the method, path, HTTP status and GitHub's `message` with the token removed. Completed steps are safe to repeat.
- **Never prints the token.** All output passes through redaction; the token is sent only in the `Authorization` header to `https://api.github.com`.
- **Checks the token's scope** when GitHub reports it (classic tokens send `X-OAuth-Scopes`): without `admin:org` it stops before any write.

Order of steps: organisation settings → each repository's settings and topics → teams → team access → rulesets → drift report.

Options: `--rulesets repo` (default: one ruleset per repository, the `repository_name` condition is used to select repositories and then removed from the body), `--rulesets org` (organisation-level rulesets), `--rulesets none` (skip rulesets, for a Free plan with private repositories), `--config <dir>`.

## Steps for an organisation owner

1. **Repositories exist first.** `apply.mjs` never creates repositories; each one in `repositories.json` is created in the web interface with the visibility shown there.
2. **Use a token that only you hold**, set for the current shell session only. A classic personal access token needs the `admin:org` and `repo` scopes. Never paste a token into a chat, issue or file.
3. **Run the dry run** from the repository root and read the whole plan: `npm run plan`.
4. **Review**: compare the plan with `teams.json`, `repositories.json` and `rulesets/`. Changes to this directory go through a pull request reviewed by `@scalerai-aa/platform` and `@scalerai-aa/security` first.
5. **Apply.** If the GitHub CLI is signed in with the right scopes, it can supply the token without displaying it:

   ```sh
   # bash or zsh
   GITHUB_TOKEN="$(gh auth token)" node org/apply.mjs --apply --org scalerai-aa
   ```

   ```powershell
   # PowerShell
   $env:GITHUB_TOKEN = gh auth token
   node org/apply.mjs --apply --org scalerai-aa
   Remove-Item Env:GITHUB_TOKEN
   ```

6. **Finish in the web interface**: the settings listed under `web_ui_settings` in `organisation.json` and team membership.
7. **Re-run the dry run and apply** after every merged change to this directory, and quarterly as the drift check.

Plan-dependent details (which ruleset features the organisation's plan offers) are kept in the private engineering-handbook, not here.

## Status checks and bypass

- The `protect-default-branch` ruleset requires the status checks `check`, `test` and `secret-scan`. A context is the job's name (or its `name:`), so every repository's CI keeps jobs named exactly that, as the `scale-r-ci` starter workflow does. Renaming a job blocks every pull request.
- `protect-default-branch` has no bypass. `protect-release-tags` lets only organisation administrators create, move or delete release tags.
- Re-applying a ruleset replaces it with the JSON, so a bypass added only in the web interface is removed by the next apply. A bypass is changed in the JSON through a reviewed pull request.
