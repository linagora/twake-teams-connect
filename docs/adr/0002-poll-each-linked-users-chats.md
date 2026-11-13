---
status: superseded by ADR-0005
---

# The bridge receives Teams messages by polling each linked user's chats

Every few seconds, for each internal user with a link, the bridge lists their Teams chats by last message and reads the messages changed since its previous pass, with that user's delegated token. Microsoft documents chat listing as supporting federation, but documents nothing about delegated change notifications in a chat with members of another tenant; its pages on per-chat subscriptions contradict each other, and subscriptions expire after three days, carry message content only with an encryption certificate, and have no "missed" event for Teams. Polling also catches up after a bridge outage without a separate reconciliation pass. The cost is a few seconds of latency and a steady load kept under the limit of one request per second per user; Lot 5 reconsiders change notifications for 200 users.

## Considered Options

- Delegated change notifications on `/users/{id}/chats/getAllMessages`: lower latency and fewer calls, but they need a public webhook, a renewal every three days, lifecycle events and a reconciliation pass anyway, and their behaviour in federated chats is undocumented.
- Application-permission notifications on `/chats/getAllMessages`: one subscription for the whole tenant, but it reads every chat in the tenant, beyond the users who consented, and Microsoft's approval page for protected APIs is gone, which leaves the terms for access without a user unclear.

Sources, read on 2026-11-13: [Graph for delegated Teams chats](../research/2026-11-13-graph-delegated-chats.md).
