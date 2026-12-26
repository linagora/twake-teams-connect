---
status: proposed
---

# One address and one notification service for the Teams Store's app

In case 2, each home tenant has an Entra app, a package and a notification service of its own, and its tab opens the organization's own Twake Chat ([ADR 0007](0007-teams-colleagues-chat-in-a-twake-chat-tab.md)). The Teams Store lists one app for every tenant, and that app has one Entra app, whose tab lives on one domain: "Multiple domains per app aren't supported" ([SSO in Tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview), updated 2026-07-22, read 2026-12-26). The Store's app therefore opens one Twake Chat client, at one address of LINAGORA's, for every organization, and one notification service serves every tenant behind it.

The tab asks Teams for the person's token at that address and gives it to the notification service. The service checks Microsoft's signature, reads in the token which tenant the person signed in to, looks this tenant up in its tenant registry, and answers with the homeserver of the tenant's organization. The tab signs the person in to that homeserver, then pairs them and sets their push gateway as it does today. The tenant registry holds, for each home tenant that the service serves, its id, and the name and the addresses of its organization's homeserver. A pairing and an activity notification that waits both carry the tenant, and the service sends each one with the app's token for that tenant and at that tenant's pace.

One code serves both ways: the notification service of a home tenant that keeps its own app reads a registry of one tenant from its settings.

## Consequences

- The registry is the gate. Anyone in any tenant can meet an app of the Store: a person whose tenant is not in the registry gets no homeserver and no pairing. The tenant comes from the token alone, never from the page's address nor from what Teams tells the page, since "you must not use it as proof of identity" ([Get context](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/access-teams-context), updated 2026-09-17, read 2026-12-26).
- The bridge admin adds a home tenant to the registry with a command of the service. The platform, which knows the organizations and their homeservers, may take this over later, from the screens of the organization admin.
- A tenant has one homeserver, and several tenants may share one. A tenant whose people are spread over the homeservers of several organizations is not served.
- The homeserver stops being a setting of the Twake Chat client's deployment: the tab learns it from the service. This is a change of the client beside the seven of [the change request](../twake-chat-client-changes.md), and belongs to the Twake Chat team as they do.
- An organization that serves Twake Chat on its own domain is served as the others are, since the tab opens LINAGORA's client and not the organization's. Its homeserver lists the callback page of the address in `sso.client_whitelist`, "so that the user does not have to confirm giving access to their account to the URL" ([Synapse's configuration](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), read 2026-12-26), and serves its `openid` resource where the notification service reaches it.
- The service's push gateway is public, since homeservers outside LINAGORA's platform push to it. It rejects a push whose pushkey it did not give, and keeps the hash of a pushkey alone.
- One credential reaches every tenant that installed the app, for one thing: an activity notification to a person who has the app (`TeamsActivity.Send.User`). The tab's Entra app stays apart from the bridges' ([ADR 0010](0010-one-verified-linagora-entra-app-for-every-sponsor.md)), so that neither consent grants the other's permissions.
- Microsoft sums an app's requests over the tenants: 50 activity notifications a second for the app, and 5 for the app in one tenant ([Throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits), updated 2026-11-19, read 2026-12-26).
- An outage of the address or of the service reaches every organization at once, where the service of one home tenant reaches one.
- A tenant that moves from its own app to the Store's removes the first: with both, a Teams colleague has two tabs, two pairings, and each notification twice.

## Considered Options

- Each organization's own Twake Chat domain in the manifest, by a wildcard: a wildcard lets the tab move across domains, but the Application ID URI keeps one, and Teams gives the token for that one.
- The address redirects to the organization's Twake Chat: the page that asks Teams for the token then stands on another domain than the Application ID URI's, "must be the same" for Microsoft ([Register Tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad), updated 2026-11-03, read 2026-12-26).
- The address frames the organization's Twake Chat: a page in between would hand over the Teams token and the sign-in window, every organization's client would have to let that page frame it and understand it, whatever its version, and its storage would be a third party's.
- A reverse proxy at the address in front of each organization's Twake Chat: one origin for all, so that one organization's session and storage would be within another's reach, and all of their traffic would cross LINAGORA.
- A notification service per organization behind the address: something would still have to send each token to the right one, and the app's credential would be copied to each.
- The person types their organization's address: no registry, but one more step for each person, which their tenant already answers, and a page that sends people to any homeserver whose address they were given.

Sources: the [study of the Teams Store](../research/2026-12-22-teams-store-study.md), sections 3 and 8, and the [facts of 2026-12-26](../research/2026-12-26-teams-store-facts.md).
