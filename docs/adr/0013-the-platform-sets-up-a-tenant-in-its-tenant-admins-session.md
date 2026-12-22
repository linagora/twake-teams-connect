---
status: proposed
---

# The platform sets up a tenant in its tenant admin's session, through a LINAGORA onboarding app

Today a tenant admin consents through the connection URL, then does by hand or with a script what Microsoft asks for in their tenant: require assignment on the bridge's app, assign the accounts and, in a partner tenant, invite the guest accounts and add them to a team ([the organization admin's guide](../admin-guide/en/README.md)). To leave the organization admin and the tenant admins as few steps as possible, the platform does these steps itself, in the browser session that the connection URL opens: after the bridge's consent, the tenant admin consents to a second LINAGORA app, the onboarding app, which holds the delegated permissions of these steps, and the platform makes the changes with the tenant admin's token at once and keeps no token. A later change, such as a person added to the allowlist, waits for the tenant admin to open an update URL, which the organization admin asks for in Twake Pro and forwards. The Microsoft facts behind this choice are in the [facts of 2026-12-22](../research/2026-12-22-onboarding-automation.md), and a run in two tenants decides whether this ADR is accepted.

## Consequences

- The bridge's own app keeps its six delegated permissions, which a Cloud Application Administrator or an Application Administrator can consent to. Its consent asks for everything registered on the app (`/.default`), so the setup's permissions sit on another app, by inference of the facts (§1.1).
- The platform keeps no power in any tenant: nothing it holds can invite, assign or consent there. A tenant whose admin does not come back keeps its changes pending, and Twake Pro shows them.
- The session invites each guest account without Microsoft's invitation email, and the bridge bot gives its internal user the redemption link in Twake Chat. Microsoft documents no API for the redemption itself, and whether the bridge's own sign-in redeems the invitation is not documented (§2.1): the run answers it first.
- The session requires assignment on the bridge's app and assigns the accounts, creates or finds a team made for the guest accounts and adds them to it. A guest account can still wait up to 12 hours for Microsoft Teams after it is added to a team.
- A tenant admin who lacks a role for some steps gets done the ones their roles allow. The page names what is left, the role it needs and a URL for another admin, and Twake Pro shows the tenant as incomplete.
- A person who leaves a partner tenant's allowlist loses their assignment, their place in the team and their guest account at the next update session. "After you delete a user, the account remains in a suspended state for 30 days" ([Restore a deleted user](https://learn.microsoft.com/en-us/entra/fundamentals/users-restore), updated 2026-06-18, read 2026-12-22), a page that does not name guest accounts.
- For case 2, the same session, once case 1 works, registers the tab's Entra app and its secret, writes and uploads the Teams app's package and reads its catalog id. Installing the app for the Teams colleagues stays a step of the tenant admin in the Teams admin center: with delegated permissions, an install covers only the signed-in account (§1.5). A study weighs one LINAGORA app in the Teams Store instead, which Microsoft's validation and its rules for tabs make uncertain (§3).
- `scripts/setup-partner-tenant.ps1` stays, for a tenant whose admin does not consent to the onboarding app, and the guide keeps the steps by hand.

## Considered Options

- Application permissions, on the bridge's app or on the onboarding app: no return of the tenant admin for a later change, but Microsoft refuses them for adding a guest account to a team and for the organization's app catalog, consent to them takes a Privileged Role Administrator, and the platform would hold in every connected tenant rights that `AppRoleAssignment.ReadWrite.All` lets grow (§1.1, §1.2, §1.5).
- The steps by hand or by the script, as today: no new app and no second consent, but every tenant admin follows a page of the guide before the people can link.
- Microsoft's invitation email: the person accepts it from their inbox, but it opens with a phishing warning and adds a step that the bridge bot can give in Twake Chat.
- A team that the tenant admin picks: nothing new in the tenant, but the guest accounts see that team's channels and files.

Sources: `docs/decisions.md`, 2026-12-22, the design of a tenant's setup; the [facts of 2026-12-22](../research/2026-12-22-onboarding-automation.md).
