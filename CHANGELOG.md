# Changelog

All notable changes to this repository are documented here. Format: [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/). This repository has no tagged releases; changes take effect when merged and applied.

## [Unreleased]

## [0.1.0] - 2026-12-29

### Added

- Organisation profile (`profile/README.md`).
- Default community health files: code of conduct (adapted from Contributor Covenant 2.1), contributing guide, security policy, support guide.
- Issue forms (bug, feature, ADR proposal, standard change), issue chooser configuration and pull request template.
- Starter workflows `scale-r-ci` and `scale-r-release` with metadata.
- Declarative organisation configuration (`org/`): organisation settings, teams, repositories, default-branch and release-tag rulesets.
- `org/apply.mjs`: dry-run-first, idempotent, non-deleting REST applier with tests against a fake API.
- `scripts/check-config.mjs`: JSON, configuration shape, issue form, workflow and Dependabot structure checks, and an optional catalogue comparison.
- Governance procedures: release conventions, dependency policy, audit procedures, documentation standards, repository lifecycle.
