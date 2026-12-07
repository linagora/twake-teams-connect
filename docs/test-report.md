# Test report

The status of the brief's test scenarios ([prd.md §6](prd.md)). A scenario is PASS only after a run against a real Microsoft 365 tenant, and T08 only with accounts of two independent tenants. A run against the Teams simulator proves routing only: the black-box suite runs on every pull request, and this page counts none of it as a pass.

## Runs

- **2026-12-06, 19:09 Paris time**, on Twake's development platform, bridge build `f2b6058`, reaching Synapse through its Service. One tenant, the test tenant: a member of the tenant writes in Teams to the internal user's guest account, and the internal user answers from Twake Chat. The run followed #65 and #66, which the first attempts of the day called for.
- **2026-12-07, 07:36 Paris time**, the TeamsAdapter contract suite against Graph (`npm run test:graph`), on main's code at `f78d7f6`, with the test tenant's guest account and licensed account: 21 tests passed and 4 skipped, Graph's links lacking no operation. Create chat gave the guest account back its existing 1:1 with the contract's writer, which the writer had opened, whether the writer was named by address or by id, and listed the guest account as `guest` and the writer as `owner` in it; it answered `404 NotFound` for an address that names no one (#39). The run opened no new 1:1, a 1:1 between two accounts existing once: the roles of one a guest account opens come from the guest account run of 2026-12-05 (feasibility study, §8.5, I3 and I5). One test failed before its subject: the refresh of its link met a network timeout at the token endpoint (`ETIMEDOUT`); its subject, a refused subscription, passed in the contract run against Graph of 2026-12-06.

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
