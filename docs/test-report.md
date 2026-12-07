# Test report

The status of the brief's test scenarios ([prd.md §6](prd.md)). A scenario is PASS only after a run against a real Microsoft 365 tenant, and T08 only with accounts of two independent tenants. A run against the Teams simulator proves routing only: the black-box suite runs on every pull request, and this page counts none of it as a pass.

## Runs

- **2026-12-06, 19:09 Paris time**, on Twake's development platform, bridge build `f2b6058`, reaching Synapse through its Service. One tenant, the test tenant: a member of the tenant writes in Teams to the internal user's guest account, and the internal user answers from Twake Chat. The run followed #65 and #66, which the first attempts of the day called for.
- **2026-12-07, 07:36 Paris time**, the TeamsAdapter contract suite against Graph (`npm run test:graph`), on main's code at `f78d7f6`, with the test tenant's guest account and licensed account: 21 tests passed and 4 skipped, Graph's links lacking no operation. Create chat gave the guest account back its existing 1:1 with the contract's writer, which the writer had opened, whether the writer was named by address or by id, and listed the guest account as `guest` and the writer as `owner` in it; it answered `404 NotFound` for an address that names no one (#39). The run opened no new 1:1, a 1:1 between two accounts existing once: the roles of one a guest account opens come from the guest account run of 2026-12-05 (feasibility study, §8.5, I3 and I5). One test failed before its subject: the refresh of its link met a network timeout at the token endpoint (`ETIMEDOUT`); its subject, a refused subscription, passed in the contract run against Graph of 2026-12-06.
- **2026-12-07, 19:23 to 19:29 Paris time**, on Twake's development platform, bridge build `298a741`, which runs from 19:14. One tenant, the test tenant: in the 1:1 of a member with the internal user's guest account, shown to the member as "Essai invité G", the member and the internal user reply to each other's messages with a quote, and read the replies in Teams and in Twake Chat. The run covers what the bridge does with a reply in a 1:1; the scripted calls of run R16 of [the research note](research/2026-12-07-beyond-plain-text.md) are still to run: a token with `ChatMessage.Send` alone, ten quoted ids, a deleted or unknown id, a hand-built `messageReference`, the attachment's content as the guest account reads it, and group chats.

## Scenarios

| Scenario | Status | Evidence |
| --- | --- | --- |
| T01 Matrix → Teams in a 1:1 | PASS | Run of 2026-12-06: the internal user's reply in the portal room showed once in Teams, from their guest account. The bridge logged one `message sent`, and counted the notification of its own send `own_send`. |
| T02 Teams → Matrix in a 1:1 | PASS | Run of 2026-12-06: the member's message showed once in Twake Chat, from the member's ghost, in a direct chat named after them (`relayed`). |
| T03 Group chat | BLOCKED | Group chats wait for #14: the bridge counts their messages unsupported. |
| T04 Bridge restart | BLOCKED | No run against a real tenant yet. |
| T05 Authentication failure | BLOCKED | No run against a real tenant yet. |
| T06 API limit or network failure | BLOCKED | No run against a real tenant yet. |
| T07 User without access | BLOCKED | No run against a real tenant yet. |
| T08 Two independent tenants | BLOCKED | The run of 2026-12-06 stays in one tenant, where the internal user has a guest account. T08 needs an account of a second, independent tenant. |
| T09 Minimal permissions | PASS | [setup-m365.md](setup-m365.md) lists the six delegated permissions the sign-in asks for (`SIGN_IN_SCOPES` in `src/product/port.ts`), the tenant-wide consent and the assignment; the run of 2026-12-06 linked with them. `Chat.Create` serves the `chat` command (#13), and create chat answered under the six permissions alone in the contract run of 2026-12-07; `ChatMember.ReadWrite` serves a feature still to come (#15). |
| T10 Confidentiality | PASS | Run of 2026-12-06: the 28 lines the bridge logged from its start, at 18:55 Paris time, through the run hold neither the texts of the messages nor a token. Searched: the texts, `eyJ`, `Bearer`, `access_token`, `refresh_token`, `syt_` and the application service token. |

## Beyond the brief

What the maintainer added to the proof of concept (`docs/decisions.md`, 2026-12-07, "Replies, reactions, history, edits, deletions and avatars cross"), with the same rule: PASS only after a run against a real tenant.

| Feature | Status | Evidence |
| --- | --- | --- |
| A reply from Twake Chat quotes its message in Teams, in a 1:1 (#99) | PASS | Run of 2026-12-07: the internal user's reply to the member's message of 15:23 Paris time was sent at 19:23:49 (log `message sent`, outcome `sent`, then `own_send` for the notification of the bridge's own send) and showed in the member's Teams from "Essai invité G", with the quote of the member's message above its text, as written. The log names no call: the quote is what only `replyWithQuote` makes, of the bridge's sends. At 19:26, a second reply quoted a message the member had just sent from Teams. The guest account held the sign-in's six scopes. Both quoted messages had come from Teams; a reply to the internal user's own message, and the refusal notice, rest on the black-box suite. |
| A Teams reply shows as a reply in Twake Chat, in a 1:1 (#103) | PASS | Run of 2026-12-07: the member's reply with a quote, at 19:29, showed in Twake Chat with the quote of the member's message of 19:26 above it (log `relayed`); the member's message of 19:26, sent without a quote, showed as a message of its own (log `relayed` at 19:26:02). The bridge reads a quote from a reply's `messageReference` attachments only (`getQuotedMessageIds`). A reply to a message the bridge did not carry, and one that quotes several, rest on the black-box suite. |
