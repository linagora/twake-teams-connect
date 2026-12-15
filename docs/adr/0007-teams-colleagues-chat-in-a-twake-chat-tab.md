---
status: proposed
---

# Teams colleagues chat with internal users in a Twake Chat tab

When a sponsor moves its field staff to Twake Chat and keeps its managers on Teams, a Teams chat between them would need a Teams account, and so a licence, for every internal user: "Only people from outside your organization can be invited as guests", and the managers will not write to a bot, since they send instructions and hold personal conversations. Teams colleagues therefore chat in Twake Chat itself, shown in Teams as a personal app, and an activity notification in Teams tells them that a message waits. The conversation lives on the sponsor's homeserver, with no Teams chat and no link. Anyone on Teams who writes to internal users, in management, HR or planning as well as managers, gets the same access.

## Consequences

- Each Teams colleague has a Twake Chat account on the sponsor's homeserver.
- The Twake Chat web client must let Teams frame it, call `app.initialize()` from the Teams JavaScript client library, and sign in without a redirect, as Microsoft's tab requirements say. Today it lets only Twake Space frame it and does not load that library ([facts of 2026-12-04](../research/2026-12-04-licence-reduction-facts.md), §3). These changes belong to the Twake Chat client; the Teams app and the service that sends activity notifications belong to this repository.
- "The Teams app must be installed for the recipient": the sponsor's Teams admin approves the app and installs it for every Teams colleague, by a setup policy, by the Manage apps page of app-centric management, or through Graph ([facts of 2026-12-15](../research/2026-12-15-teams-tab-facts.md), §4).
- A throwaway prototype in the test tenant comes first. Sign-in is the main unknown: Microsoft says a framed site's cookies are third-party and blocked, in every Teams client, and that a sign-in in a window popped out of the tab escapes it ([facts of 2026-12-15](../research/2026-12-15-teams-tab-facts.md), §2).

## Considered Options

- Teams chats through the bridge, with a licensed account per internal user: a licence for each person the move should free from one, and one Teams subscription per link while a tenant's apps share 10,000 ([ADR 0005](0005-subscribe-to-each-linked-users-chat-messages.md)), too few for tens of thousands of field staff.
- Guest accounts for the field staff: Teams invites only people from outside the organization.
- A bot between Teams colleagues and internal users: the managers refuse it.
- Twake Chat beside Teams, in its own window: no Teams app to build, but the managers would work in two tools, which the sponsor rules out.

Sources, read on 2026-12-04: [what-are-tabs](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/what-are-tabs) (page of 2026-09-08), [tab-requirements](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/tab-requirements) (2026-05-29), [teams-send-activityfeednotifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-26), [guest-access](https://learn.microsoft.com/en-us/microsoftteams/guest-access) (2026-08-07), [manage-apps](https://learn.microsoft.com/en-us/microsoftteams/manage-apps) (2026-08-18), and the [facts of 2026-12-04](../research/2026-12-04-licence-reduction-facts.md); read again on 2026-12-15 with the [facts of 2026-12-15](../research/2026-12-15-teams-tab-facts.md).
