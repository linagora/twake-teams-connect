# Architecture

The bridge is a side service under [ADR 068](https://github.com/linagora/twake-adr/blob/e0eab7fb96cec04cb04064aba3efaa2ab3cfe923/adrs/adr-068.md) (ADR 0004): Microsoft Teams is its product, reached through the TeamsAdapter port, the brief's adapter. This document records each departure from ADR 068 that the code relies on, and why.

## The homeserver is the platform side

ADR 068's platform side is RabbitMQ, with CloudEvents. The bridge's is the Matrix homeserver, reached through the standard Application Service and Client-Server APIs only: no RabbitMQ, no CloudEvents, nothing specific to Twake Chat. The homeserver gateway, in `src/homeserver/`, takes the place of ADR 068's `src/events/`.

- Inbound, the homeserver pushes its transactions to `PUT /_matrix/app/v1/transactions/{txnId}`. They are inbound HTTP, next to the probes: ADR 068 allows only the probes, the metrics and the product's webhooks. The request carries the `hs_token` of the main registration as a bearer token, or in the `access_token` query parameter for older homeservers. A request without a token gets `401`, one with another token `403`.
- Outbound, the bridge calls the homeserver as its bot through matrix-bot-sdk's `Appservice`, as twake-harness does. Its HTTP listener never starts: Fastify receives the transactions, so that their ids commit with their effects.
- The bridge produces the main registration from its configuration: `npm run registration` prints it, and the homeserver loads it at startup. It owns the bridge bot and the ghosts' namespace, exclusively, and is not rate limited.
- [events.md](events.md) lists the events the bridge consumes and the calls it makes.

The bridge uses Element's fork of the SDK, `@vector-im/matrix-bot-sdk` 0.12. On 2026-12-05, `npm audit --omit=dev` found 8 vulnerabilities in matrix-bot-sdk 0.8.0, the latest release, 2 of them critical, all through its `request` and `request-promise` dependencies; it found none in the fork. The bridge never turns on the SDK's end-to-end encryption: it works in unencrypted rooms only (ADR 0003).

## A transaction applies once

A transaction's id is stored in the same database transaction as everything the transaction changes, as ADR 068's inbox stores a message's id. The insert of the id comes first; when the id is already there, the transaction is a duplicate and answers `200` without any change. A duplicate delivered while the first delivery is still being applied waits on the id's primary key, then finds it.

Handling a transaction only writes to the database: the bridge's own state, and the calls to make to the homeserver, as rows of the homeserver outbox. So a transaction's effects commit, or not, with its id, and no database transaction spans a call to the homeserver.

A transaction that fails gets `500`, and the homeserver delivers it again, holding back the later ones: unlike ADR 068's consumers, the bridge has no dead letter yet. A failure that lasts, such as an event every attempt fails on, stops the bridge's inbound traffic until it is fixed; the transactions metric counts the failures, and each one is logged and reported with its transaction id.

## The homeserver outbox

ADR 068's outbox publishes events to RabbitMQ. The bridge's holds calls to the homeserver: join a room, leave it, send a notice. A relay runs them in id order, holding a Postgres advisory lock so that one replica relays at a time.

- A call can run twice. Joining and leaving are idempotent. A notice is sent with a Matrix transaction id fixed in its outbox row, and the homeserver answers a resend with the event it first created: Synapse keeps an application service's transaction ids in memory for 30 to 60 minutes (read in `synapse/rest/client/transactions.py` of v1.160.0, and checked against that version on 2026-12-05). A resend after that, or after Synapse restarts, sends the notice twice.
- Synapse keys an application service's transaction ids by request path, not by user: a ghost that sent with the bridge bot's transaction id in the same room got the bot's event back (checked on 2026-12-05). A transaction id is therefore unique per call, whoever sends.
- A call that fails for now (no answer, `401`, `408`, `429` or `5xx`) is retried with an exponential backoff of up to one minute, and stops the pass, so that no later call overtakes it: a room's join always comes before its notices. Any other failure marks the call failed, with a warning in the logs.
- The order is one for all rooms, and attempts have no cap: a call that keeps failing for now in one room holds back the calls of every other room. The pending-entries gauge and the retried-calls counter show it. An order per room, with a cap, is due before the outbox carries more than the bridge bot's calls.
- A notice keeps its key in the notice catalogue and its parameters, and is written when it is sent. No message body is stored.
- The catalogue, `src/notices.ts`, sits outside ADR 068's tree: the modules, which write notices, and the relay, which renders them, both depend on it, and it depends on nothing. It holds the command names, which the help lists.

## Probes, shutdown and observability

- Ready means the database answers, the homeserver accepts the bridge's token, and the bridge is not stopping. The TeamsAdapter's health check joins them with the adapter.
- Live turns false when a pass of the outbox relay has run for more than two minutes.
- On `SIGTERM`, readiness turns false, the relay finishes its call in flight, the HTTP server drains, then the metrics server, the database and Sentry close. A deadline forces exit 1.
- Logs carry ids only: transaction, room and outbox entry. Neither a body, a token, an email nor a Matrix user id; an error shows its type and codes, and its causes', never its message, since the homeserver's carry user ids and the database's the parameters of the failed query.
- Sentry gets the errors under the same rule. The SDK collects no request or response body, header, query parameter, user, database data or local variable, and the bridge drops the request, the user, the extra data, the breadcrumbs and the error messages of each event; the error's type and codes go in its context. Each event carries the operation that failed in its fingerprint: Sentry drops an event equal to the one before it, and a database failure looks the same in every operation.

## Settings

`.env.example` describes every setting, with its default, rather than a page under `docs/` as ADR 068 asks: a setting is described in one place, next to the file a deployment copies.

## Tests

The tests follow the two seams of spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) rather than ADR 068's tests next to the code. The black-box suite, in `test/`, starts Postgres and a disposable Synapse in Docker, runs the bridge from its sources as a separate process, and drives it with test Matrix clients or as the homeserver. It asserts only what leaves the bridge, and fails a test when a log line holds a canary string the test registered, or an email address. The TeamsAdapter's contract suite comes with the adapter.

## Dependency audit

CI runs `npm audit --omit=dev`, then `npm audit --audit-level=high`, rather than ADR 068's `npm audit`. On 2026-12-05, drizzle-kit 0.31.11, its latest stable release, pulls esbuild 0.18 through `@esbuild-kit/esm-loader`, which a moderate advisory covers (GHSA-67mh-4wv8-2f99): it concerns esbuild's development server, which drizzle-kit does not start, and drizzle-kit only runs on a developer's machine. CI goes back to `npm audit` once drizzle-kit 1.0 is stable: its release candidate 1.0.0-rc.6 depends on no such loader.
