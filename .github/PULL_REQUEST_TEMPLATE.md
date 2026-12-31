<!-- Keep each section. Write "Not applicable" with a reason rather than deleting one. -->

## Summary

<!-- What changes and why, in two to four sentences. -->

## Linked requirements

<!-- Requirement or tracker IDs and issues, for example "Closes #12", "REQ-014". -->

## Pillar

<!-- One of P01–P08 (engineering-handbook PILLARS.md). -->

## Status

<!-- Exactly one word from the status vocabulary (engineering-handbook CONVENTIONS.md §4):
     Generated, Implemented, Tested, Verified, Approved, Deployment-ready, Blocked, Needs research.
     A pull request authored by an AI agent and not yet reviewed by a person is "Generated". -->

## Checks run

<!-- Paste the commands and their real results. -->

- [ ] `npm run check`:
- [ ] `npm test`:

## Security

- [ ] No secrets, tokens, personal data or production data are added (security: standards/secrets.md).
- [ ] Changes to authentication, authorisation, secrets, workflows or dependencies are flagged for `@scalerai-aa/security` review.
- [ ] New dependencies follow security: standards/supply-chain.md and are recorded in `ARCHITECTURE.md`.

## User interface

<!-- For visible changes: before and after screenshots at mobile and desktop widths, the accessibility checks done, and the results of scripts/check-language.mjs and scripts/check-anti-generic.mjs (signature-system). Otherwise "Not applicable". -->

## Documentation

- [ ] `README.md`, `ARCHITECTURE.md` or standards updated where behaviour changed.
- [ ] `CHANGELOG.md` has an entry under `Unreleased`.
- [ ] If this changes how something works (a command, rule, check, file name or step), `engineering-handbook: GUIDE.md` is updated with a change-history line, or this is not needed because: 
