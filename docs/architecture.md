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

Handling a transaction only writes to the database: the bridge's own state, and the calls to make to the homeserver, as rows of the homeserver outbox. So a transaction's effects commit, or not, with its id, and no database transaction spans a call to the homeserver or to Microsoft. A call to Microsoft that handling leaves, such as deleting the subscription of a link that ends, runs once the transaction commits, without holding the homeserver's answer; if the bridge stops first, it is lost.

A transaction that fails gets `500`, and the homeserver delivers it again, holding back the later ones: unlike ADR 068's consumers, the bridge has no dead letter yet. A failure that lasts, such as an event every attempt fails on, stops the bridge's inbound traffic until it is fixed; the transactions metric counts the failures, and each one is logged and reported with its transaction id.

## The homeserver outbox

ADR 068's outbox publishes events to RabbitMQ. The bridge's holds calls to the homeserver: join a room, leave it, send a notice. A relay runs them in id order, holding a Postgres advisory lock so that one replica relays at a time.

- A call can run twice. Joining and leaving are idempotent. A notice is sent with a Matrix transaction id fixed in its outbox row, and the homeserver answers a resend with the event it first created: Synapse keeps an application service's transaction ids in memory for 30 to 60 minutes (read in `synapse/rest/client/transactions.py` of v1.160.0, and checked against that version on 2026-12-05). A resend after that, or after Synapse restarts, sends the notice twice.
- Synapse keys an application service's transaction ids by request path, not by user: a ghost that sent with the bridge bot's transaction id in the same room got the bot's event back (checked on 2026-12-05). A transaction id is therefore unique per call, whoever sends.
- A call that fails for now (no answer, `401`, `408`, `429` or `5xx`) is retried with an exponential backoff of up to one minute, and stops the pass, so that no later call overtakes it: a room's join always comes before its notices. Any other failure marks the call failed, with a warning in the logs.
- The order is one for all rooms, and attempts have no cap: a call that keeps failing for now in one room holds back the calls of every other room. The pending-entries gauge and the retried-calls counter show it. An order per room, with a cap, is due before the outbox carries more than the bridge bot's calls.
- A notice keeps its key in the notice catalogue and its parameters, and is written when it is sent. A finished call drops its parameters: a sign-in URL or an email address stays in the database only while its notice waits. No message body is stored.
- The catalogue, `src/notices.ts`, sits outside ADR 068's tree: the modules, which write notices, and the relay, which renders them, both depend on it, and it depends on nothing. It holds the command names, which the help lists.

## The TeamsAdapter and the simulator

The TeamsAdapter, in `src/product/port.ts` as ADR 068 places the product port, holds what the bridge asks of Teams. It starts with the sign-in: the address of a tenant's sign-in page for an authorization code request with PKCE, and connect, which redeems the code as a confidential client and reads the account that signed in. Refresh access turns a link's refresh token into an access token and the refresh token that replaces it. Create, renew and delete a subscription act with a link's access token, and so do read a message, which tells a system event apart, and list a chat's members, with their tenant, their display name and the chat's type. List capabilities answers, for a link, which of the operations a link may lack the adapter offers; each operation answers `UNSUPPORTED` when it is lacking, and the subscription operations and read a message, under receive events, are the first. Failures come back typed.

