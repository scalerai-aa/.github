# Documentation standards for repositories

What every Scale-R repository must contain and how its documentation is checked. The binding rules are engineering-handbook `CONVENTIONS.md` (§1 required files, §3 writing); documentation systems and knowledge management are owned by engineering-handbook `standards/documentation.md`. This page is the organisation-level checklist and does not restate those rules.

## Required in every repository

| File | Must contain | Checked by |
| --- | --- | --- |
| `README.md` | First paragraph states the pillar. What the repository is for and not for, how to use it, how to verify it. | `check-docs.mjs` (exists); review (content). |
| `ARCHITECTURE.md` | Internal structure; dependencies on other Scale-R repositories; every non-standard-library dependency with its reason. | `check-docs.mjs` (exists); review. |
| `CONTRIBUTING.md` | Rules specific to this repository; links to the organisation default for the rest. | `check-docs.mjs` (exists). |
| `SECURITY.md` | How to report; what is in scope for this repository; supported versions. | `check-docs.mjs` (exists); `@scalerai-aa/security` review. |
| `CHANGELOG.md` | Keep a Changelog format, `Unreleased` at the top. | `check-docs.mjs` (exists); release workflow (version section). |
| `LICENSE` | The proprietary notice unless the owner decided otherwise (ADR-0008). | `check-docs.mjs` (exists). |
| `AGENTS.md` | Provider-neutral instructions for AI agents working in this repository. `CLAUDE.md` contains `@AGENTS.md` plus Claude-specific additions only. | `check-docs.mjs` (exists); ai-system validators. |
| `.github/CODEOWNERS` | Owning team for everything; `@scalerai-aa/security` on security-sensitive paths. | `check-docs.mjs` (exists); review. |
| `.gitignore`, `.editorconfig` | Ignore build output, dependencies and `.env*` except `.env.example`; two-space indentation, LF, UTF-8, final newline. | `check-docs.mjs` (exists). |
| `.env.example` | Only where the repository reads environment variables; placeholders only. | Secret scanner. |

Each file describes its own repository. Identical copies across repositories are a defect: link to the canonical source instead.

## Automated checks

Every repository vendors `scripts/check-docs.mjs` from engineering-handbook `tools/` (unchanged) and runs it in `npm run check`. It verifies required files, UTF-8 without byte-order mark, LF line endings, final newlines, that relative Markdown links resolve, and that prose avoids the stock phrases in its list. Cross-repository references use the catalogue form (`security: standards/secrets.md`) or a full `https://github.com/scalerai-aa/<repo>/blob/main/<path>` URL, so they are not checked as relative links.

## Writing

- British spelling, plain sentences, no marketing language or emoji.
- Every standard states what to do, why, and how it is checked.
- Time-sensitive facts carry a source URL and `Last verified: YYYY-MM-DD`; anything not confirmed is marked `Needs research` with what must be checked.
- Status claims use the status vocabulary. A document is never evidence that the capability it describes works.

## Public repositories

This repository is public. Documents in it, and any other repository the owner makes public, must contain no internal hostnames, personal email addresses, client names, credentials or unpublished plans. Contact addresses are role addresses chosen by the owner.
