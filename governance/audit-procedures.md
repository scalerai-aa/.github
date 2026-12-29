# Audit procedures

Recurring checks that keep the organisation's access and configuration matching what is documented. Audit-trail standards for products are owned by security: `standards/audit.md`; incidents found during an audit follow security: `runbooks/incident-response.md`.

Each audit produces a short record (date, who performed it, what was checked, findings, actions with owners) kept in the private engineering-handbook repository under `progress/`. Findings use the status vocabulary. An audit is not complete until every finding has an owner.

## Quarterly access review

Performed by an organisation owner, in January, April, July and October.

1. List organisation members and outside collaborators (Organisation settings, People; Outside collaborators). For each person, confirm they still need access. Remove anyone who has left or no longer needs it.
2. List organisation owners. Keep at least two owners where there are two trusted people, so access does not depend on one account; record the decision if there is only one.
3. Confirm two-factor authentication is required for the organisation (`organisation.json`, `web_ui_settings`).
4. Review personal access tokens and GitHub Apps with access to the organisation (Organisation settings, Third-party access; Personal access tokens). Revoke anything unused or unexplained.
5. Review deploy keys and repository secrets for each repository: each must have a known purpose and owner.

## Team membership review

Same quarter, same reviewer, after the access review.

1. For each team in `org/teams.json`, list its members in the web interface.
2. Each member must currently work in that team's area. `security` and `maintainers` membership is kept to the smallest workable group.
3. Membership changes are made in the web interface and noted in the audit record (team, change, reason), without personal details beyond the GitHub username.

## Configuration drift check

After every merged change to `org/`, and at least quarterly:

1. Run the dry run and confirm the plan matches the intended configuration:

   ```sh
   npm run plan
   ```

2. Run the apply (see [org/README.md](../org/README.md#steps-for-the-owner)). Because it is idempotent, unchanged settings report `unchanged`.
3. Read the "Drift" section of the output: teams, repositories or rulesets that exist but are not configured, and visibility mismatches. For each item, either add it to the configuration through a pull request or remove it in the web interface after review. `apply.mjs` never deletes.
4. Run `npm run check:catalogue` with engineering-handbook checked out next to this repository to confirm `org/` still matches `catalogue.json`.

## Audit log review

Monthly, by an organisation owner (Organisation settings, Logs, Audit log).

Look in particular for:

- changes to organisation settings, rulesets or branch protection;
- repository visibility changes, transfers and deletions;
- owner role changes, members added, outside collaborators invited;
- new tokens, GitHub Apps, OAuth apps or deploy keys;
- disabled two-factor requirements or failed sign-in patterns where shown.

Anything unexplained is treated as a possible security incident and reported to the security team.

`Needs research`: the audit log's retention period, which events are available, and whether audit log streaming or the audit log API is available on the organisation's plan. Check https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization before relying on retention longer than one month; export the log monthly until this is confirmed.
