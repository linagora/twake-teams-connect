# The platform's API for Twake Pro and the Twake dashboard

Twake Pro and the Twake dashboard read the platform, and change it, through two prefixes of its internal listener, each with a token of its own (ADR 0012, spec #326). This file tells their developers how to call it: each route with its method, its parameters, the sample of its answer and its refusals. Later tickets of #326 add the rest of the routes here.

Each answer has a sample file in [applications-api-samples/](applications-api-samples/): `{ "status": ..., "body": ... }`, with invented people and organizations and nothing that changes from one run to the next. The platform's test suite compares each real answer with its sample and fails on a difference, so that a route's answer and its sample change in the same pull request. Use the samples as the fixtures of a screen's own tests.

## Reaching the platform

Both applications call the platform's internal listener, `INTERNAL_PORT` (8081 by default), from inside the cluster: the platform's Service, `http://<release>-platform.<namespace>.svc:8081`. The public listener serves none of this.

| Application | Prefix | Token setting | What it reaches |
| --- | --- | --- | --- |
| The Twake dashboard | `/dashboard` | `PLATFORM_DASHBOARD_TOKEN` | Every organization: the list of them with their bridges, one organization, and the creation and the deletion of its bridge; the trace of the platform's changes |
| Twake Pro | `/twake-pro` | `PLATFORM_TWAKE_PRO_TOKEN` | One organization, for a person the directory lists as its owner or admin: its reads, its trace, in which LINAGORA's people are not named, its agreement, and its changes of connection URLs, tenants and allowlist |

A prefix is served only when its token is set. A token is at least 32 characters, differs from the other application's and from `PLATFORM_ADMIN_TOKEN`, and the platform does not start otherwise. Neither prefix collides with `/api`, the admin API of the command line, or with `/bridges/`, the bridges' own paths.

Every call carries `Authorization: Bearer <token>`, the token of the prefix it calls. Any other token, the other application's and the command line's included, and no token at all, get 401, on every path under the prefix, those that do not exist too. The only answers that come before the token is read are the router's own, in [the refusals](#the-refusals).

Twake Pro's calls carry one more header, `x-actor`: the address of the person who acts, URL-encoded (`encodeURIComponent`). The platform lets the call read or change an organization only for a person the Workplace directory lists as owner or admin of it. The directory's answer is kept for a few minutes (`LDAP_REST_CACHE_SECONDS`, at most 300), so that a person who stops administering an organization may read and change it for that long.

A call of the Twake dashboard needs `x-actor` for a change alone, and not for a read, where the platform ignores one that is no address. A change names its person whoever the application is, wherever it goes, and the routes that do not exist too: without an address, or with one that cannot be decoded or is no address, the call gets 400 `actor required` and nothing changes. The platform makes each change in that person's name and records it in the trace with the person, the application and the role they acted in: a platform admin for the Twake dashboard, whose token reaches every organization, and an organization admin for Twake Pro, whatever else the directory says of them. The platform writes the address in lowercase, so that the same person is the same whatever the case they were sent in.

An answer is JSON, except [a statement's file](#the-files), and carries `cache-control: no-store`. A refusal is `{ "error": "<words>" }`, a file's included, and holds nothing else of the platform's. The platform logs the ids of a call and the application's name, never an address, a token or an answer.

## The Twake dashboard

Every read answers for any organization, and needs no `x-actor`. The creation and the deletion of a bridge need one.

### `GET /dashboard/organizations`

The organizations that the chat control plane deploys, each with its bridge if it has one, and the bridges whose organization the control plane no longer deploys, which have no domain and no deployment. Ordered by domain, then by id. A deleted bridge is not listed. It has no parameters.

Answer: [dashboard-organizations.json](applications-api-samples/dashboard-organizations.json), which holds a bridge that runs with its home tenant, that the platform's session set up, and a partner tenant, that a session left incomplete (`acme`), one that waits for its home tenant (`globex`), one being deleted (`hooli`), one that failed at a step of its creation (`initech`), a bridge whose organization is no longer deployed (`soylent`) and an organization without a bridge (`umbrella`).

Refusals: 502 `control plane unavailable` when the control plane does not answer, as the console's list says it, with no organization listed. [401](applications-api-samples/refusal-unauthorized.json), [502](applications-api-samples/refusal-control-plane-unavailable.json).

### `GET /dashboard/organizations/{organizationId}`

One organization: what the list says of it, the values a bridge would be created with, and whether the control plane answered. `organizationId` is the organization's id.

Answers, by case:

- A bridge that runs: [dashboard-organization-running.json](applications-api-samples/dashboard-organization-running.json).
- A bridge that waits for its home tenant: [dashboard-organization-waiting.json](applications-api-samples/dashboard-organization-waiting.json).
- A bridge that failed at a step of its creation, with the values it was asked with, which a new creation resumes: [dashboard-organization-failed.json](applications-api-samples/dashboard-organization-failed.json).
- A bridge being deleted: [dashboard-organization-deleting.json](applications-api-samples/dashboard-organization-deleting.json).
- A bridge whose deletion stopped at a step, which says the step and why, and waits to be asked again: [dashboard-organization-deletion-stopped.json](applications-api-samples/dashboard-organization-deletion-stopped.json).
- An organization without a bridge, with the values a creation is proposed with: [dashboard-organization-without-bridge.json](applications-api-samples/dashboard-organization-without-bridge.json).
- A bridge whose organization the control plane no longer deploys: [dashboard-organization-not-deployed.json](applications-api-samples/dashboard-organization-not-deployed.json).
- The control plane does not answer: the bridge is still told, and `domain`, `deployment` and `proposal` are null, which come from the control plane. `controlPlane` is then `unavailable`: [dashboard-organization-control-plane-unavailable.json](applications-api-samples/dashboard-organization-control-plane-unavailable.json).

Refusals: 404 `not found` for an organization that is neither deployed nor has a bridge, and for an id that cannot be an organization's; 502 `control plane unavailable` for an organization without a bridge when the control plane does not answer, since the platform cannot tell whether it exists. [401](applications-api-samples/refusal-unauthorized.json), [404](applications-api-samples/refusal-not-found.json), [502](applications-api-samples/refusal-control-plane-unavailable.json).

### `POST /dashboard/organizations/{organizationId}/bridge`

Creates the bridge of an organization that the control plane deploys, or resumes the creation of one that did not end. Needs `x-actor`. The body is a JSON object with the three values that `proposal` gives, as they are or as the platform admin corrected them, and the bridge's language if one is chosen, and no other key:

| Value | Meaning |
| --- | --- |
| `serverName` | The Matrix server name of the organization's Twake Chat |
| `homeserverUrl` | The address of its homeserver, which the platform asks for its versions first. A bridge created with the address `proposal` gives follows the platform's pattern: after a rename, it reaches its homeserver at the address the pattern then gives, from the platform's next start. An address that differs stays as it was typed, until a platform admin sets another with the platform's command line, `bridges set-homeserver-url`, or has the bridge follow the pattern again, with `bridges follow-homeserver-pattern` (docs/decisions.md, 2026-12-31). |
| `twakeChatUrl` | The address of its Twake Chat |
| `language` | Optional. The bridge's language, in which its bridge bot writes to a person whose own language it does not know and to a whole room, and in which it writes the file details that Teams users read: `de`, `en`, `es`, `fr`, `it`, `ru` or `vi`. `fr` for a new bridge when it is left out. |

A bridge made here holds no tenant, so that it waits for its home tenant, which a tenant admin gives by a connection URL. A creation asked again for a bridge whose creation did not end takes the values it is given, and goes on from the step it stopped at, with the tenants the bridge holds. A `language` it names replaces the bridge's, and the bridge's stays when it names none, so that a screen that asks again sends the language it asked with the first time, or none. A creation asked for a bridge that runs or waits for its home tenant changes nothing, its language included, and is answered 409 `exists`. The bridge is told as the reads tell it, with its tenants. Its language is not among what the reads tell: only the admin API does.

Answers, by case:

- 201 once the bridge is created, a few seconds and half a minute when the homeserver or the control plane is slow: [dashboard-bridge-created.json](applications-api-samples/dashboard-bridge-created.json).
- 202 with the same body, the state `creating` and a `failedStep` that is null, for a creation that takes longer, as one that resumes a bridge with its home tenant does, since its registrations and its start take minutes. The platform answers once the request is saved, and the creation goes on after the answer: read the organization again to see it end, in `running` or in `creating` with the `failedStep` it stopped at. Its record in the trace is written when it ends. [dashboard-bridge-creation-started.json](applications-api-samples/dashboard-bridge-creation-started.json). A bridge in `creating` with a null `failedStep` is one whose steps go on, and a platform that restarts meanwhile goes on with them by itself, from the request the bridge holds, and records the creation once, in the name of the person who asked. A creation that stopped at a step waits to be asked again.

Each refusal is recorded in the trace in the name of the person. These leave the platform as it was: 400 `invalid` with the `issues` of the values, each a `path` and an English `message` that is not for a screen ([refusal-bridge-invalid.json](applications-api-samples/refusal-bridge-invalid.json)), a `language` of none of the seven among them ([refusal-bridge-language-invalid.json](applications-api-samples/refusal-bridge-language-invalid.json)); 404 `not found` when the control plane does not deploy the organization ([refusal-not-found.json](applications-api-samples/refusal-not-found.json)); 409 `exists` with the `bridge` as it stands, when it runs or waits for its home tenant ([refusal-bridge-exists.json](applications-api-samples/refusal-bridge-exists.json)); 502 `failed` with the `step` and the `reason` and no `bridge`, when the creation stopped before any step of its own, at `control plane` or `homeserver` ([refusal-bridge-not-made.json](applications-api-samples/refusal-bridge-not-made.json)). This one leaves a bridge that stopped: 502 `failed` with the `step`, the `reason` and the `bridge`, when the creation stopped at one of its own steps, `database`, `registrations` or `start` ([refusal-bridge-stopped.json](applications-api-samples/refusal-bridge-stopped.json)).

A creation asked while another one of the same bridge goes on waits for that one, for as long as its steps take, which is minutes for a bridge with a home tenant and so past the bounds below: it is answered 409 `exists` once the bridge runs, and resumes the creation from the step it stopped at when it did not. A screen follows a creation that goes on by reading the organization, and asks again only for one that stopped.

### `DELETE /dashboard/organizations/{organizationId}/bridge`

Deletes the bridge of an organization, whatever state the bridge is in (running, waiting for its home tenant, creating, stopped at a step, or being deleted) and whether the control plane still deploys the organization or not. A bridge that was never registered is deleted whatever the state of its organization, since the platform asks the control plane nothing for it. A bridge that may be registered needs the control plane to take it off, which it does only while the organization is not suspended and its last deployment succeeded: otherwise the deletion stops at `registrations` with the control plane's reason, followed by what to do, `Unsuspend the organization or have its deployment repaired, then ask for the deletion again.`, and goes on when it is asked again once that is done (docs/decisions.md, 2026-12-24 and 2026-12-31). Needs `x-actor`, and has no body. The platform answers 202 once the bridge is marked `deleting`, which does not wait for the bridge's other work, and the deletion goes on after the answer: it ends the bridge's links, tells its internal users and closes its rooms in Twake Chat, stops it, takes its registrations off the organization's Synapse, then drops its database and erases its secrets and tenants. [dashboard-bridge-deletion-started.json](applications-api-samples/dashboard-bridge-deletion-started.json): the bridge as the reads tell it, `deleting`, with a `failedStep` and a `failedReason` that are null.

Read the organization, or the list, to follow the deletion:

- It goes on while the bridge is `deleting` with a null `failedStep`. A creation or a change of the tenants that goes on when the deletion is asked ends first, and the deletion follows it: the bridge does not read `creating` or `running` again.
- It ended when the organization has no bridge: `bridge` is null in its read, which is 404 for an organization that the control plane no longer deploys, and the list no longer has the bridge.
- It stopped when the bridge is `deleting` with a `failedStep` (`links`, `registrations` or `database`) and a `failedReason` that says why: [dashboard-organization-deletion-stopped.json](applications-api-samples/dashboard-organization-deletion-stopped.json). A deletion that stopped waits to be asked again, whether the platform restarts or not.

Asked again, a deletion does what is left of it: one that stopped goes on from the step it stopped at, and its failure is told no more. Asked again while it goes on, it is answered as it was, with the same 202, and runs once. A platform that restarts while a deletion goes on goes on with it by itself.

The trace gets one record of each run of the deletion once it ends, in the name of the person who asked: `done`, or `failed` with the `step` and the `reason`. A deletion that stopped and was asked again has both. A deletion asked while one goes on is no run of its own, and is not recorded.

Refusal: 404 `not found` when the organization has no bridge to delete, whether it never had one or its bridge is deleted, recorded in the trace as `not found` in the person's name, with the organization. [404](applications-api-samples/refusal-not-found.json), [400](applications-api-samples/refusal-actor-required.json) `actor required`, [401](applications-api-samples/refusal-unauthorized.json).

### `GET /dashboard/trace`

The platform's trace: one record for each change made through its admin API, its command line, its console, Twake Pro or the Twake dashboard, newest first, a page at a time. The platform keeps a record for twelve months, and erases it within a day after that. A record tells its author, its organization (null for a change that names none), its action, what the change touched, how it ended and, for a failure, the step it stopped at and why. A target is a bridge, a tenant, a Matrix account or a connection URL, each by its id and never by its URL, with what the change did to it, or null when the change only names it. A `connection.ask` record names, as a Matrix account with no change, each person chosen with the connection URL, and its `connection.use` record names each person who gained access with the tenant, `added` where the allowlist did not have them and `changed` where their entry gained the tenant. A `tenant.setup` record names, as a Matrix account changed `removed`, the person of each guest account that its session deleted from the tenant, one target for each account: the number of those targets is the number of the accounts deleted, and the record tells neither an address nor an id of Microsoft's.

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

The organization as the directory names it, with its bridge's state and its tenants, each with how it was set up (`setup`). The list of the organization's admins is not here.

Answers, by case:

- [twake-pro-organization-running.json](applications-api-samples/twake-pro-organization-running.json)
- [twake-pro-organization-waiting.json](applications-api-samples/twake-pro-organization-waiting.json)
- A bridge whose creation failed is `creating`: [twake-pro-organization-failed.json](applications-api-samples/twake-pro-organization-failed.json). The step is in the tenants' answer.
- [twake-pro-organization-deleting.json](applications-api-samples/twake-pro-organization-deleting.json)
- An organization without a bridge has `bridge` null: [twake-pro-organization-without-bridge.json](applications-api-samples/twake-pro-organization-without-bridge.json).

### `GET /twake-pro/organizations/{organizationId}/agreement`

The [agreement](../GLOSSARY.md) that the organization gives before its first tenant connects (#578): its text while nobody accepted it, then what was accepted, and by whom. It is the bridge's: an organization whose bridge was deleted accepts it again for the next one.

Answers, by case:

- To accept, [twake-pro-agreement-to-accept.json](applications-api-samples/twake-pro-agreement-to-accept.json): `version` and `texts`, the text in French (`fr`) and in English (`en`). Each is a `title`, a `commitment`, the `articles`, each with its `title` and `text`, and the words of the two boxes to tick, `confirmations.read` and `confirmations.authority`. Show the one of the person's language, English for any other, whole and as it comes: the words are what is accepted.
- Accepted in Twake Pro, the body of [twake-pro-agreement-accepted.json](applications-api-samples/twake-pro-agreement-accepted.json): `acceptedAt`, the address of the person, `acceptedBy`, their `position`, and the text as they read it, with its `version` and `language`. It stays the same when the platform's text changes, so that a screen shows this one and not the text of a later version.
- Signed on paper and recorded by LINAGORA, [twake-pro-agreement-on-paper.json](applications-api-samples/twake-pro-agreement-on-paper.json): `acceptedBy` is then a name, and `version`, `language` and `text` are null.
- An organization without a bridge has `agreement` null: [twake-pro-agreement-none.json](applications-api-samples/twake-pro-agreement-none.json).

### `GET /twake-pro/organizations/{organizationId}/tenants`

The bridge's state and the step of its creation that failed last, the tenants it holds, each with how it was set up (`setup`), and the connection URLs not used yet, each by its id and never by its URL, which only the answer that makes it holds. A connection that failed says why, in the words below. `appId` is the LINAGORA app's id, which a partner tenant's script takes as its `-AppId`.

A tenant that a session set up is `waiting`, and not `done`, once the allowlist asks for something that its session did not do: `changes` lists each change waiting, which an update URL applies. A change is `person added`: the `matrixUserId` of a person whose account in the tenant no session assigned to the LINAGORA app, because the allowlist added them or changed their address, the new address being a new account to set up; or `person left`: the `matrixUserId` of a person whose account in the tenant a session assigned, at an address that no entry of the allowlist names for the tenant any more, because the allowlist removed the person, or their entry no longer names the tenant, or their address changed, the earlier address being an account to remove. A person whose address changed is both. The answer lists a departure as long as the account stays assigned, whatever the session that follows makes of it, and an account that a session made and whose assignment it removed is no change waiting: the setup is `done` while the guest account stays in the tenant. A guest account that a session made for a person who left is none either, and stays in the tenant until a tenant admin has a session delete it, which no change of the allowlist asks for. A tenant that no session set up is `byHand`, and has no change waiting whoever the allowlist names, since no record says what was done in it and an update session could not finish it: no update URL can be asked for it (409 `by hand`). A tenant that a connection URL connects is set up by a session.

A tenant whose last session left steps is `incomplete`, with `stepsLeft`: each step that it left (`application`, `grant`, `invitation`, `assignment`, `deletion`, `requirement` or `cleanup`) with its `roles`, the Entra roles that Microsoft documents for it: one is enough to make the step. Microsoft refused the step, as it does when the tenant admin's account holds none of them. The platform does not know whether that is the cause, since a setting of the tenant can produce the same refusal, so `roles` names what the step needs and does not say that the account lacks it. `roles` is empty for a step that no role mends: one that Microsoft did not answer, one that the tenant's cross-tenant access settings refuse, a person's address that no guest account can take. A tenant admin whose session left a step has an update URL on their page, which the list of the connection URLs not used yet tells with its tenant.

A tenant that a session set up has `optionalConsents`: the optional permissions that the LINAGORA app's grant held in the tenant when its last session read it, in the words `files` (`Files.Read.All`, for the files that cross), `photos` (`User.ReadBasic.All`, for the profile photos) and `edits` (`Chat.ReadWrite`, for the edits and deletions made in Twake Chat), in that order, and an empty list where it held none. A session reads the grant whether its tenant admin ticked a box or not, and records what it holds, never what was ticked, so that a permission given by hand is known at the next session and one taken back in the tenant is offered again by the page of the next update URL. Where Microsoft refuses that read, the record is the one of the session before, and no step is left for it. The app is one for every organization of the platform, so that a permission given through one organization's session serves the bridges of the others in the same tenant, and each organization's record holds what its own last session read: it can be older than the grant. A tenant that no session set up (`byHand`) has no `optionalConsents`, and a tenant that a session set up before the platform kept it has an empty list until its next session. A word that a later platform adds is one that an application which does not know it leaves out.

A connection URL has a `tenantId` that is null, and an update URL has the id of the tenant it is for, with that tenant's `role`. `people` holds the people chosen with a connection URL, whom the tenant gives access to when it connects, each with their `matrixUserId` and their `email`: the address of their entry as the allowlist has it now, or, for a person who is not on it, the one they were chosen with. It is empty for a connection URL that names nobody, and for an update URL, whose session applies the allowlist. A person who is taken off the allowlist leaves `people` too.

Answers, by case:

- [twake-pro-tenants-running.json](applications-api-samples/twake-pro-tenants-running.json), with three URLs not used yet, two connection URLs for a partner tenant, one that names two people and one that names nobody and failed, and an update URL for the home tenant; a home tenant that the platform's session set up, whose tenant admin gave both optional permissions, and that waits for a person added since and for the departure of another, and a partner tenant that a session left incomplete, whose tenant admin gave none.
- [twake-pro-tenants-waiting.json](applications-api-samples/twake-pro-tenants-waiting.json), with the connection of the home tenant.
- [twake-pro-tenants-failed.json](applications-api-samples/twake-pro-tenants-failed.json)
- [twake-pro-tenants-deleting.json](applications-api-samples/twake-pro-tenants-deleting.json)
- [twake-pro-tenants-without-bridge.json](applications-api-samples/twake-pro-tenants-without-bridge.json)

### `GET /twake-pro/organizations/{organizationId}/allowlist`

The allowlist of the organization's bridge and its tenants, each with how it was set up, in the bridge's order: each entry with the person the directory gives for it and the state of their link in each tenant the entry names. `directory` says how the directory answered the lookups. When it did not, no entry names a person: `person` is `unknown` for each, and the rest of the answer is the same.

Answers, by case:

- [twake-pro-allowlist-running.json](applications-api-samples/twake-pro-allowlist-running.json), with people the directory lists, one it lists as disabled, one it no longer lists, one whose account is too short to search for, and a link that is made, one made with another address than its entry's, one that is broken and ones that are not made.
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

### `GET /twake-pro/organizations/{organizationId}/trace`

The organization's trace: the changes made to its bridge, newest first, a page at a time. The platform keeps a record for twelve months, and erases it within a day after that. A record tells its author, its action, what the change touched and how it ended, and tells no more than an organization admin may read:

- An author is a `person`, with their `address` in lowercase and the `name` the directory gives them, when they made the change as an organization admin, through Twake Pro or the console. Every other author is `linagora` and nothing more: a platform admin, the command line, and a change that the platform recorded before it kept the application and the role, by a person or by the command line, whose record does not say how its author acted: such a person is LINAGORA here even when they administer the organization today. A person who is a platform admin and also administers the organization is a person for what they did as its admin, and LINAGORA for the rest.
- A failure is told by its `outcome` alone: its step and its reason are not told. A record holds no organization and no application.
- A target is a tenant, a Matrix account or a connection URL, by its id, with what the change did to it and the `name` the platform knows for it: a tenant's while the organization's bridge holds it, a person's while the directory lists them, and null for any other, and for a connection URL, which a screen shows by its id. The records of an update URL, asked for, revoked or used, name the tenant it is for as well, with no change, which tells them from a connection URL's. The ask of a connection URL names, with no change, each person chosen with it, and its use names each person who gained access with the tenant, `added` where the allowlist did not have them and `changed` where their entry gained the tenant. The bridge is not a target, since an organization has one. A `tenant.setup` record names, as a Matrix account changed `removed`, the person of each guest account that its session deleted from the tenant, one target for each account: the number of those targets is the number of the accounts deleted, and the record tells neither an address nor an id of Microsoft's.
- `directory` says how the directory answered the lookups of the names, in the allowlist's words. When it did not answer, no name is told, not even one that an earlier lookup gave, and the rest of the answer is the same.

| Parameter | Meaning |
| --- | --- |
| `person` | Only this person's, by their address, whatever its capitals, or `linagora` for what is told as LINAGORA's. |
| `action` | Only this action's, in the words below. |
| `from` | Only the records from this instant, which is in the period. |
| `to` | Only the records before this instant, which is not in the period. |
| `before` | The `next` of the page before. |
| `limit` | The records of a page, 1 to 200. 50 by default. |

The instants, the filters that narrow one another and `next` are the Twake dashboard's. An address that no record tells as a person's holds no record, whoever it is the address of, so that the page of a platform admin's address is the one of a person who never acted. The organization is the path's: `organization` is no parameter, and neither are `outcome` and `command-line`.

Answer: [twake-pro-trace.json](applications-api-samples/twake-pro-trace.json), the first page of the trace of `acme` read with `limit=5`: three changes of an organization admin, one of which the platform refused, and two that are told as LINAGORA's, a platform admin's and the command line's.

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a parameter that is none of these, a parameter given twice, a value that is none of the words of its parameter and an instant that is not told with its offset. It says nothing of the query.

### `GET /twake-pro/organizations/{organizationId}/trace/people`

The people who made a change of the organization's trace as an organization admin, for a screen to offer in its filter by person: each once, with their `address` in lowercase and their `name`, null when the directory does not list them, in the order of the addresses' characters; and whether a change is told as LINAGORA's, `linagora`, which has no address to offer. `directory` is the trace's. It has no parameter.

Answer: [twake-pro-trace-people.json](applications-api-samples/twake-pro-trace-people.json).

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a parameter.

### The changes

Twake Pro changes an organization as an organization admin does in the console, through the same steps and with the same refusals, in the name of the person `x-actor` gives, who is recorded in the trace with the application and the role. Every change needs `x-actor`, and goes only into an organization the person may open: the others get 403, as a read does, and nothing changes. The bodies are JSON, and a key that is not listed is refused as invalid. Twake Pro creates no bridge and deletes none, whatever it asks: those routes do not exist under its prefix, and get 404.

Each answer that tells a bridge's tenants tells them as they are once the change is saved. What the bridge does next, which takes seconds or minutes, goes on after the answer, and the reads tell it.

#### `POST /twake-pro/organizations/{organizationId}/agreement`

Accepts the agreement for the organization, once, in the name of the person. Body `{ "version": string, "language": "fr" | "en", "position": string, "hasRead": true, "mayCommit": true }`: the `version` that the read gave, the language in which the person read the text, what they are in the organization, on one line of up to 200 characters, and the two boxes, which the person ticks themselves. Send `true` for a box only when it was ticked.

Answer: 201, [twake-pro-agreement-accepted.json](applications-api-samples/twake-pro-agreement-accepted.json), as the read then gives it.

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json), also for a box that is not `true`; [404](applications-api-samples/refusal-not-found.json) when the organization has no bridge; [409 `exists`](applications-api-samples/refusal-agreement-exists.json) when it was accepted already, so read it again; [409 `other version`](applications-api-samples/refusal-agreement-other-version.json) when the platform's text changed since the person read it: read it again and show the new one.

#### `POST /twake-pro/organizations/{organizationId}/connections`

Asks for a connection URL, which a tenant admin opens to consent to the LINAGORA app and sign in. The organization has accepted its agreement first. Body `{ "role": "home" | "partner", "people"?: [{ "matrixUserId": string, "email"?: string }] }`. The URL is in this answer alone, and nothing gives it again. When a tenant admin uses it, its use is recorded in the name of the person who asked for it.

`people` chooses the people whom the tenant gives access to, up to 100, so that one session of its tenant admin connects the tenant and sets their accounts up: it invites those who have no account in a partner tenant, uses the guest accounts that exist, and assigns the LINAGORA app to all of them. Without `people`, or with none, the URL connects the tenant for nobody, and the people whom the allowlist names for it afterwards wait for an update URL.

- For a person on the allowlist, `email` is their entry's, and may be left out: another address is refused, since an entry changes through the allowlist's own route. Their entry gains the tenant when it connects.
- For any other person, the directory must list the account, and `email` is the address that the directory gives when it is left out. They join the allowlist when the tenant connects, for that tenant alone.
- Nothing changes on the allowlist before, and nobody is chosen for good: a person who is taken off the allowlist meanwhile is taken off the URL, an entry whose address changes is set up at its new address, and revoking the URL gives nobody access. To change the people of a URL, revoke it and ask for another.
- The page of the URL lists their addresses before the tenant admin signs in. In a tenant connected by hand from the same page, they are on the allowlist at once, and the tenant admin makes their accounts.

Or asks for an update URL, with the body `{ "tenantId": string }`: the counterpart of a connection URL for a tenant that is connected, which a tenant admin opens to apply the changes waiting in it. It is asked for, listed, revoked and recorded as a connection URL is, with the same rules: it serves once, for a limited time, and only to the browser that started its sign-in. It is for a tenant that a session set up, and its tenant admin signs in to that tenant alone: an account of another tenant is refused, and nothing changes in either tenant. Its page also offers, in a partner tenant, a box that has the session delete the guest accounts that a setup made for people who left, which it lists by address: nothing is deleted unless the tenant admin ticks it, and then only the accounts that the page listed. Its use is recorded in the name of the person who asked for it, as `connection.use` and, when its session ends, as `tenant.setup`. Exactly one of `role` and `tenantId` is given, and `people` goes with `role` alone.

Answers: 201, [twake-pro-connection-asked-with-people.json](applications-api-samples/twake-pro-connection-asked-with-people.json) for a connection URL that names people, each with the address that they are set up at, [twake-pro-connection-asked.json](applications-api-samples/twake-pro-connection-asked.json) for one that names nobody, and [twake-pro-update-asked.json](applications-api-samples/twake-pro-update-asked.json) for an update URL, which has the `tenantId` and the `role` of its tenant.

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json), also for a body that gives both `role` and `tenantId` or none, and for more than 100 people; 400 `invalid` with `issues`, each the `matrixUserId` of a person and a `code`: `invalid email`, `email taken` (by another entry of the allowlist, or by another person of the URL), `email differs` (from the one of their entry), `foreign account` or `other`, such as a person given twice ([refusal-connection-people-invalid.json](applications-api-samples/refusal-connection-people-invalid.json)); 422 `not listed` with `issues`, one for each person who is not on the allowlist and whom the directory does not list ([refusal-connection-people-not-listed.json](applications-api-samples/refusal-connection-people-not-listed.json)); [503 `unavailable`](applications-api-samples/refusal-directory-unavailable.json) while the directory does not answer about a person who is not on the allowlist; [404](applications-api-samples/refusal-not-found.json) when the organization has no bridge; [409 `agreement required`](applications-api-samples/refusal-agreement-required.json) for a connection URL while the organization has not accepted its agreement, which an update URL does not need; [404 `tenant not found`](applications-api-samples/refusal-tenant-not-found.json) for an update URL of a tenant that the bridge does not hold; [409 `not running`](applications-api-samples/refusal-not-running.json) when the bridge neither runs nor waits for its home tenant; [409 `home tenant exists`](applications-api-samples/refusal-home-tenant-exists.json) for a home tenant's URL when the bridge has one; [409 `by hand`](applications-api-samples/refusal-tenant-by-hand.json) for an update URL of a tenant whose changes are made by hand: one that no session set up, and any tenant of a platform that names no onboarding app, which runs no session; 409 `too many pending` when the bridge already holds 100 URLs that nobody used yet, until a use, an expiry or a revocation brings it under (`{ "error": "too many pending" }`).

#### `DELETE /twake-pro/organizations/{organizationId}/connections/{connectionId}`

Revokes a connection URL or an update URL that nobody used yet. `connectionId` is the id the answer that made it, and the tenants' read, give. The people chosen with a connection URL gain no access from it, and the platform erases them with the revocation: the answer does not tell them.

Answers: 200, [twake-pro-connection-revoked.json](applications-api-samples/twake-pro-connection-revoked.json), and [twake-pro-update-revoked.json](applications-api-samples/twake-pro-update-revoked.json) for an update URL.

Refusals: [404](applications-api-samples/refusal-not-found.json) for an id that is no connection of the organization's bridge; 409 with the reason it cannot be revoked, `used`, `expired` or `revoked` ([refusal-connection-spent.json](applications-api-samples/refusal-connection-spent.json)).

#### `PUT /twake-pro/organizations/{organizationId}/tenants/{tenantId}`

Corrects a tenant's name and email domains, the home tenant's or a partner's. Body `{ "name": string, "emailDomains": string[] }`, both. The answer comes once the tenants are saved: `tenants`, as they are now, and `progress`, what the bridge does next, `restarting` (seconds), `starting` (minutes) or `waiting` (for its home tenant).

Answer: 200, [twake-pro-tenant-corrected.json](applications-api-samples/twake-pro-tenant-corrected.json).

Refusals: 400 `invalid` with `issues`, each a `field` and a `problem`: `name` is `empty` or `taken`, and `emailDomains` is `none` or `not a domain` ([refusal-tenant-invalid.json](applications-api-samples/refusal-tenant-invalid.json), [refusal-tenant-name-taken.json](applications-api-samples/refusal-tenant-name-taken.json)); a body that is not those two values is refused with no issue; [404](applications-api-samples/refusal-not-found.json) for a tenant the bridge does not hold, and for an organization without a bridge; [409 `not running`](applications-api-samples/refusal-not-running.json) while the bridge is being created or deleted; 502 `failed` with the `step` it stopped at, and nothing was saved ([refusal-tenant-failed.json](applications-api-samples/refusal-tenant-failed.json)).

#### `DELETE /twake-pro/organizations/{organizationId}/tenants/{tenantId}`

Disconnects a tenant. The links made in a partner tenant end, and the bridge starts again without it ([twake-pro-tenant-disconnected-partner.json](applications-api-samples/twake-pro-tenant-disconnected-partner.json)). The home tenant's disconnection ends every link and leaves the bridge waiting for a new home tenant ([twake-pro-tenant-disconnected-home.json](applications-api-samples/twake-pro-tenant-disconnected-home.json)), and answers once the tenants are saved, though the control plane's update that follows takes minutes. Answers and refusals are those of a correction, without 400. The answer also tells what the disconnection leaves in the tenant, `staysInTenant`, in words: `app`, the LINAGORA app, whose enterprise application and consent stay since the platform never takes them out of a tenant, and, where the platform's records tell that its setups made some, `guest accounts` with their `count`, which a disconnection leaves in place too. The records do not know an account that a tenant admin deleted by hand. The answer tells no address and no id. The application words it in its own languages, and sends its reader to [the admin guide](admin-guide/en/README.md), which says how a tenant admin removes what stays.

#### `PUT /twake-pro/organizations/{organizationId}/allowlist/{matrixUserId}`

Adds a person to the allowlist, or changes their entry. The Matrix account is URL-encoded in the path (`%40mia%3Aacme.example.com`). Body `{ "email"?: string, "tenantIds"?: string[] }`: what is left out keeps the entry's own value, and for a new entry it is the address the directory gives and every tenant. The directory must list the account, which the platform asks for an addition.

The answer comes once the bridge runs with the new allowlist, a few seconds: [twake-pro-allowlist-changed.json](applications-api-samples/twake-pro-allowlist-changed.json), where `appliedAt` is the time it did, or [twake-pro-allowlist-unchanged.json](applications-api-samples/twake-pro-allowlist-unchanged.json) when the entry already was as asked, and nothing was started again.

Refusals: 400 `invalid` with `issues`, each a `code`: `invalid email`, `email taken`, `no tenant`, `unknown tenant`, `foreign account`, `malformed` or `other` ([refusal-allowlist-invalid.json](applications-api-samples/refusal-allowlist-invalid.json)); [404](applications-api-samples/refusal-not-found.json) for an organization without a bridge; 409 `not running` with the bridge's `state` ([refusal-allowlist-not-running.json](applications-api-samples/refusal-allowlist-not-running.json)); 422 `not listed` when the directory lists nobody with that account ([refusal-allowlist-not-listed.json](applications-api-samples/refusal-allowlist-not-listed.json)); 502 `failed` with the `step` it stopped at and `saved`, which says whether the allowlist has the change all the same ([refusal-allowlist-failed.json](applications-api-samples/refusal-allowlist-failed.json)); [503 `unavailable`](applications-api-samples/refusal-directory-unavailable.json) for an addition while the directory does not answer, since the platform cannot tell that the person is listed.

#### `DELETE /twake-pro/organizations/{organizationId}/allowlist/{matrixUserId}`

Takes a person off the allowlist. The answers are those of an entry that is set, and 404 too for an account that the allowlist does not hold.

### How long to wait

A change that the platform answers once it is saved has its work still to do: give each call the time it needs, and read again when it does not answer in time, since a change may still be made after its bound.

| Call | Bound |
| --- | --- |
| Every read | 10 seconds |
| `POST` and `DELETE` of a connection | 10 seconds |
| `POST` of a connection that names people | 60 seconds |
| `PUT` and `DELETE` of a tenant | 30 seconds |
| `PUT` and `DELETE` of an allowlist entry, `POST` of a bridge | 60 seconds |
| `DELETE` of a bridge | 10 seconds |

A connection URL that names people takes longer, since the directory is searched for each of them who is not on the allowlist. An application that stopped waiting for one has lost its address, which no other answer gives: where the tenants' read lists the URL among those not used yet, revoke it and ask for another.

## The statements

A statement is what the platform counts of an organization's billed internal users for a month, which the sponsor's invoice is made from: each person once, whatever the number of their links and of the organization's bridges they made them in, a deleted bridge and the one made again after it included. A month is written `YYYY-MM`, in UTC. The platform counts people and gives no price: no answer and no file holds one, and the application that invoices puts its prices on the numbers. The statement of each bridge that the command line and the admin API give (`GET /api/statements/{month}`, `GET /api/bridges/{id}/statements/{month}`) counts each bridge on its own and does not change.

The current month is not over: its numbers change until it is, and the answer says so (`isOver`), in its file too. A month that is over does not change again, unless a bridge's copy of its periods was late. Twake Pro reads the statements of the organization it acts for, with `x-actor`; the Twake dashboard reads those of any organization and the month's line of every organization, and sends none.

### `GET /twake-pro/organizations/{organizationId}/statements`, `GET /dashboard/statements`

The months that have a statement: from `firstMonth`, the month of the organization's first bridge or of its first link's period, whichever is earlier, to `currentMonth`, the month the platform's clock is in. Each month between the two can be opened, and no other. For the Twake dashboard, `firstMonth` is the earliest of any organization. It is null while nothing was made: no month can be opened then.

Answers: [twake-pro-statements.json](applications-api-samples/twake-pro-statements.json), [dashboard-statements.json](applications-api-samples/dashboard-statements.json).

### `GET /twake-pro/organizations/{organizationId}/statements/{month}`, `GET /dashboard/organizations/{organizationId}/statements/{month}`

The organization's statement of a month, the same in both applications. The Twake dashboard opens any organization by its id.

| Field | Meaning |
| --- | --- |
| `month`, `isOver` | The month asked for, and whether it is over |
| `organization` | `id`, and `domain`: Twake Pro's is the directory's, the Twake dashboard's is the one the control plane deploys the organization for, null for one it does not deploy and while it does not answer |
| `directory` | How the directory answered the names, in [the words](#the-words-in-the-answers) |
| `billedInternalUsers` | The number of people that `people` lists |
| `previous` | The month before and its number, null in the organization's first month |
| `people` | The billed internal users, in the order of their Matrix accounts, each with their `displayName` and `hasJoined`, true when the month before did not bill them |
| `left` | The people billed the month before and not this month, in the same order, with their `displayName` |

The names come from the Workplace directory when the statement is read, not from what an earlier read kept: a person it no longer lists stays in the month by their Matrix account, with a null `displayName`, and so does everybody while the directory does not answer, which `directory` says. The platform reads the organization's people a page at a time, whatever their number, and never one at a time. In an organization's first month there is no month before: `previous` is null, `left` is empty, and every person has joined.

Answers, by case:

- [statement.json](applications-api-samples/statement.json): a person who has links in two bridges counts once, one person is no longer in the directory, one joined and one left since the month before.
- [statement-directory-unavailable.json](applications-api-samples/statement-directory-unavailable.json)
- [statement-first-month.json](applications-api-samples/statement-first-month.json)
- The directory does not know the organization, and the control plane does not deploy it: [statement-directory-unknown.json](applications-api-samples/statement-directory-unknown.json).

Refusals: [400 `invalid`](applications-api-samples/refusal-invalid.json) for a month that is not written `YYYY-MM`, with a month 01 to 12 and a year from 1000; [404](applications-api-samples/refusal-not-found.json) for a month before the first or after the current one, and for an organization that has no month.

### `GET /dashboard/statements/{month}`

The month of every organization, one line each, for the organizations billed in the month or in the month before, and those that have a bridge that is not deleted, even with nobody billed. An organization has its lines from its own first month on, so that each line leads to a statement that opens: a month before the organization's first has no line of it. The lines are ordered by domain then by id, the organizations without a domain last. `previousMonth` is null in the first month of the platform, when every organization's previous number is 0 and everybody has joined. `controlPlane` is `unavailable` when the control plane does not answer: every `domain` is then null, which the lines' order follows, and the numbers are still given, since the platform holds them.

Answers: [dashboard-statements-month.json](applications-api-samples/dashboard-statements-month.json) and [dashboard-statements-month-control-plane-unavailable.json](applications-api-samples/dashboard-statements-month-control-plane-unavailable.json). Refusals: [400](applications-api-samples/refusal-invalid.json) and [404](applications-api-samples/refusal-not-found.json), as for an organization's statement.

### The files

Each statement has its file, to hand to a person who opens it in a spreadsheet:

- `GET /twake-pro/organizations/{organizationId}/statements/{month}/csv`
- `GET /dashboard/organizations/{organizationId}/statements/{month}/csv`
- `GET /dashboard/statements/{month}/csv`

| Parameter | Meaning |
| --- | --- |
| `language` | The language of the file's words: `de`, `en`, `es`, `fr`, `it`, `ru` or `vi`. `fr` by default. |

A parameter the route does not know, and a language that is not one of the seven, are refused as an invalid one. The answer is 200 with `content-type: text/csv; charset=utf-8` and `content-disposition: attachment; filename="<name>.csv"`: the name is plain ASCII, `statement-<domain>-<month>.csv` for an organization, or its id when it has no domain, and `statements-<month>.csv` for the month's lines. An application passes the file on as it is, with these two headers. The refusals are those of the statement, in JSON.

The file is made to open in the spreadsheets of French offices as it is: UTF-8 with its byte order mark, so that accents stay what they are, a semicolon between cells, the separator those spreadsheets open at once, and CRLF between rows. A cell that holds a semicolon, a double quote or a line break is in double quotes, with its quotes doubled. A cell of text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return, or their full-width forms, which a spreadsheet would read as a formula, is written with a `'` before it, so that a name such as `=HYPERLINK(...)` stays text, and so is each Matrix account, since every one starts with `@`: the `'` shows in the cell. Numbers are digits alone and months are `YYYY-MM` in every language.

An organization's file starts with its summary, one label and one value a row: the month, the organization's id and domain, its billed internal users and the month before, or that there is none; once there is one, the month before's number and the numbers of people who joined and left since. A row follows that says the month is not over, when it is not, and another that says the names could not be read, when `directory` is not `available`. Then comes the table of the people, with their Matrix account, name, and whether they joined, and, when someone left, the table of those who left. The month's file starts with the month and the month before, the same notices, with one that says the domains could not be read when the control plane does not answer, then a row for each organization.

Samples, in French, which is the default: [statement.csv](applications-api-samples/statement.csv) and [dashboard-statements-month.csv](applications-api-samples/dashboard-statements-month.csv). A sample file keeps its bytes (`.gitattributes`): open it as a file, not as text.

## The words in the answers

The answers hold words, never a sentence of the platform's, so that each application words them in its own languages. The reasons of a failure are the one exception: they tell what failed, in English, and an application shows them as they come.

| Field | Words |
| --- | --- |
| A bridge's `state` | `creating`, `waiting for its home tenant`, `running`, `failing` (it runs and its process keeps exiting), `deleting` |
| `failedStep` of a bridge | The step of its creation, its deletion or a change of its tenants that failed last: `database`, `registrations`, `start`, `restart`, `links`; null until one fails, and null again while a creation or a deletion that was asked again goes on |
| `failedReason` of a bridge | Why that step failed, in the platform's own English sentence, which names the call and the status that failed, such as `The control plane answered 503 to the unregistration of the bridge`, or the kind of the failure; for a change the control plane refuses, the control plane's own English sentence after `The control plane refused the change:`, such as `The control plane refused the change: <organization> is suspended, unsuspend it before changing its Teams bridge`, which a deletion that the control plane stops, there or at a deployment it holds stopped, follows with what to do: `Unsuspend the organization or have its deployment repaired, then ask for the deletion again.`; null when `failedStep` is. It is no word: show it as it comes, for a platform admin to read, as the `reason` of a refusal is |
| `deployment.status` and `deployment.step` | The control plane's own, such as `succeeded` or `failed`; null when it says none |
| `controlPlane` | `available`, `unavailable` |
| An agreement's `state` | `to accept`, `accepted` |
| A connection's `role` | `home`, `partner`: an update URL has its tenant's |
| A tenant's `setup` | `done` (the platform's session set it up), `waiting` (a session set it up, and the allowlist asks for something more, which `changes` tells), `incomplete` (a session left steps, which `stepsLeft` tells), `byHand` (no session set it up) |
| A tenant's `optionalConsents` | `files` (`Files.Read.All`), `photos` (`User.ReadBasic.All`) and `edits` (`Chat.ReadWrite`): the optional permissions of the app's grant that the tenant's last session found given; absent for a tenant that no session set up |
| A disconnection's `staysInTenant` | `app` (the LINAGORA app), `guest accounts` (with the `count` of those that the platform made in the tenant, which is never zero) |
| A change waiting's `kind` | `person added` and `person left` (each with the person's `matrixUserId`) |
| A step left's `step` and `roles` | `application`, `grant`, `invitation`, `assignment`, `deletion`, `requirement`, `cleanup`; and, in Microsoft's English names of the Entra roles, `Cloud Application Administrator`, `Application Administrator`, `Privileged Role Administrator`, `User Administrator`, `Privileged Authentication Administrator`, `Guest Inviter` |
| A connection's `failure.reason` | `unknown`, `used`, `expired`, `revoked`, `step expired`, `other browser`, `bridge unavailable`, `home tenant exists`, `consent refused`, `sign-in refused`, `other tenant`, `unusable organization`, `already connected`, `name taken`, `credentials rejected`, `microsoft unavailable`, `not connected`, `setup running` (an update URL met a session that is setting its tenant up: it stays pending), `no tenant setup` (an update URL's tenant is not one that a session sets up any more: the bridge no longer holds it, or it was connected again by hand) |
| The `directory` of an allowlist, of a statement, of a trace and of its people | `available`, `unavailable`, `unknown` (the directory does not know the organization), `unconfigured` (the platform has no credential for it) |
| A Twake Pro trace author's `kind` | `person`, `linagora` |
| An entry's `person.state` | `listed`, `not listed`, `unknown` |
| A person's `status` | `active`, `disabled` |
| A link's `state` | `made` (with `otherAddress`: the address of the account it is made with when it is not the entry's any longer, or `null`), `broken` (with `brokenAt`), `not made` |
| A trace record's `action` | `bridge.create`, `bridge.delete`, `tenants.set`, `allowlist.set`, `language.set`, `file-urls.set`, `homeserver-url.set`, `agreement.accept`, `connection.ask`, `connection.revoke`, `connection.use`, `tenant.setup` |
| A trace record's `outcome` | `done`; a refusal of the change, `invalid`, `not found`, `not running`, `exists`, `agreement required`, `home tenant exists`, `by hand` (an update URL for a tenant that no session set up) and, for a connection URL, `used`, `expired`, `revoked`; or `failed`, at a `step` |
| A `tenant.setup` record's `step` | `application`, `grant`, `invitation`, `assignment`, `deletion`, `requirement`, `cleanup`, the first step of a tenant admin's session that was left; the reason is `refused`, `not found`, `rate limited`, `microsoft unavailable`, `unknown`, `sign-in required`, `credentials rejected`, `unsupported` or `quota reached` where Microsoft stopped the step, `guest invite settings` or `cross-tenant access settings` for an invitation that Microsoft refused with an answer that points to that setting of the tenant, `people left` for an invitation or an assignment that left people of the allowlist with no account to use, `assignment left` for a deletion or a requirement not made while an assignment was left or, in a partner tenant, while a lookup of the accounts failed, `platform stopped`, or `bridge removed` for a setup that stopped at its next call because the organization's bridge was being deleted |
| A trace author's `application` | `command-line`, `console`, `twake-pro`, `dashboard`; null for a record written before the platform kept it |
| A trace author's `role` | `platform-admin`, `organization-admin`; null for the command line and for a record written before the platform kept it |
| A trace target's `kind` | `bridge`, `tenant`, `matrix-user`, `connection` |
| A trace target's `change` | `added`, `changed`, `removed`; null when the change only names the target |

