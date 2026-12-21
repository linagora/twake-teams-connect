---
status: superseded by ADR-0012
---

# The platform's own console, rather than a section of Twake Pro

The platform admin and the organization admins run the platform through a web console that the platform serves under its public address, with Twake's single sign-on, built to Twake's front-end standard and modelled on Twake Pro, Twake Workplace's admin app. Twake Pro has no extension point: its sections are written into its front end, `linagora/cozy-admin`, and its back end, in `linagora/twake-workplace-private`, both the Twake team's, where the bridge's maintainers do not merge (read 2026-12-20). A section there would wait for that team's work, which the pilot of 2027-01-04 cannot; the console the platform serves depends on nobody else.

## Consequences

- The organization admin opens a second console besides Twake Pro, at another address, during the pilot.
- The console needs clients of its own in Twake's single sign-on, and a credential of its own on Twake Workplace's directory API, ldap-rest, which tells it who administers an organization, as it tells Twake Pro.
- The console's API, which the platform serves, can later back a section of Twake Pro that the Twake team builds, the console then giving way to it.

## Considered Options

- A "Microsoft Teams" section in Twake Pro, beside Chat and Mail: one console for the organization admin and the roles Twake Workplace knows, but built in the Twake team's repositories, at its pace.

Sources: `docs/decisions.md`, 2026-12-20, the grill of the console.
