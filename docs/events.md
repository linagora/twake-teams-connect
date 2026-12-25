# Homeserver events and calls

What the bridge reads from the homeserver and the calls it makes to it, as ADR 068 asks of every event consumed and every API call. A change that alters one of them updates this page in the same pull request.

## Events consumed

The homeserver pushes its transactions to `PUT /_matrix/app/v1/transactions/{txnId}`. The bridge skips the events its own users sent, the bridge bot's and the ghosts', and acts on these:

| Event | When | Effect |
| --- | --- | --- |
| `m.room.member` with membership `invite`, for the bridge bot | The bridge is being removed (#318) | Leaves the room, and the bot takes no command: no chat comes after the removal |
| | The invite is marked `is_direct` and comes from a user of the bridge's homeserver | Records the direct chat with its user, and joins the room |
| | Otherwise | Leaves the room |
| `m.room.member` with membership `invite`, for anyone else | Into a 1:1's portal room, or one found encrypted (#12) | Queues the invite's revocation, then a notice of the bridge bot in the room that says why |
| | Into a group's portal room, of a ghost or of an internal user with a link, sent by an internal user with a link (#15) | Queues the addition of that person to the Teams chat, which the member change worker makes through the sender's link |
| | Into a group's portal room, of anyone else, or sent by an internal user without a link (#15) | Queues the invite's revocation, then a notice of the bridge bot in the room, to the sender, that says why |
| `m.room.member` with membership `leave`, sent by someone else than the member | In a group's portal room, of a ghost or of an internal user with a link, sent by an internal user with a link (#15) | Queues the removal of that person from the Teams chat, which the member change worker makes through the sender's link; any other is left alone |
| `m.room.member` with membership `invite`, for a ghost | Into a room the bridge did not create, a direct chat included (#12) | Queues the ghost's decline, then, when the inviter has a direct chat with the bridge bot, a notice in the latest one that points to the chat command |
| `m.room.encryption` with an empty state key | In a portal room (#12) | Records the room as encrypted, after which nothing of the chat crosses, and queues a notice of the bridge bot in the room that says so |
| `m.room.message` with msgtype `m.text` | In a direct chat recorded with its sender | Answers with a notice; `chat <email>` may store a chat request instead, which the chat request worker answers |
| `m.room.message` with msgtype `m.text`, `m.emote`, `m.image`, `m.file`, `m.video` or `m.audio` | In a portal room | Queues it for its Teams chat, keyed by its event id |
| `m.reaction` with an `m.annotation` | In a portal room | Queues it for its Teams chat, as a reaction, with the event it annotates |
| `m.room.redaction` | In a portal room, of a reaction the queue holds | Queues it, as the taking back of that reaction, after it in the chat's order; `redacts` is read from the content, or from the top of the event before room version 11 |
| | Of an event of the same room that has a file URL | Deletes the file URL, which answers the `404` page from then on |
| | Of a message the queue sent, is sending, or whose send Teams did not confirm | Queues a notice of the bridge bot in reply to the message: the Teams members still see it |
| `m.room.message` with an `m.replace` relation | In a portal room, editing a message the queue holds, unless its send failed | Queues a notice of the bridge bot in reply to the edited message: Teams shows it as it was sent |
| `m.room.message` with msgtype `m.location`, or an `m.sticker`, `m.poll.start` or `org.matrix.msc3381.poll.start` event | In a portal room | Queues a notice of the bridge bot in reply to it: it was not sent to Teams |

Every other event is counted as ignored. The event of a portal room recorded as encrypted is not queued (#12). The text of a message stays in memory while its transaction is applied, and while the send queue sends it: it is neither stored nor logged.

## Events published

None: the bridge publishes no event on a message broker.

## Calls to the homeserver

The bridge calls the Client-Server API with the registration's `as_token`, as the bridge bot or as a ghost, but for the logout of the bot's own session, which it opens to ask a person's language (#352). The bridge bot's calls, but the readiness check's, those that create a group's portal room, make it follow the chat's members and name it after the chat's topic, which the inbox worker makes itself under the notification or the message that brings them, and the chat request worker under the `chat` command that names several addresses (#18), and the first message worker's reads of a profile and its creations of a direct chat (#37), go through the homeserver outbox. So do the revocation of an invite into a portal room, which the room's creator makes, a ghost's decline of an invite into another room (#12), and the leave of each ghost of a portal room once its bridge is removed (#318).

| Call | When |
| --- | --- |
| `POST /_matrix/client/v3/rooms/{roomId}/join` | The bridge bot accepts an invite to a direct chat |
| `POST /_matrix/client/v3/rooms/{roomId}/leave` | The bridge bot declines any other invite; a bridge that starts as being removed (#318) has it leave each of its direct chats and each portal room, after its notice there |
| `POST /_matrix/client/v3/createRoom` with the `private_chat` preset, the chat's name as `name`, its linked internal users and the ghosts of its other members invited, and the portal room's topic, power levels and initial state, as a 1:1's below | The first message relayed from a Teams group chat, the opening of its recent history after a link (#14), or a `chat` command that names several addresses, once Teams opened the chat, when one of its members has no link (#18, #429) |
| `GET /_matrix/client/v3/rooms/{roomId}/state` | An invite into a portal room that the bridge did not send: the room's creator, and whether the invitee is still invited or in the room (#12) |
| `POST /_matrix/client/v3/rooms/{roomId}/kick` with the invitee, as the room's creator: its ghost in a 1:1, the bridge bot in a group's room | Right after, while the invitee is still invited or in the room; the bridge bot's notice in the room follows |
| `POST /_matrix/client/v3/rooms/{roomId}/leave`, as the ghost | A ghost declines an invite into a room the bridge did not create (#12); the bridge bot's notice in the inviter's latest direct chat with it follows, even when the homeserver refuses the decline. A bridge that starts as being removed has each ghost of a portal room, joined or invited, leave it (#318) |
| `GET /_matrix/client/v3/rooms/{roomId}/members` | A group's portal room follows the chat's members: after a system event that reports members added or removed, and with a message that brings someone the process did not make the room hold (#16). A bridge that starts as being removed reads each portal room's members, as the bridge bot, to have its ghosts leave it (#318) |
| `POST /_matrix/client/v3/rooms/{roomId}/invite` | Right after, for the ghost of a Teams user without a link the room does not hold, which then joins, and for a linked internal user it does not hold |
| `POST /_matrix/client/v3/rooms/{roomId}/kick` | Right after, for an internal user the room holds whose Teams account the chat no longer lists |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.power_levels`, then `PUT` of the same event | A group's portal room opens, and each time it follows the chat's members: the bridge bot gives the linked internal users the power level 50, which lets them invite and remove people, and keeps the rest at 100; the `PUT` goes only when the levels differ (#15) |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.name`, then `PUT` of the same event with the new name, as the bridge bot | A system event reports a group chat's topic changed, or taken away: the room takes the topic as its name, or the name its creation gives, and the `PUT` goes only when the name differs. A room without a name event answers the read `M_NOT_FOUND`, "The room has no state with the given type or key", and counts as one without a name (Matrix specification, matrix-org/matrix-spec main, read 2026-12-24; #403) |
| `GET /_matrix/client/v3/profile/{userId}` | A pass of the first message worker, when the bridge starts and every `MATRIX_ACCOUNT_LOOKUP_SECONDS`, for each allowlisted user with a tenant to offer and no direct chat with the bridge bot: `404` means their Matrix account does not exist yet (#37) |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.encryption/`, as the bridge bot | The same pass, for each allowlisted user with a tenant to offer and a direct chat with the bridge bot, in their latest one: `M_NOT_FOUND` means it is not encrypted, and the bot writes there; an encrypted one gets another chat (#37) |
| `POST /_matrix/client/v3/createRoom` with the `private_chat` preset, `is_direct` and the user invited | Right after the profile read, once their Matrix account exists, or after the encryption read of an encrypted latest chat: the direct chat where the bridge bot writes first, then confirms their links. Unencrypted, since the bot creates it with no encryption event (#37) |
| `PUT /_matrix/client/v3/rooms/{roomId}/send/m.room.message/{txnId}` with msgtype `m.notice` | The bridge bot answers, writes first to an allowlisted user or tells them of a tenant added to their entry (#37), confirms a link, tells of its limits or points a licensed account's portal room to a guest account's (#40), or, once its bridge is removed, tells each person it has a direct chat with so, and each portal room that it no longer crosses (#318), with the Matrix transaction id of the outbox entry |
| `GET /_matrix/client/v3/account/whoami` | Each readiness check: the homeserver must accept the bridge's token |
| `POST /_matrix/client/v3/register` with type `m.login.application_service`, `inhibit_login` and the bridge bot's localpart | The readiness checks, until the homeserver has accepted it once; `M_USER_IN_USE` means the bot exists |
| `GET /.well-known/matrix/client`, with no token | A person's language is asked for (setting `PERSON_LANGUAGES_FROM_TWAKE_CHAT`, #352): its `t.server.base_url` is the address of the organization's Twake Chat server, and its `app.twake.chat.common_settings.enabled` says whether that server keeps a copy of the languages, which only the common settings of Twake Workplace write. The bridge keeps both for an hour, or until a lookup fails to reach the server, and asks nobody where the common settings are off or the entry is missing |
| `POST /_matrix/client/v3/login` with type `m.login.application_service`, the bridge bot's localpart and the device id `twake-teams-connect`, with the registration's `as_token` | The first lookup of a person's language, and the next after the Twake Chat server answered `401`: the bot's own session, which is the only credential that server gets. The homeserver keeps one device for it, whatever the number of sign-ins |
| `POST /_matrix/client/v3/logout`, with the bot's session | The bridge stops, once it signed the bot in: it waits two seconds at most |

The inbox worker, the send queue and the chat request worker make the ghosts' calls themselves, with the ghost's id in the `user_id` query parameter, but for the registration:

| Call | When |
| --- | --- |
| `POST /_matrix/client/v3/register` with type `m.login.application_service` and `inhibit_login` | A Teams user's message is relayed, or a chat request opens a chat with them, for the first time since the bridge started; `M_USER_IN_USE` means the ghost exists |
| `PUT /_matrix/client/v3/profile/{ghostId}/displayname` | Right after, with the Teams display name followed by "(Teams)". A homeserver may refuse it for good: the ghost keeps its localpart, and the relay goes on |
| `POST /_matrix/client/v3/createRoom` with the `private_chat` preset, `is_direct`, the ghost's display name as `name` and the linked internal user invited. Since #12, also the topic, a power level override that leaves invites to the creator, and an initial state: the `invite` join rule, the `invited` history visibility, and the bridge information of MSC2346 under `m.bridge` and `uk.half-shot.bridge` | The first message relayed from a 1:1 Teams chat, or the chat request that opens it, whichever comes first |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.encryption/`, as the room's creator: its ghost in a 1:1, the bridge bot in a group's room | Before a portal room's opening notice: `M_NOT_FOUND` means the room is not encrypted. An encrypted room is recorded as such, gets neither the opening notice nor the history, and gets the bridge bot's notice that says why (#12) |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.member/{ghostId}` | The first message a process relays into a portal room, or the first chat request it answers with it, under a given display name, and the next one after a transient failure: the ghost's member event in that room |
| `PUT /_matrix/client/v3/rooms/{roomId}/state/m.room.member/{ghostId}` with the member event's content, its membership included, and the ghost's display name | Right after, when the member event shows another name. A failure is logged, and the relay goes on |
| `POST /_matrix/client/v3/rooms/{roomId}/leave` | A ghost leaves a group's portal room whose chat no longer holds its Teams user, as the room follows the chat's members |
| `PUT /_matrix/client/v3/rooms/{roomId}/send/m.room.message/{txnId}` with msgtype `m.text` | Each relayed message, as plain text, with a Matrix transaction id derived from the Teams chat and message |
| The same sends, and the bridge bot's notices about a message, with `?ts={created}` | A message of the history a portal room opens with, its events carrying its Teams creation time as their `origin_server_ts` |
| `GET /_matrix/client/v1/media/config`, as the bridge bot | A Teams message attaches files the bridge has not handled yet: their reads stop at its `m.upload.size`, 50 MiB when it names none, and at 100 MiB. While the homeserver does not answer, the message waits |
| `PUT /_matrix/client/v3/rooms/{roomId}/send/m.reaction/{txnId}` with an `m.annotation` of the message's event and the emoji as key | A Teams user's reaction the portal room does not show yet, by the ghost of the user who reacted, with a transaction id derived from the Teams chat and message, the user, the key and when Teams says it was set |
| `GET /_matrix/client/v1/rooms/{roomId}/relations/{eventId}/m.annotation/m.reaction` | The homeserver refused that reaction as `M_DUPLICATE_ANNOTATION`: the ghost's reaction with the key is found among the event's annotations |
| `PUT /_matrix/client/v3/rooms/{roomId}/redact/{eventId}/{txnId}` | A reaction the portal room shows that Teams no longer lists, by the ghost that set it, or in the internal user's name for a linked internal user's (below) |
| `GET /_matrix/client/v3/rooms/{roomId}/event/{eventId}` | The send queue sends a queued message or reaction: it reads the event again, as the ghost of the chat's other member, who is in the portal room, or as the bridge bot in a group's; once more after it saved a file URL for it, to delete the URL if the event was redacted meanwhile |
| `GET /_matrix/client/v1/media/download/{serverName}/{mediaId}` | The send queue sends an image of a portal room's event, read up to 3 MB; a file URL opens, its media streamed to the reader. A `404` or `410` ends the file URL's opening with the `404` page, any other failure with the `503` page |

The sign-in pages, the inbox worker and the chat request worker make these calls about an internal user's own account (#7). The first, with the main registration's token, as a ghost or the bridge bot; the others with the double-puppeting registration's `as_token`, in the internal user's name, given in `user_id`, but for the reads of the last row, which any of the three may make:

| Call | When |
| --- | --- |
| `GET /_matrix/client/v3/rooms/{roomId}/state/m.room.member/{userId}`, as the room's ghost in a 1:1, as the bridge bot in a group's room | Before anything is posted in a portal room, once per process for each of its linked internal users, and again after the bot invited one there |
| `GET /_matrix/client/v3/account/whoami` | An internal user opens a sign-in URL: the sign-in opens only if the homeserver answers for that user |
| `GET /_matrix/client/v3/user/{userId}/account_data/m.direct`, then `PUT` of the list with the room added under its ghost | The membership read shows an invite to a 1:1's portal room that the list does not hold yet |
| `POST /_matrix/client/v3/rooms/{roomId}/join` | The membership read shows an invite, in a 1:1's room after the list holds it |
| `POST /_matrix/media/v3/upload`, then `PUT /_matrix/client/v3/rooms/{roomId}/send/m.room.message/{txnId}`, with `?ts={created}` in a room's history | A message a linked internal user wrote in Teams, its images and its files, as a ghost's would go, with `com.linagora.twake_teams_connect.double_puppet: true` in each event's content |
| `PUT /_matrix/client/v3/rooms/{roomId}/send/m.room.message/{txnId}` with an `m.replace` relation, `PUT /_matrix/client/v3/rooms/{roomId}/send/m.reaction/{txnId}` and `PUT /_matrix/client/v3/rooms/{roomId}/redact/{eventId}/{txnId}` | A linked internal user's edit of their message in Teams, a reaction they add there, and the redaction of the events of a message they deleted there and of a reaction they took back, each in their name and with the same marker in its content. An event their ghost posted before they linked is redacted by that ghost, with the main registration's token |
| `GET /_matrix/client/v3/rooms/{roomId}/event/{eventId}` and `GET /_matrix/client/v1/rooms/{roomId}/relations/{eventId}/m.replace` | Before such a change, to tell who sent the event, and to find the replacements of a deleted message's text: as the bridge bot in a group's room, as the ghost that created a 1:1's room, and in the internal user's name in a 1:1 whose room names none |

## Calls to the Twake Chat server

Where the setting `PERSON_LANGUAGES_FROM_TWAKE_CHAT` is on (#352), which the platform does for the bridges it runs, the homeserver outbox's relay asks the organization's Twake Chat server for a person's language each time it sends them a notice. The server's address is the homeserver's well-known above, over HTTPS, or over HTTP on the machine itself: the bridge shows any other address no credential and sends it nothing. It asks only where the well-known says the common settings are on, since the server answers a language only then. The bridge never sends the server the application service's token, which lets it act as any of its ghosts: the bot's session above is its only credential, and the call follows no redirect.

| Call | When |
| --- | --- |
| `GET /_twake/v1/user_info/{userId}`, with the bot's session as the bearer token | A notice that speaks to a person is sent: the tag in `language` is the one they chose in the common settings of Twake Workplace, read as one of the seven languages, or as another, which the bridge has no texts in and answers in its own language, whatever they read before. An answer with no usable `language`, which is none, null, empty or not a text, and a `404`, which says the server has no profile for that person, name no language and leave what the bridge last knew for them. A failure, a timeout of two seconds or any other status leaves the language unknown the same way, and the bridge leaves the server alone for `PERSON_LANGUAGE_PAUSE_SECONDS` |

## The notification service

The notification service is no application service: the homeserver pushes to it as to any push gateway, through the HTTP pusher each paired session of the Twake Chat tab sets (spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)). Synapse sends one push per pusher, at `POST /_matrix/push/v1/notify`, for each event the Teams colleague's push rules say notifies them, and a badge, which names no event, when a read receipt changes their count of unread rooms (Synapse v1.160.0, read 2026-12-17). Its default rules push a message of a 1:1 or of a group, in the clear or encrypted, by its type, and no sticker in the clear: only a rule of the Teams colleague's own pushes one. They push an invitation to its invitee, and tell them that they are its target. They push no event to its own sender, no edit, in the clear or encrypted, since an encrypting client keeps an edit's relation in the clear, no reaction, which Twake Chat's SDK sends in the clear even in an encrypted chat, and no deletion. A rule of the Teams colleague's on a chat's id turns its notifications off, mentions included; a rule on the chat lets only their mentions notify, and is the one Twake Chat's mute sets (Matrix Dart SDK 13.0.0, and Twake Chat's client at `b4704b5`, read 2026-12-17), so that a mention in a chat muted in Twake Chat gives an activity notification (docs/decisions.md, 2026-12-17).

| Push | When | Effect |
| --- | --- | --- |
| Of a new message, an `m.room.message`, `m.sticker` or `m.room.encrypted` event, or of the Teams colleague's invitation, an `m.room.member` event whose membership is `invite` and whose target they are, with its room and the display name of who sent it | Its pushkey is a pairing's | Stores, in the commit that answers it, an activity notification for the pairing's Teams user, keyed by that user and the event, and answers `200` with `{"rejected": []}`; the send worker sends it (#193, #194). The same event for the same Teams user is stored once, through any of their pairings, until the purge deletes it, three days after its push by default once it has an outcome (#195) |
| A badge | Its pushkey is a pairing's | Answers `200` with `{"rejected": []}`, and counts it as a badge |
| Of another event, such as a call or another user's invitation | Its pushkey is a pairing's | Answers `200` with `{"rejected": []}`, and counts it ignored |
| Any | Its pushkey is no pairing's, as once Graph answered `404` for the Teams user and the service ended their pairings (#196) | Answers `200` with the pushkey in `rejected`, on which the homeserver drops the pusher |

A push the database fails to store gets `503` and nothing else, and the homeserver pushes it again, with a backoff; a body that is not a push, not JSON, too long or of another type, gets `400` and nothing else. The service reads of a push the event's id, room and type, for a member event its membership and whether the Teams colleague is its target, the display name of who sent it and each pushkey, never the message's content; it keeps that name, with the room's id, only until the activity notification's outcome.

| Call | When |
| --- | --- |
| `GET /_matrix/federation/v1/openid/userinfo`, with the OpenID token as `access_token`, at `HOMESERVER_URL` | A request to pair: whose the token is (#192) |
