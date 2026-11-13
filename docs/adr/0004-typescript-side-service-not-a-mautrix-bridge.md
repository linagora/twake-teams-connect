---
status: proposed
---

# The bridge is a TypeScript side service under ADR 068, not a mautrix bridge

The bridge follows ADR 068 in TypeScript and reaches the homeserver through matrix-bot-sdk's `Appservice`, as twake-harness does, so the teams that maintain Twake services can maintain it with the same conventions, checks and deployment. It has to build what a bridge framework would provide: ghosts, portal rooms, double puppeting and the mapping of message ids. No existing bridge can serve as the base: the only one that bridges work accounts, YourSandwich/mautrix-teams, signs in with Microsoft's own Teams client ID and calls undocumented Teams interfaces, which the Security section of `AGENTS.md` excludes.

## Considered Options

- mautrix-go bridgev2 with a new connector on Microsoft Graph: mature ghosts, portals, double puppeting and backfill, but in Go and outside Twake's conventions.
- matrix-appservice-bridge: closer to a bridge framework than matrix-bot-sdk; ToM-Bridge uses it, but relays no messages with it.
- Forking YourSandwich/mautrix-teams: excluded for the reasons above.

Sources, read on 2026-11-13: [existing bridges](../research/2026-11-13-existing-bridges.md), [Twake Chat side](../research/2026-11-13-twake-matrix-side.md).