`links` of a bridge is its number of links, broken ones included, or null when its process does not run or does not tell. Instants in an answer are ISO 8601, in UTC; those that a request gives are ISO 8601 with their offset.

## The refusals

| Status | Body | When | Sample |
| --- | --- | --- | --- |
| 401 | `unauthorized` | The token is missing or is not the prefix's | [refusal-unauthorized.json](applications-api-samples/refusal-unauthorized.json) |
| 400 | `actor required` | Twake Pro on every call, the Twake dashboard on a call that is not a `GET` or a `HEAD`: `x-actor` is missing, cannot be decoded or is no address | [refusal-actor-required.json](applications-api-samples/refusal-actor-required.json) |
| 403 | `forbidden` | Twake Pro: the person is not listed as owner or admin of the organization, or the organization is unknown, or the platform has no directory | [refusal-forbidden.json](applications-api-samples/refusal-forbidden.json) |
| 400 | `invalid` | A parameter is wrong: it is not one the route has, it is given twice, its value is none of its words, an instant of the trace's period is not told with its offset, or a statement's month is none | [refusal-invalid.json](applications-api-samples/refusal-invalid.json) |
| 404 | `not found` | The organization or the route does not exist, or a statement's month is before the first or after the current one | [refusal-not-found.json](applications-api-samples/refusal-not-found.json) |
| 502 | `control plane unavailable` | The Twake dashboard: the control plane does not answer | [refusal-control-plane-unavailable.json](applications-api-samples/refusal-control-plane-unavailable.json) |
| 503 | `unavailable` | Twake Pro: the directory does not answer, for a person it has not listed within its cache | [refusal-directory-unavailable.json](applications-api-samples/refusal-directory-unavailable.json) |

A request that the platform's server cannot read gets 400 `bad request`, and a call that fails inside the platform gets 500 `failed`: neither names anything of the failure.

The server's router answers two requests before it reads the token, with Fastify's own body, `{ "error": ..., "code": ..., "message": ..., "statusCode": ... }`, which tells nothing that the token protects: a path whose percent-encoding is malformed gets 400 on any path of the listener, a served prefix or not, and a path parameter of more than 100 characters, such as an organization id, gets 414 under a prefix that is served: the console's own routes have the same limit.
