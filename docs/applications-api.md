# The platform's API for Twake Pro and the Twake dashboard

Twake Pro and the Twake dashboard read the platform through two prefixes of its internal listener, each with a token of its own (ADR 0012, spec #326). This file tells their developers how to call it: each route with its method, its parameters, the sample of its answer and its refusals. Later tickets of #326 add the changes and their routes here.

Each answer has a sample file in [applications-api-samples/](applications-api-samples/): `{ "status": ..., "body": ... }`, with invented people and organizations and nothing that changes from one run to the next. The platform's test suite compares each real answer with its sample and fails on a difference, so that a route's answer and its sample change in the same pull request. Use the samples as the fixtures of a screen's own tests.

## Reaching the platform

Both applications call the platform's internal listener, `INTERNAL_PORT` (8081 by default), from inside the cluster: the platform's Service, `http://<release>-platform.<namespace>.svc:8081`. The public listener serves none of this.

| Application | Prefix | Token setting | What it reaches |
| --- | --- | --- | --- |
| The Twake dashboard | `/dashboard` | `PLATFORM_DASHBOARD_TOKEN` | Every organization: the list of them with their bridges, and one organization; the trace of the platform's changes |
| Twake Pro | `/twake-pro` | `PLATFORM_TWAKE_PRO_TOKEN` | One organization, for a person the directory lists as its owner or admin |

A prefix is served only when its token is set. A token is at least 32 characters, differs from the other application's and from `PLATFORM_ADMIN_TOKEN`, and the platform does not start otherwise. Neither prefix collides with `/api`, the admin API of the command line, or with `/bridges/`, the bridges' own paths.

Every call carries `Authorization: Bearer <token>`, the token of the prefix it calls. Any other token, the other application's and the command line's included, and no token at all, get 401, on every path under the prefix, those that do not exist too. The only answers that come before the token is read are the router's own, in [the refusals](#the-refusals).

Twake Pro's calls carry one more header, `x-actor`: the address of the person who acts, URL-encoded (`encodeURIComponent`). The platform lets the call read an organization only for a person the Workplace directory lists as owner or admin of it. The directory's answer is kept for a few minutes (`LDAP_REST_CACHE_SECONDS`, at most 300), so that a person who stops administering an organization may read it for that long. The Twake dashboard sends none, and the platform ignores it there.

An answer is JSON, with `cache-control: no-store`. A refusal is `{ "error": "<words>" }` and holds nothing else of the platform's. The platform logs the ids of a call and the application's name, never an address, a token or an answer.

## The Twake dashboard

Every route answers for any organization, and needs no `x-actor`.

### `GET /dashboard/organizations`

The organizations that the chat control plane deploys, each with its bridge if it has one, and the bridges whose organization the control plane no longer deploys, which have no domain and no deployment. Ordered by domain, then by id. A deleted bridge is not listed. It has no parameters.

Answer: [dashboard-organizations.json](applications-api-samples/dashboard-organizations.json), which holds a bridge that runs with its home and a partner tenant (`acme`), one that waits for its home tenant (`globex`), one being deleted (`hooli`), one that failed at a step of its creation (`initech`), a bridge whose organization is no longer deployed (`soylent`) and an organization without a bridge (`umbrella`).

Refusals: 502 `control plane unavailable` when the control plane does not answer, as the console's list says it, with no organization listed. [401](applications-api-samples/refusal-unauthorized.json), [502](applications-api-samples/refusal-control-plane-unavailable.json).

### `GET /dashboard/organizations/{organizationId}`

One organization: what the list says of it, the values a bridge would be created with, and whether the control plane answered. `organizationId` is the organization's id.

Answers, by case:

- A bridge that runs: [dashboard-organization-running.json](applications-api-samples/dashboard-organization-running.json).
- A bridge that waits for its home tenant: [dashboard-organization-waiting.json](applications-api-samples/dashboard-organization-waiting.json).
- A bridge that failed at a step of its creation, with the values it was asked with, which a new creation resumes: [dashboard-organization-failed.json](applications-api-samples/dashboard-organization-failed.json).
- A bridge being deleted: [dashboard-organization-deleting.json](applications-api-samples/dashboard-organization-deleting.json).
- An organization without a bridge, with the values a creation is proposed with: [dashboard-organization-without-bridge.json](applications-api-samples/dashboard-organization-without-bridge.json).
- A bridge whose organization the control plane no longer deploys: [dashboard-organization-not-deployed.json](applications-api-samples/dashboard-organization-not-deployed.json).
- The control plane does not answer: the bridge is still told, and `domain`, `deployment` and `proposal` are null, which come from the control plane. `controlPlane` is then `unavailable`: [dashboard-organization-control-plane-unavailable.json](applications-api-samples/dashboard-organization-control-plane-unavailable.json).

Refusals: 404 `not found` for an organization that is neither deployed nor has a bridge, and for an id that cannot be an organization's; 502 `control plane unavailable` for an organization without a bridge when the control plane does not answer, since the platform cannot tell whether it exists. [401](applications-api-samples/refusal-unauthorized.json), [404](applications-api-samples/refusal-not-found.json), [502](applications-api-samples/refusal-control-plane-unavailable.json).

### `GET /dashboard/trace`

The platform's trace: one record for each change made through its admin API, its command line, its console, Twake Pro or the Twake dashboard, newest first, a page at a time. The platform keeps a record for twelve months, and erases it within a day after that. A record tells its author, its organization (null for a change that names none), its action, what the change touched, how it ended and, for a failure, the step it stopped at and why. A target is a bridge, a tenant, a Matrix account or a connection URL, each by its id and never by its URL, with what the change did to it, or null when the change only names it.

An author is the person's `address`, in lowercase, or null for the command line; the `application` the change came through; and the `role` the person acted in, which their organization's scope let the call in with and which nothing changes afterwards. Both are null for a record written before the platform kept them.

| Parameter | Meaning |
| --- | --- |
| `organization` | Only this organization's records, by its id. |
| `person` | Only this person's, by their address, whatever its capitals, or `command-line` for the command line's. |
| `action` | Only this action's, in the words below. |
| `outcome` | Only this outcome's, in the words below. |
| `from` | Only the records from this instant, which is in the period. |
| `to` | Only the records before this instant, which is not in the period. |
| `before` | The `next` of the page before. |
| `limit` | The records of a page, 1 to 200. 50 by default. |

`from` and `to` are instants in ISO 8601 with their offset, so that a screen can offer days in its reader's time zone: `2026-12-21T00:00:00+01:00`, or `2026-12-20T23:00Z`. The offset is `Z` or `+hh:mm` (or `-hh:mm`), the seconds may be left out, and a text with no offset, or with an offset that is told otherwise, such as `+0100`, is refused. The filters narrow one another: a record is kept when each filter that is given keeps it, from one page to the next. A period that ends before it starts holds no record. `next` is null on the last page, and else it is the `before` of the page that follows it, with the same filters.

Answer: [dashboard-trace.json](applications-api-samples/dashboard-trace.json), the first page of a trace read with `limit=6`: a change of the command line, a platform admin's through the console and through the Twake dashboard, which failed at a step, and an organization admin's through Twake Pro, one of which the platform refused.

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a parameter that is none of these, a parameter given twice, a value that is none of the words of its parameter and an instant that is not told as above. It says nothing of the query. [401](applications-api-samples/refusal-unauthorized.json).

### `GET /dashboard/trace/people`

The people who made a change of the trace, for a screen to offer in its filter by person: their addresses in lowercase, each once, in the order of their characters, and whether the command line made one, which has no address to offer. It has no parameter.

Answer: [dashboard-trace-people.json](applications-api-samples/dashboard-trace-people.json).

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a parameter. [401](applications-api-samples/refusal-unauthorized.json).

## Twake Pro

Every call needs `x-actor`, and every route is under `/twake-pro/organizations/{organizationId}`. Twake Pro reads one organization at a time and has no list of them: it knows the organization it is on.

An organization the person may not open, one that does not exist and one whose id cannot be an organization's all get the same 403 `forbidden`, so that the answer does not tell which ones exist. When the directory does not answer, nobody gains access: a person it has not listed within its cache gets 503 `unavailable`, and one it listed within that time gets what that answer gave them until it ends. A platform without a directory credential refuses everyone with 403. A path under the prefix that is no route gets 404 `not found`, once the token and `x-actor` are right and, under an organization, once the person may open it.

Refusals of every route: [401](applications-api-samples/refusal-unauthorized.json), [400 `actor required`](applications-api-samples/refusal-actor-required.json) when `x-actor` is missing, cannot be decoded or is no address, [403](applications-api-samples/refusal-forbidden.json), [503](applications-api-samples/refusal-directory-unavailable.json).

### `GET /twake-pro/organizations/{organizationId}`

The organization as the directory names it, with its bridge's state and its tenants. The list of the organization's admins is not here.

Answers, by case:

- [twake-pro-organization-running.json](applications-api-samples/twake-pro-organization-running.json)
- [twake-pro-organization-waiting.json](applications-api-samples/twake-pro-organization-waiting.json)
- A bridge whose creation failed is `creating`: [twake-pro-organization-failed.json](applications-api-samples/twake-pro-organization-failed.json). The step is in the tenants' answer.
- [twake-pro-organization-deleting.json](applications-api-samples/twake-pro-organization-deleting.json)
- An organization without a bridge has `bridge` null: [twake-pro-organization-without-bridge.json](applications-api-samples/twake-pro-organization-without-bridge.json).

### `GET /twake-pro/organizations/{organizationId}/tenants`

The bridge's state and the step of its creation that failed last, the tenants it holds, and the connection URLs not used yet, each by its id and never by its URL, which only the answer that makes it holds. A connection that failed says why, in the words below. `appId` is the LINAGORA app's id, which a partner tenant's script takes as its `-AppId`.

Answers, by case:

- [twake-pro-tenants-running.json](applications-api-samples/twake-pro-tenants-running.json), with two partner connections, one of which failed.
- [twake-pro-tenants-waiting.json](applications-api-samples/twake-pro-tenants-waiting.json), with the connection of the home tenant.
- [twake-pro-tenants-failed.json](applications-api-samples/twake-pro-tenants-failed.json)
- [twake-pro-tenants-deleting.json](applications-api-samples/twake-pro-tenants-deleting.json)
- [twake-pro-tenants-without-bridge.json](applications-api-samples/twake-pro-tenants-without-bridge.json)

### `GET /twake-pro/organizations/{organizationId}/allowlist`

The allowlist of the organization's bridge, in the bridge's order: each entry with the person the directory gives for it and the state of their link in each tenant the entry names. `directory` says how the directory answered the lookups. When it did not, no entry names a person: `person` is `unknown` for each, and the rest of the answer is the same.

Answers, by case:

- [twake-pro-allowlist-running.json](applications-api-samples/twake-pro-allowlist-running.json), with people the directory lists, one it lists as disabled, one it no longer lists, one whose account is too short to search for, and a link that is made, one that is broken and ones that are not made.
- [twake-pro-allowlist-directory-unavailable.json](applications-api-samples/twake-pro-allowlist-directory-unavailable.json)
- An organization without a bridge has no allowlist: [twake-pro-allowlist-without-bridge.json](applications-api-samples/twake-pro-allowlist-without-bridge.json).

### `GET /twake-pro/organizations/{organizationId}/directory`

A search of the organization's people by name or address, a page of ten at a time, which the allowlist's entries are picked from. The platform never reads the directory whole.

| Parameter | Meaning |
| --- | --- |
| `q` | What to search for, 2 to 100 characters once trimmed. Required. |
| `page` | The page, from 1. 1 by default. |

A parameter the route does not know is refused as an invalid one. Each person has the Matrix account an entry would name for them, and `onAllowlist` says whether the allowlist has them.

Answer: [twake-pro-directory.json](applications-api-samples/twake-pro-directory.json).

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a missing or too short `q` or a `page` that is no number from 1; [404](applications-api-samples/refusal-not-found.json) for an organization without a bridge, which has no account to name.

## The words in the answers

The answers hold words, never a sentence of the platform's, so that each application words them in its own languages.

| Field | Words |
| --- | --- |
| A bridge's `state` | `creating`, `waiting for its home tenant`, `running`, `failing` (it runs and its process keeps exiting), `deleting` |
| `failedStep` of a bridge | The step of its creation, its deletion or a change of its tenants that failed last: `database`, `registrations`, `start`, `restart`, `links`; null until one fails |
| `deployment.status` and `deployment.step` | The control plane's own, such as `succeeded` or `failed`; null when it says none |
| `controlPlane` | `available`, `unavailable` |
| A connection's `role` | `home`, `partner` |
| A connection's `failure.reason` | `unknown`, `used`, `expired`, `revoked`, `step expired`, `bridge unavailable`, `home tenant exists`, `consent refused`, `sign-in refused`, `other tenant`, `unusable organization`, `already connected`, `name taken`, `credentials rejected`, `microsoft unavailable`, `not connected` |
| An allowlist's `directory` | `available`, `unavailable`, `unknown` (the directory does not know the organization), `unconfigured` (the platform has no credential for it) |
| An entry's `person.state` | `listed`, `not listed`, `unknown` |
| A person's `status` | `active`, `disabled` |
| A link's `state` | `made`, `broken` (with `brokenAt`), `not made` |
| A trace record's `action` | `bridge.create`, `bridge.delete`, `tenants.set`, `allowlist.set`, `connection.ask`, `connection.revoke`, `connection.use` |
| A trace record's `outcome` | `done`; a refusal of the change, `invalid`, `not found`, `not running`, `exists`, `home tenant exists` and, for a connection URL, `used`, `expired`, `revoked`; or `failed`, at a `step` |
| A trace author's `application` | `command-line`, `console`, `twake-pro`, `dashboard`; null for a record written before the platform kept it |
| A trace author's `role` | `platform-admin`, `organization-admin`; null for the command line and for a record written before the platform kept it |
| A trace target's `kind` | `bridge`, `tenant`, `matrix-user`, `connection` |
| A trace target's `change` | `added`, `changed`, `removed`; null when the change only names the target |

`links` of a bridge is its number of links, broken ones included, or null when its process does not run or does not tell. Instants in an answer are ISO 8601, in UTC; those that a request gives are ISO 8601 with their offset.

## The refusals

| Status | Body | When | Sample |
| --- | --- | --- | --- |
| 401 | `unauthorized` | The token is missing or is not the prefix's | [refusal-unauthorized.json](applications-api-samples/refusal-unauthorized.json) |
| 400 | `actor required` | Twake Pro: `x-actor` is missing, cannot be decoded or is no address | [refusal-actor-required.json](applications-api-samples/refusal-actor-required.json) |
| 403 | `forbidden` | Twake Pro: the person is not listed as owner or admin of the organization, or the organization is unknown, or the platform has no directory | [refusal-forbidden.json](applications-api-samples/refusal-forbidden.json) |
| 400 | `invalid` | A parameter is wrong: it is not one the route has, it is given twice, its value is none of its words, or an instant of the trace's period is not told with its offset | [refusal-invalid.json](applications-api-samples/refusal-invalid.json) |
| 404 | `not found` | The organization or the route does not exist | [refusal-not-found.json](applications-api-samples/refusal-not-found.json) |
| 502 | `control plane unavailable` | The Twake dashboard: the control plane does not answer | [refusal-control-plane-unavailable.json](applications-api-samples/refusal-control-plane-unavailable.json) |
| 503 | `unavailable` | Twake Pro: the directory does not answer, for a person it has not listed within its cache | [refusal-directory-unavailable.json](applications-api-samples/refusal-directory-unavailable.json) |

A request that the platform's server cannot read gets 400 `bad request`, and a call that fails inside the platform gets 500 `failed`: neither names anything of the failure.

The server's router answers two requests before it reads the token, with Fastify's own body, `{ "error": ..., "code": ..., "message": ..., "statusCode": ... }`, which tells nothing that the token protects: a path whose percent-encoding is malformed gets 400 on any path of the listener, a served prefix or not, and a path parameter of more than 100 characters, such as an organization id, gets 414 under a prefix that is served: the console's own routes have the same limit.
