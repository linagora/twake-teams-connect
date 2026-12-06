---
status: superseded by ADR-0006
---

# The bridge acts through each internal user's own Teams account

Internal users keep a licensed Teams account in the home tenant, and the bridge sends their Teams messages through it, with a link each of them consents to. It receives their Teams messages through one change notification subscription per linked user ([ADR 0005](0005-subscribe-to-each-linked-users-chat-messages.md)). Microsoft Graph sends a chat message only with the sender's delegated token (the only application permission, `Teamwork.Migrate.All`, imports messages into chats in migration mode), and Teams apps are not supported in one-on-one chats with external users, so no bot can carry a 1:1 chat with a partner. Partners keep talking to the same person in the same chats and change nothing on their side. The cost is one Teams licence per internal user; dropping those licences is a separate question for Lot 5.

## Considered Options

- One bot relaying for every internal user: it cannot join a 1:1 chat with a partner, and partners would talk to a bot instead of the person.
- The Teams-internal interfaces the Teams clients use: undocumented, so excluded as a base by the brief.
- No-Go on 1:1 chats: the outcome if Lot 0 shows that the bridge cannot receive messages through documented interfaces either.

Sources, read on 2026-11-13: [Send message in a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-messages?view=graph-rest-1.0) (permissions table), [Teams apps for external users](https://learn.microsoft.com/en-us/microsoftteams/apps-external-users) ("Apps in one-on-one chat with external users aren't supported.").
