# twake-teams-connect

Open Source bridge connecting Twake Chat (Matrix) and Microsoft Teams. Its goal: Twake Chat users keep their 1:1 and group text chats with Teams users, partners in other Microsoft 365 tenants included, without those partners installing anything. Repository `linagora/twake-teams-connect`.

This is a proof of concept with a feasibility gate. Its brief is [docs/prd.md](docs/prd.md): the lots (Lot 0 to Lot 5), their acceptance criteria and the test scenarios T01 to T10 are decided. Open it to plan a lot, to check an acceptance criterion or to name a test scenario.

## Gate

Lot 0 blocks every other lot. It is done when `docs/feasibility.md` cites every Microsoft and bridge fact with its source and the date it was read, fills the capability matrix, reports the manual run across two tenants (a 1:1, then a group, with an account of another tenant), recommends A (official API or bot), B (an audited existing bridge) or C (No-Go), and the user has accepted the recommendation. Lot 1 starts after that.

A step that needs an admin consent, a licence, a test account or a second tenant stops there and lists the exact actions the user must take.

## Sources of truth

- Architecture: [ADR 068, Architecture of a Twake side service](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-068.md). The bridge is the side service of Microsoft Teams: the brief's `TeamsAdapter` is its product port and the Teams simulator its fake. It differs from ADR 068 on the platform side: it speaks to the Matrix homeserver through the standard Application Service and Client-Server APIs, with no RabbitMQ and nothing specific to Twake Chat but an optional lookup of a person's language at the organization's Twake Chat server; its inbound HTTP adds the homeserver's transactions and the Microsoft sign-in callback to the product's webhooks, here Microsoft Graph's change notifications for Teams messages ([ADR 0005](docs/adr/0005-subscribe-to-each-linked-users-chat-messages.md)). `docs/architecture.md` records each difference from ADR 068 before code relies on it.
- Vocabulary: [GLOSSARY.md](GLOSSARY.md); name things in code, docs and bridge notices with its terms. Decisions taken: [docs/adr/](docs/adr/). Facts read so far, with their dates: [docs/research/](docs/research/), which Lot 0 folds into `docs/feasibility.md`.
- Matrix application service already at Linagora: [twake-harness](https://github.com/linagora/twake-harness), which registers with the homeserver and receives its transactions through matrix-bot-sdk's `Appservice`. When this file and ADR 068 leave a case open, copy it, and persist transaction ids the way ADR 068's inbox persists messages: the homeserver resends a transaction until the bridge acknowledges it.
- Twake Chat deployment: [ADR 039](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-039.md) (one Synapse per customer organization) and [ADR 057](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-057.md) (when a user's Synapse account exists). Open them before deciding where the bridge registers or how it finds a Twake Chat user.
- Platform decisions: the [ADR index](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/README.md).
- Conventions: the [twake-guidelines](https://github.com/linagora/twake-guidelines/tree/a3036d6b17b2240413f6c3a33b2db0d4c2b2eccf) plugin, `twake-typescript-conventions` and `twake-git-conventions` first.
- Decisions: `docs/decisions.md`, mandatory. Search it before asking a question or proposing a change; record every decision there, in the commit that applies it (skill `twake-decisions`).

## Evidence

- A scenario is PASS only after a run against a real Microsoft 365 tenant, and inter-tenant only with accounts from two independent tenants. A simulator run proves routing only. `docs/test-report.md` marks every scenario PASS, FAIL or BLOCKED.
- A Teams capability the chosen path lacks returns `UNSUPPORTED` from the adapter, and the user sees the limitation.
- A Microsoft fact comes from Microsoft's current documentation or from a run, cited with its date. A README is a claim to test.

## Security

- The bridge signs in only through documented Microsoft flows that the tenant admin and the user consented to. MFA, Conditional Access and CAPTCHA stay in force. An undocumented Teams interface is a research track in `docs/feasibility.md`, never the base of the bridge.
- Secrets live in the local environment or a secret manager. Git holds `.env.example`.
- Logs and traces carry ids (room, event, message, request) and never a message body or a token.
- A Matrix user reaches a Teams chat only through a link they made explicitly, checked on every message.

## Workflow

- One change per pull request, small enough to review in one sitting.
- Commit and PR text say why, in the present tense.
- Fix the root cause. For a bug whose cause is not obvious after one read, reproduce it with a failing test first.
- Comments explain a why or a constraint the code cannot show.
- `LICENSE` comes once the dependencies are checked against AGPL-3.0 and LINAGORA has validated the licence.
- From Lot 1 on, run the repository's check (`npm run check` under ADR 068) before pushing and paste its result.
- A change of what an organization admin or a tenant admin does updates [docs/admin-guide/](docs/admin-guide/), in English and in French, in the same pull request.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `linagora/twake-teams-connect`, through `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
