# Dependency policy

How Scale-R repositories take on and update dependencies. The security rules (vetting, pinning, vulnerability handling, response times) are owned by security: `standards/supply-chain.md`; this page covers the organisation-level mechanics and does not restate them.

## Rules

| Rule | Why | Checked by |
| --- | --- | --- |
| Foundation scripts use the Node.js standard library only; exceptions are pinned exactly and recorded with their reason in `ARCHITECTURE.md` (ADR-0005). | Each dependency is supply-chain risk and maintenance cost. | Review; `package.json` diff in the pull request. |
| Product repositories commit a lockfile and CI installs with `npm ci` (or the ecosystem's equivalent). | Reproducible installs. | The `scale-r-ci` starter workflow runs `npm ci` when `package-lock.json` exists. |
| Every GitHub Action outside the organisation, `actions/*` included, is pinned to a full commit SHA with its release tag in a comment (`actions/checkout@<40-character SHA> # v4.4.0`). The organisation's own reusable workflows are referenced by a release tag, never a branch. | A moved tag runs new code with the workflow's permissions. | `scripts/check-workflows.mjs` in the security repository (rule SC-10) and review by `@scalerai-aa/security` (CODEOWNERS on `/.github/workflows/`). |
| Every workflow declares `permissions:` and grants the least needed (`contents: read` by default). | Limits what a compromised step can do. | `npm run check` in this repository checks that workflows declare `permissions`. |
| Dependency updates arrive as pull requests and pass the same checks and review as any change. | No unreviewed code reaches `main`. | Rulesets (`org/rulesets/`). |

## Dependabot configuration

Each repository keeps `.github/dependabot.yml` with one entry per ecosystem it actually uses. Dependabot version updates are configured per repository; this repository's own file tracks `github-actions` only, because it has no npm dependencies.

Starting point for a product repository:

```yaml
version: 2
updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
    open-pull-requests-limit: 5
    groups:
      development:
        dependency-type: development
    commit-message:
      prefix: "deps"
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
    commit-message:
      prefix: "deps"
```

Guidance:

- Weekly, not daily: a steady pace that reviewers can keep up with. Security updates are not limited by the schedule.
- Group development dependencies to reduce noise; keep runtime dependencies separate so each is reviewed.
- Add an entry for each further ecosystem in use (for example `docker`, `pip`, `gradle`, `swift`). Do not add entries for ecosystems the repository does not use.
- Dependabot pull requests are reviewed like any other: read the dependency's changelog, check the lockfile diff for unexpected new packages, and run the checks.

`Needs research`: which Dependabot features (alerts, security updates, grouped security updates) are available for private repositories on the organisation's plan, and whether organisation-wide enablement can be applied through `org/apply.mjs`. Check https://docs.github.com/en/code-security/dependabot before relying on alerts for private repositories.

Configuration reference: https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference. Last verified: `Needs research` (not re-checked on 2026-12-29; the keys above are the long-standing `version: 2` format).
