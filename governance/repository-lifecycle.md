# Repository lifecycle

How a Scale-R repository is created, changed and retired. The order matters: the catalogue is the source of truth, the configuration follows it, and the repository content comes from a template.

## Creating a repository

1. **Catalogue entry first.** Open a pull request in engineering-handbook adding the repository to `catalogue.json`: name (lowercase kebab-case noun), pillar, responsibility, owning team, visibility, dependencies, versioning and release. If it holds a new capability, add the row to `PILLARS.md` too. A repository that does not fit an existing pillar needs an ADR (ADR-0001). Approval: the architecture team and the owning team.
2. **Configuration second.** Open a pull request here adding the repository to `org/repositories.json` (description, pillar, visibility, topics including the pillar id, merge settings) and its permissions to `org/teams.json` (owning team `maintain`, `security` `push`, `maintainers` `admin`). Run `npm run check` and `npm run check:catalogue`. Approval: `@scalerai-aa/platform` and `@scalerai-aa/security`.
3. **Create it in the web interface.** An organisation owner creates the empty repository with the visibility from the configuration (members cannot create repositories: `organisation.json`). Private unless the owner decides otherwise (ADR-0008).
4. **Apply.** Run the dry run, review, then apply ([org/README.md](../org/README.md#steps-for-the-owner)). This sets the description, merge settings, topics, team access and rulesets.
5. **Content from a template.** Generate the initial content with os-factory, or for a foundation repository start from the required files (engineering-handbook `CONVENTIONS.md` §1) and the `scale-r-ci` starter workflow. The first pull request must pass `npm run check`, `npm test` and the secret scan.

## Changing a repository

- Renaming, changing the owning team, pillar or visibility: catalogue first, then configuration, then the web interface or apply. A visibility change to public needs the owner's written approval recorded in engineering-handbook `progress/DECISION-LOG.md`.
- Splitting or merging repositories needs an ADR (ADR-0002 review conditions).

## Archiving a repository

1. Open a pull request in engineering-handbook marking the catalogue entry as archived, with the reason and where its responsibility moved. Update `PILLARS.md` so no capability points at it.
2. In the repository, add a final `README.md` note naming its successor and a `CHANGELOG.md` entry, and release a final version if it publishes packages. Update every repository that references it by tag.
3. An organisation owner archives it in the web interface (Repository settings, Danger zone, Archive). Archiving makes it read-only and keeps history.
4. Remove its entries from `org/repositories.json` and `org/teams.json` through a pull request. `apply.mjs` will then list it as drift, which confirms the configuration no longer manages it.

Repositories are archived, not deleted. Deletion is an owner decision, taken only after the retention requirements in security: `standards/privacy.md` and `standards/audit.md` have been checked.
