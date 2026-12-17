---
status: accepted
---

# One verified LINAGORA Entra app for every sponsor

The bridge acts on Teams through a multi-tenant Microsoft Entra app that each tenant's tenant admin consents to; during the proof of concept the app is registered in the test tenant. On the platform (ADR 0009), every sponsor's bridge acts through one app that LINAGORA registers in its tenant tied to its Microsoft AI Cloud Partner Program account, with a verified publisher, and authenticates with a certificate whose private key stays in OpenBao. A partner tenant whose partners chat with internal users of several sponsors consents once, the platform creates a bridge without a new app, and the consent prompt names LINAGORA with Microsoft's verified badge rather than "Unverified" ([Application consent experience](https://learn.microsoft.com/en-us/entra/identity-platform/application-consent-experience), updated 2025-02-27, read 2026-12-17). Microsoft recommends a certificate over a client secret, which lasts 24 months at most ([Add credentials](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials), updated 2026-11-17, read 2026-12-17).

## Consequences

- Moving to another app later means every tenant consents again.
- Every bridge on the platform holds the same credential: reaching it reaches every sponsor's tenants, within each tenant the accounts assigned to the app alone.
- Microsoft Graph sums an app's Teams requests over every tenant: all bridges together send at most 200 messages a second, against 20 in one tenant and one a second in one chat ([Throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits), updated 2026-11-19, read 2026-12-17). The pilot is far below; a platform that outgrows it splits its sponsors over more than one app.
- Publisher verification needs LINAGORA's partner global account, its Partner One ID, an app registered in a tenant tied to that account, a publisher domain verified in that tenant, and a person who is an application administrator in Entra and an administrator in Partner Center, signed in with MFA ([Publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview), updated 2024-08-13, read 2026-12-17). A partner account not yet vetted takes three to five business days ([Verification responses](https://learn.microsoft.com/en-us/partner-center/verification-responses), updated 2026-07-27, read 2026-12-17).
- Until the publisher is verified, a tenant admin can still consent, past a warning that the app may be risky ([Unexpected consent prompt](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-sign-in-unexpected-user-consent-error), updated 2026-04-06, read 2026-12-17): the pilot starts so if verification is late.
- A bridge outside the platform keeps its own app, through the chart's settings.

## Considered Options

- One app per sponsor, registered in its home tenant: partner tenants consent to the sponsor's name, but each sponsor needs an app, a credential and a consent from every partner tenant, and creating a bridge waits for the sponsor's tenant admin.

Sources: `docs/decisions.md`, 2026-12-17, the grill of Lot 5.