- The health check is the adapter's own, not a link's: readiness depends on it, and one link that breaks must not take the bridge out of service.
- The simulator is ADR 068's in-memory fake, in `src/product/simulator/`, a folder rather than `fake.ts` because it also serves pages. It runs in the bridge's process, the only adapter until the Graph adapter (#19) and the setting that chooses between them. The adapter calls a simulated Microsoft as the Graph adapter will call Microsoft: tenants with their members and guest accounts, a sign-in page that fills in the login hint, a token endpoint that checks the client secret, the redirect URI and the PKCE verifier, and the account each access token reads.
- The simulator's sign-in pages and its control surface answer on a port of their own, `SIMULATOR_PORT`: browsers reach the pages, and tests and developers create accounts, turn the health check off and list the tokens issued. Whoever reaches the control surface can mint accounts: the Compose stack publishes its port on loopback only, and no deployment may expose it.
- A code holds the tenant it was issued for, whichever tenant redeems it, so that the bridge's own check of the tenant is what refuses an account of another tenant. Whether Microsoft refuses such a code first is for the contract suite to find out against Graph.
- The simulator plays Graph's subscriptions as the run met them: it validates both URLs at creation and at each renewal, raises an expiry under 45 minutes to 45 minutes and refuses one beyond three days, and takes each refresh token once, so that a bridge that keeps an old one loses the link. Its control surface posts a notification, with another clientState if asked, sends `reauthorizationRequired` or `subscriptionRemoved`, drops a subscription without telling the bridge, and slows Microsoft's answers down.
- The simulator also plays Teams chats: a 1:1 or a group between its accounts, the system event of its creation, a member's message in HTML, another system event, and a notification Graph repeats. Each message is notified to the subscription of each member of the chat, its writer's included, as in the run (feasibility study, §8.4). Its control surface lists the reads of chats the bridge made, so that tests check it reads only what a notification names.

## Sign-in

The sign-in adds two routes that browsers reach, next to the transactions and the probes: ADR 068's inbound HTTP has no browser. `GET /signin/{token}` opens a sign-in, and `GET /signin/callback`, the redirect URI of the app registration, makes the link. Both answer pages in French that no cache keeps and that send no referrer, since a sign-in URL's token is in their address.

- A sign-in URL outlives the state of each visit. The bridge bot sends it once, in a message the user may open hours later (#37), and again after a broken link (#10); one that expired within minutes would send the user back to the bot each time. The URL grants nothing by itself: only a sign-in that passes the callback's check makes a link, and its tenant's link ends its use. So the URL's token, bound to a Matrix account and a tenant, keeps opening sign-ins until that tenant is linked, then says so.
- Each visit gets its own state, single use, bound to the URL's account and tenant, which expires after `SIGN_IN_TIMEOUT_SECONDS` (ten minutes by default), with a PKCE verifier of its own. A replayed or late callback is refused, and the user opens the URL again.
- The callback links the account only if its tenant is the URL's and its email address the allowlist entry's. Another account's tokens are dropped, and an internal user has at most one link per tenant.
- The store keeps a SHA-256 hash of each URL token and each state, never the token or the state. The PKCE verifier and the refresh token are sealed with AES-256-GCM under `TOKEN_ENCRYPTION_KEY`, with the key's fingerprint as its id, and authenticated with what they belong to, so a sealed value opens only in its own row. Access tokens are never stored.
- A route that fails is logged and reported like a transaction, with the request's id, and its page says so: Fastify's own answer would show the error's message.

## Change notifications

Each link keeps one change notification subscription to its account's chat messages, without resource data (ADR 0005). Graph posts the notifications and the subscription's lifecycle events over public HTTPS, to `POST /graph/notifications` and `POST /graph/lifecycle` under `PUBLIC_URL`: inbound HTTP from Microsoft, the product's webhooks that ADR 068 allows.

- Graph validates both URLs whenever it creates or renews a subscription: each answers the decoded `validationToken` as plain text.
- Graph signs nothing it posts here. Each notification and lifecycle event carries its subscription's `clientState`, which stands in for the signature ADR 068 checks (feasibility study, §4.4, inference): a random value per subscription, sealed in the store like a refresh token, and compared in constant time. What an unknown subscription sent, or what carries another `clientState`, is dropped with its ids in the logs, counted as rejected, and still answered `202`, so that Graph does not post it again.
- The rest is stored in the inbox, as ADR 068's inbox stores a message, then answered `202`. Neither endpoint calls the TeamsAdapter, so Graph gets its answer within its three seconds.
- The subscription manager is a worker like the outbox relay, under an advisory lock of its own. The transaction that makes a link adds its subscription, pending; the manager creates it at Graph for `SUBSCRIPTION_LIFETIME_SECONDS` (a day by default), then every `SUBSCRIPTION_RENEWAL_SECONDS` (45 minutes) refreshes the link's token and renews it. It stores each new refresh token before the access token serves, since Entra replaces it on every use. A `reauthorizationRequired` makes the renewal due at once; a `subscriptionRemoved`, or a renewal Graph answers `404`, makes it create a new one, with a new `clientState`. A failure is tried again with a backoff, at least once per renewal interval. A link whose adapter answers `UNSUPPORTED` keeps no subscription: the bridge bot tells the user once, in the direct chat where it confirmed the link, which the link keeps, and `status` shows it.
- `unlink` deletes the link, with its sealed refresh token, in the transaction that applies it: the store keeps no token of an ended link. Once that transaction commits, the bridge refreshes the token it read, in memory only, deletes the subscription at Graph, and drops the new refresh token. A subscription it cannot delete expires on its own, within `SUBSCRIPTION_LIFETIME_SECONDS`, and the endpoint drops what it sends meanwhile.
- Unlink and the subscription manager both take the link's row lock before they read or write its token or its subscription. A renewal that finds the link ended deletes what it holds at Graph, with the access token in hand.
- [microsoft-events.md](microsoft-events.md) lists what Microsoft posts to the bridge and the calls the bridge makes to it.

## Probes, shutdown and observability

- Ready means the database answers, the homeserver accepts the bridge's token, the TeamsAdapter passes its health check, and the bridge is not stopping.
- Live turns false when a pass of the outbox relay or of the subscription manager has run for longer than `WORKER_STUCK_SECONDS` (two minutes by default).
- On `SIGTERM`, readiness turns false, the relay and the subscription manager finish their pass in flight, the HTTP server drains, then the metrics server, the database and Sentry close. A deadline forces exit 1.
- Logs carry ids only: transaction, room, outbox entry, tenant, link and subscription. Neither a body, a token, a `clientState`, a validation token, an email nor a Matrix user id; an error shows its type and codes, and its causes', never its message, since the homeserver's carry user ids and the database's the parameters of the failed query.
- Sentry gets the errors under the same rule. The SDK collects no request or response body, header, query parameter, user, database data or local variable, and the bridge drops the request, the user, the extra data, the breadcrumbs and the error messages of each event; the error's type and codes go in its context. Each event carries the operation that failed in its fingerprint: Sentry drops an event equal to the one before it, and a database failure looks the same in every operation.

## Settings

`.env.example` describes every setting, with its default, rather than a page under `docs/` as ADR 068 asks: a setting is described in one place, next to the file a deployment copies.

## Tests

The tests follow the two seams of spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) rather than ADR 068's tests next to the code. The black-box suite, in `test/`, starts Postgres and a disposable Synapse in Docker, runs the bridge from its sources as a separate process, and drives it with test Matrix clients or as the homeserver. It asserts only what leaves the bridge, and fails a test when a log line holds a canary string the test registered, or an email address. The sign-in's URL tokens, states, codes and tokens are canaries too, and so are the subscriptions' `clientState` values and Graph's validation tokens; tests check that a dump of the database holds none of them.

The TeamsAdapter's contract suite, in `test/contract/`, runs against the port in the test's process. `describeTeamsAdapterContract` takes a target: the adapter, the same adapter with a wrong client secret, a licensed account, a guest account and, when the target has one, an account whose links lack receive events, a receiver that answers the validation of a subscription's URLs, with a URL that fails it, and a way to sign in on the page an authorization URL opens. CI runs it against the simulator; a target for Graph runs it by hand (#19).

## Dependency audit

CI runs `npm audit --omit=dev`, then `npm audit --audit-level=high`, rather than ADR 068's `npm audit`. On 2026-12-05, drizzle-kit 0.31.11, its latest stable release, pulls esbuild 0.18 through `@esbuild-kit/esm-loader`, which a moderate advisory covers (GHSA-67mh-4wv8-2f99): it concerns esbuild's development server, which drizzle-kit does not start, and drizzle-kit only runs on a developer's machine. CI goes back to `npm audit` once drizzle-kit 1.0 is stable: its release candidate 1.0.0-rc.6 depends on no such loader.
