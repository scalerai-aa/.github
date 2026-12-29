# Release conventions

Applies to every Scale-R repository that publishes releases. The rule set is engineering-handbook `CONVENTIONS.md` §6; this page says how to carry it out. Repositories without releases (such as `.github`, which takes effect when merged and applied) say so in their `README.md`.

## Versions

- [Semantic Versioning 2.0.0](https://semver.org/): `MAJOR.MINOR.PATCH`.
  - **MAJOR**: a breaking change to an API, schema, generated output or the meaning of a standard. Needs a migration note in the changelog entry.
  - **MINOR**: a backwards-compatible addition (a new standard, skill, template or option).
  - **PATCH**: a fix or clarification that changes no meaning.
- Before `1.0.0`, MINOR may contain breaking changes; say so explicitly in the entry.
- `package.json` `version` is the source of the version number. Checked by the `scale-r-release` starter workflow: the tag must equal `v` + `package.json` version.

## Tags

- Format `vMAJOR.MINOR.PATCH`, for example `v0.3.1`. Pre-releases use a SemVer suffix: `v1.0.0-rc.1`.
- Tags are created on `main` after the release pull request is merged, never on a feature branch.
- Tags are never moved or deleted. The `protect-release-tags` ruleset (`org/rulesets/protect-release-tags.json`) blocks creating, moving and deleting `v*` and `tokens-v*` tags for everyone except organisation administrators, and the `scale-r-release` starter workflow refuses a tag whose commit is not on the default branch. A wrong release is fixed by a new PATCH release.
- Other repositories reference the organisation's reusable workflows and packages by release tag, never by branch.

## Changelog

- `CHANGELOG.md` follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/): newest first, `## [Unreleased]` at the top, sections `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`.
- Every pull request that changes behaviour adds a line under `Unreleased` (pull request template, "Documentation").
- The release pull request moves `Unreleased` entries under `## [X.Y.Z] - YYYY-MM-DD` and leaves an empty `Unreleased` section.

## Release notes

The GitHub release body is the changelog section for that version, extracted by the `scale-r-release` workflow. Do not write separate notes: one source avoids contradictions. A MAJOR release's section starts with the migration note.

## Process and approval

1. Open a release pull request: bump `package.json` `version`, move the changelog entries.
2. It needs: `npm run check` and `npm test` passing, the secret scan passing, and an approving review from the owning team (`.github/CODEOWNERS`). `security` releases are reviewed by the security team only (catalogue).
3. After merge, a member of the owning team creates and pushes the tag. The release workflow verifies the tag and creates the GitHub release.
4. Record the release status with the status vocabulary. A tagged release is not `Deployment-ready` until engineering-handbook `GOVERNANCE.md` release readiness passes.

AI agents may prepare a release pull request on an `agent/` branch. They never push tags or create releases.
