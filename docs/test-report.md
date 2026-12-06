# Test report

The status of the brief's test scenarios ([prd.md §6](prd.md)). A scenario is PASS only after a run against a real Microsoft 365 tenant, and T08 only with accounts of two independent tenants. A run against the Teams simulator proves routing only: the black-box suite runs on every pull request, and this page counts none of it as a pass.

## Runs

- **2026-12-06, 19:09 Paris time**, on Twake's development platform, bridge build `f2b6058`, reaching Synapse through its Service. One tenant, the test tenant: a member of the tenant writes in Teams to the internal user's guest account, and the internal user answers from Twake Chat. The run followed #65 and #66, which the first attempts of the day called for.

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
| T09 Minimal permissions | PASS | [setup-m365.md](setup-m365.md) lists the six delegated permissions the sign-in asks for (`SIGN_IN_SCOPES` in `src/product/port.ts`), the tenant-wide consent and the assignment; the run of 2026-12-06 linked with them. `Chat.Create` serves the `chat` command (#13), whose creation under the sign-in's scopes the contract run of #39 checks; `ChatMember.ReadWrite` serves a feature still to come (#15). |
| T10 Confidentiality | PASS | Run of 2026-12-06: the 28 lines the bridge logged from its start, at 18:55 Paris time, through the run hold neither the texts of the messages nor a token. Searched: the texts, `eyJ`, `Bearer`, `access_token`, `refresh_token`, `syt_` and the application service token. |
