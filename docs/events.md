# Homeserver events and calls

What the bridge reads from the homeserver and the calls it makes to it, as ADR 068 asks of every event consumed and every API call. A change that alters one of them updates this page in the same pull request.

## Events consumed

The homeserver pushes its transactions to `PUT /_matrix/app/v1/transactions/{txnId}`. The bridge skips the events its own users sent, the bridge bot's and the ghosts', and acts on two kinds:

| Event | When | Effect |
| --- | --- | --- |
| `m.room.member` with membership `invite`, for the bridge bot | The invite is marked `is_direct` and comes from a user of the bridge's homeserver | Records the direct chat with its user, and joins the room |
| | Otherwise | Leaves the room |
| `m.room.message` with msgtype `m.text` | In a direct chat recorded with its sender | Answers with a notice |

Every other event is counted as ignored. The text of a message stays in memory while its transaction is applied: it is neither stored nor logged.

## Events published

None: the bridge publishes no event on a message broker.

## Calls to the homeserver

The bridge calls the Client-Server API as the bridge bot, with the registration's `as_token`. Every call but the readiness check goes through the homeserver outbox.

| Call | When |
| --- | --- |
| `POST /_matrix/client/v3/rooms/{roomId}/join` | The bridge bot accepts an invite to a direct chat |
| `POST /_matrix/client/v3/rooms/{roomId}/leave` | The bridge bot declines any other invite |
| `PUT /_matrix/client/v3/rooms/{roomId}/send/m.room.message/{txnId}` with msgtype `m.notice` | The bridge bot answers, confirms a link or tells of its limits, with the Matrix transaction id of the outbox entry |
| `GET /_matrix/client/v3/account/whoami` | Each readiness check: the homeserver must accept the bridge's token |
