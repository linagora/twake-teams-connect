---
status: accepted
---

# The bridge receives Teams messages through one change notification subscription per linked user

For each internal user with a link, the bridge keeps one Microsoft Graph subscription to `/users/{id}/chats/getAllMessages`, created with that user's delegated token and without resource data. Microsoft allows an app to poll a Teams resource "once per day" and treats more frequent polling as a violation of the Microsoft APIs Terms of Use, which rules out ADR 0002; ADR 068, too, polls a product only when it offers no webhook. Whether the subscription reports a partner's messages is undocumented; the manual run of Lot 0 saw it report each of them on 2026-11-14, in a 1:1 and in two groups, one of them created by the partner ([feasibility study](../feasibility.md), §8.4).

Supersedes [ADR 0002](0002-poll-each-linked-users-chats.md).

## Consequences

- A notification carries ids only: the bridge checks its `clientState`, writes it to its inbox, answers within three seconds, then reads the message with a GET.
- The bridge exposes a public HTTPS endpoint, renews every subscription within three days and answers the `reauthorizationRequired` and `subscriptionRemoved` lifecycle events.
- Teams has no `missed` event, so after an outage or a lost subscription the bridge catches up with a read bounded by date, with a reconciliation pass at most once a day.
- Two hundred links take 200 of the 10,000 Teams subscriptions a tenant shares among all its apps.

## Considered Options

- Polling each link's chats every few seconds (ADR 0002): it catches up after an outage on its own, but Microsoft's polling requirements forbid it beyond once a day.
- One subscription per chat on `/chats/{id}/messages`: it needs a new subscription for every chat and a way to learn about new chats, counts once per chat against the tenant's quota, and Microsoft's pages contradict each other on updating and deleting it in delegated mode. It stays the fallback if the per-user subscription fails.
- Notifications with resource data: no GET per message, at the price of an encryption certificate, decryption in the bridge and message bodies on the webhook path. Lot 5 weighs it for 200 users.
- One application subscription on `/chats/getAllMessages`: a single subscription for the tenant, but it reads every chat in the tenant, beyond the users who made a link.

Sources, read on 2026-11-13: [Use the Microsoft Graph API to work with Microsoft Teams](https://learn.microsoft.com/en-us/graph/api/resources/teams-api-overview) (Polling requirements), [Create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions), [Update subscription](https://learn.microsoft.com/en-us/graph/api/subscription-update), [Change notifications overview](https://learn.microsoft.com/en-us/graph/change-notifications-overview) (quotas), [Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events), [ADR 068](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-068.md), [Graph for delegated Teams chats](../research/2026-11-13-graph-delegated-chats.md).
