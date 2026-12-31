# Teams messages that a retention rule deletes, 2026-12-31

## 0. How to read this file

- What Microsoft documents of a retention rule that deletes chat messages, what no page says, and the run that looks for it, for [#574](https://github.com/linagora/twake-teams-connect/issues/574).
- DOC marks what a page of Microsoft says, with the date the page was updated; every page was read on 2026-12-31. RUN marks what Graph answered. Times are UTC.

## 1. What the pages say

- DOC: a rule that deletes acts for everyone in the conversation, people of other organizations included, even when their own organization has no rule: the rule of any participant's organization is enough ([Messages unexpectedly deleted by retention policies](https://learn.microsoft.com/en-us/troubleshoot/microsoftteams/teams-im-presence/messages-unexpectedly-deleted-retention-policy), 2026-11-09).
- DOC: a message's age counts from its creation. A rule takes up to seven days to apply, then a timer job takes one to seven days after a message expires; the message then disappears from the Teams clients ([Learn about retention for Microsoft Teams](https://learn.microsoft.com/en-us/purview/retention-policies-teams), 2026-12-08).
- DOC: a system message takes the place of the deleted ones, which nobody can recover ([Teams messages about retention policies](https://support.microsoft.com/en-us/office/teams-messages-about-retention-policies-c151fa2f-1558-4cf9-8e51-854e925b483b), 2026-12-01).
- DOC: with Business Basic, Standard or Premium, F1, F3 or E1, a rule for Teams keeps messages more than thirty days; only E3 and E5 may delete sooner ([Microsoft Purview service description](https://learn.microsoft.com/en-us/office365/servicedescriptions/microsoft-365-service-descriptions/microsoft-365-tenantlevel-services-licensing-guidance/microsoft-purview-service-description), 2026-11-19).
- DOC: the files of a chat are not messages: they follow the rules of OneDrive and SharePoint (same page as the second point).
- DOC: an application that stores Microsoft's data keeps it up to date, and follows the deletions that the APIs show ([Microsoft APIs terms of use](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use), clause 5(b), 2025-10-30).

## 2. What no page says

- Whether Graph notifies such a deletion to a subscription on a user's chats, and with which change type.
- Whether Graph still lists the message, as it lists one that its writer deleted, and what it answers to a read of the message by its id.
- What the system message that takes its place looks like in Graph.

## 3. What a message missing from one account may mean

- DOC: a person may remove the history of a 1:1 for themselves alone: "The other person still sees the chat" ([Hide a chat, remove chat history or leave a chat thread](https://support.microsoft.com/en-us/office/delete-a-chat-thread-in-teams-6d2358d2-8d5b-48d3-b529-c685574f579d), 2026-07-11). No page says what Graph gives that person of the chat afterwards.
- RUN of 2026-12-14 ([the note on what goes beyond plain text](2026-12-07-beyond-plain-text.md), section 10): an account added later to a group reads only what follows its addition.
- So a message that a link no longer reads is no proof that it is gone for everyone: a portal room that followed it could lose, for good, a conversation that the other person still has.

## 4. The run under way

- RUN, 09:22: as a licensed member, `GET /chats/{chat-id}/messages?$top=50` over thirteen chats gave 127 messages, seven of which their writer had deleted earlier in December: Graph lists them still, with an empty body and a `deletedDateTime` equal to their `lastModifiedDateTime`.
- RUN, the same reading: the id of each of the 127 messages is the time of its creation in milliseconds, exactly, as in the Lot 0 run ([feasibility study](../feasibility.md), section 8.4). No page says so.
- RUN, 12:22: a rule for one person's chats, in a test tenant, deletes their messages after 31 days. The commands for Teams chats alone are `New-AppRetentionCompliancePolicy`, with the application `User:TeamsChatUserInteractions`, and `New-AppRetentionComplianceRule`, in a session opened with `-EnableSearchOnlySession` ([retention cmdlets](https://learn.microsoft.com/en-us/purview/retention-cmdlets), 2026-12-30; [Create retention policies](https://learn.microsoft.com/en-us/purview/create-retention-policies), 2026-12-08); `New-RetentionCompliancePolicy` refused the location, at 11:58. The tenant's administrator needed no other role.
- Some of the chats have an account with a link on the development platform, whose portal rooms hold messages of 5 December and after: the bridge's log tells what Graph notifies, with the change type and the message's id, what its daily list of a chat's changes gives, and, from the daily read of each room's oldest message, what Graph answers a guest account for it. A licensed account reads the same messages again once they are due. Chats without the person are the control.
- The first messages are due between 6 and 14 January 2027. This section then takes the results, and the rule is removed.

## 5. What the bridge does meanwhile

- A deletion that Graph notifies goes to the portal room, whether Teams still serves the message, as one that its writer deleted, or no longer does.
- A message that disappears with no notification and no trace in the list of the chat's changes stays in the portal room, and the log names it once it is the room's oldest. What to do of it waits for the run, since section 3 forbids to conclude from the read of one account.
