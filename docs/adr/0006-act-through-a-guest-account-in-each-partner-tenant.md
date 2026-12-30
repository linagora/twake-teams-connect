---
status: accepted
---

# The bridge acts through a guest account in each partner tenant

Moving people to Twake Chat pays off only if they drop their Teams licence, and Lot 0 found no documented way for a partner to chat in Teams with a person who has no Teams account ([feasibility study](../feasibility.md), §4.14). The bridge therefore acts, with each internal user's consent, through a guest account that each partner tenant invites for them: it needs "No extra Microsoft 365 license", and the partner writes to the person, whose name Teams follows with "(Guest)". Microsoft does not document that a guest can use Graph's chat APIs, so the bridge is built only if the guest account run (§8.5) succeeds: the guest account sends, reads and gets notified of messages, in a 1:1 and in a group a partner created. Once accepted, this ADR supersedes [ADR 0001](0001-act-through-each-internal-users-teams-account.md).

For each partner tenant, the sponsor offers guest accounts first, then Twake Chat by link once Twake Chat can host people from outside the organization, and a licensed account only as the last resort. An internal user has at most one link per tenant: one who gets a licence because of one partner tenant keeps the guest accounts of the others, so the partners there keep their chats.

## Consequences

- In each partner tenant, the tenant admin invites the guest accounts and consents to the bridge: under the default consent settings, a user cannot consent alone to `Chat.ReadWrite` (§4.2). Microsoft asks for a guest account to be in at least one team before guest features work, but the runs of 2026-12-22 to 24 showed that one in no team chats both ways ([decisions](../decisions.md), 2026-12-24).
- [ADR 0005](0005-subscribe-to-each-linked-users-chat-messages.md) applies to each link. By inference, a guest account's subscription counts against the 10,000 Teams subscriptions of its partner tenant.
- A partner who chatted with an internal user's licensed account writes to their guest account in a new chat: by inference, the guest account is another Teams account, so the earlier messages stay in the old chat. The bridge opens a portal room for the new chat and posts in the old one a notice that points to it.
- For a guest signed in with a one-time passcode, "User sessions expire after 24 hours" (§8.5): the run checks over three days whether the bridge keeps a valid token.
- The run also tests three secondary points: creating a first chat, listing a chat's members, and a chat with a partner of another tenant, which Microsoft does not document ([facts of 2026-12-04](../research/2026-12-04-licence-reduction-facts.md), §1). What fails returns `UNSUPPORTED` without ruling out guest accounts.
- Relaying a guest account's messages into Matrix may read as a redistribution under clause 3(b)(14) of the Microsoft APIs Terms of Use (§4.14). The maintainer took this risk on 2026-12-04, to build the bridge and try it: an engineering decision, not a reading that a lawyer validated. A lawyer's opinion is awaited, before the pilot, on the copy of the messages, and before any licence is given back, on guest accounts without a licence in 1:1 and group chats ([decisions](../decisions.md), 2026-12-30). The GDPR annex of the service contract covers the copy of partners' messages into Twake Chat (§4.13).

## Considered Options

- A licensed account per internal user (ADR 0001): nothing for partner tenants to do, but no licence saved, which removes the reason to move.
- A bot installed in each partner tenant: the partner writes to the bot, not to the person.
- Twake Chat by link only: no Microsoft account at all, but the partner leaves Teams for these chats, and Twake Chat cannot host people from outside the organization yet ([facts of 2026-12-04](../research/2026-12-04-licence-reduction-facts.md), §4). It comes second, for a partner tenant that refuses guest accounts.
- Azure Communication Services, chat with an email address and Teams Free: ACS joins only meetings and retires on 2028-09-30, Microsoft is not releasing chat with an email address, and Teams Free needs a personal Microsoft account (§4.14).

Sources: the [feasibility study](../feasibility.md) (§4.2, §4.13, §4.14, §8.5) and the pages it cites, read on 2026-11-14, among them [Guest access in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access), [Guest experience in Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-experience) and [Email one-time passcode authentication](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode); the [facts of 2026-12-04](../research/2026-12-04-licence-reduction-facts.md).
