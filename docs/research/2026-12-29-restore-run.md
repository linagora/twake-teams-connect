# A restore of the platform and its bridge from a backup, 2026-12-29

## 0. How to read this file

- What [#551](https://github.com/linagora/twake-teams-connect/issues/551) asked to try before the pilot: a backup, messages both ways, a restore on another server, and what a person then sees. [deploy.md](../deploy.md#a-restore-from-a-backup) turns it into steps.
- LOCAL marks what this stack showed. The simulator plays Teams and Microsoft, and one Synapse 1.160.0 on SQLite plays the organization's homeserver: this proves the platform and its bridge, and nothing of OVHcloud's restore or of Microsoft Graph.

## 1. What ran

- The platform with one bridge in simulator mode, and one linked guest account. The bridge read Teams again every 20 seconds, where a deployment does it once a day.
- Before the backup, in a first chat: a message from Teams, one from Twake Chat.
- The backup: `pg_dumpall` of the Postgres server, which holds the platform's database, the bridge's and their roles.
- After it: a message from Teams, one from Twake Chat, an edit of the first message in Teams, and a second chat, whose room opened with a message from Teams and one from Twake Chat.
- The restore: that dump in a second, empty Postgres; the platform started again with `DATABASE_URL` and `PLATFORM_DATABASE_ADMIN_URL` on it; the first server removed.
- Then messages both ways in every room. The run was made twice, the second time with the homeserver started again during the restore, as after an incident that reaches it too.

The simulator refuses a refresh token once another replaced it. Microsoft does not: "The Microsoft identity platform doesn't revoke old refresh tokens when used to fetch new access tokens" ([Refresh tokens in the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens), updated 2026-12-10, read 2026-12-29). The simulator kept the old ones for these two runs. A third run let it refuse them.

## 2. What held

- LOCAL: the platform and its bridge started on the second server, with the link. Nothing but the two addresses changed: each bridge's address follows the second one.
- LOCAL: messages crossed both ways in the first chat, and in the second one through its new room.
- LOCAL: nothing came twice in Teams. The edit did not show again in the room.
- LOCAL, with the old token refused: the bridge took the link as broken, and answered the next message in the room that it had not gone to Teams and how to link again.

## 3. What the restore undid

- LOCAL: the message written in Twake Chat after the backup showed a second time in its room, in its author's name.
- LOCAL: the message that came from Teams after the backup showed a second time when the homeserver had started again, and once when it had not: Synapse remembers the bridge's sends for 30 to 60 minutes, and until it stops ([architecture.md](../architecture.md)).
- LOCAL: the bridge no longer knew the room it opened after the backup. The chat opened a second room, with its messages. What the person then wrote in the first one never reached Teams, and nothing told them.

## 4. What the run corrected

LOCAL: with the homeserver started again, the first message written in Twake Chat after the restore never reached Teams, without a notice. The homeserver had given its transaction the id of an earlier one, and the bridge took it as a duplicate. Synapse numbers its transactions from its database: from 1 again at each start on SQLite, and from a sequence on Postgres, which goes back when that database is restored. The bridge now compares the events too, and the same run then passed.

## 5. What this run does not show

- A restore at OVHcloud, whose documentation is the source of its steps in the guide.
- A restore of an organization's homeserver on Postgres, whose sequence is read in Synapse's code.
- Graph's answer to an old refresh token, or to a subscription made after the backup.
- More than one bridge, and more than one link.
