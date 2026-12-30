# twake-teams-connect

A bridge between Twake Chat (Matrix) and Microsoft Teams chats, so that people who moved to Twake Chat keep chatting with the people who stay on Teams, partners in other Microsoft 365 tenants included. It is a proof of concept: [docs/prd.md](docs/prd.md) is its brief and [docs/feasibility.md](docs/feasibility.md) its feasibility study. The words it uses are in [GLOSSARY.md](GLOSSARY.md).

It covers two cases:

- **An internal user, on Twake Chat, writes to people who stay on Teams.** Each Teams chat, 1:1 or group, shows in Twake Chat as a portal room, and the bridge writes in Teams under the internal user's name, through the licensed account they have in their organization's tenant or a guest account in a partner's. They link each account once, by signing in to Microsoft. Text, replies, reactions and images cross both ways, and an edit or a deletion made in Teams reaches Twake Chat. A file sent from Twake Chat reaches Teams as a URL that expires. A file attached in Teams, and an edit or a deletion made in Twake Chat, cross where the tenant admin gave the optional permission that each needs.
- **A Teams colleague opens Twake Chat in a tab of Teams**, with a Twake Chat account of their own, and gets its notifications in Teams' activity feed. The tab waits for changes to the Twake Chat web client.

The repository holds three programs. The bridge serves one organization; `TEAMS_ADAPTER` chooses what plays Teams for it, a simulator or Microsoft Graph. The platform runs the bridge of each Twake Workplace organization, makes the connection URLs that tenant admins open, and sets up each tenant in its tenant admin's own session. The notification service sends the tab's notifications.

## Run the stack

With Docker, one command starts the bridge, its Postgres, a disposable Synapse that loads the registration the bridge produces from its configuration, and the notification service of the Twake Chat tab in Teams:

```sh
docker compose up --build
```

Synapse answers at `http://localhost:8008`, with the server name `localhost` and open registration. Sign up there with any Matrix client, start a direct chat with `@teamsbot:localhost`, and send `help`: the bridge bot joins and lists its commands, in French.

The bridge serves `/health/live` and `/health/ready` at `http://localhost:8080` and its Prometheus metrics at `http://localhost:9464/metrics`. Its logs are JSON lines on its standard output: `docker compose logs bridge`.

The notification service, on the bridge's Postgres and a simulator of its own, serves its probes at `http://localhost:8180`, its metrics at `http://localhost:9564/metrics` and its simulator's control surface at `http://localhost:8190`; its logs: `docker compose logs notification-service`. It pairs a Teams colleague at `POST http://localhost:8180/pairings`, with an OpenID token of the stack's Synapse and a single sign-on token from `POST http://localhost:8190/_control/teams-tokens`, sent from the origin `https://chat.example`. Once the pairing's session sets the pusher the answer gives, the stack's Synapse pushes it each new message of another user and each invitation of the Teams colleague, and the simulator lists the activity notifications the service sends at `GET http://localhost:8190/_control/activity-notifications`.

`docker compose down --volumes` stops the stack and deletes its data. The tokens and passwords in `docker-compose.yml` serve this stack only.

### Link a Teams account through the simulator

In the stack, the bridge runs on the Teams simulator, which plays two tenants: Contoso, the home tenant, and Fabrikam, a partner tenant. The allowlist names `@alice:localhost`, whose Teams accounts carry `alice@contoso.test`. Sign up as `alice` on Synapse, then give her an account in each tenant through the simulator's control surface:

```sh
curl -X POST http://localhost:8090/_control/tenants/11111111-1111-1111-1111-111111111111/users \
  -H 'content-type: application/json' -d '{"email": "alice@contoso.test", "type": "Member"}'
curl -X POST http://localhost:8090/_control/tenants/22222222-2222-2222-2222-222222222222/users \
  -H 'content-type: application/json' -d '{"email": "alice@contoso.test", "type": "Guest"}'
```

The bridge bot writes to her first: once her Matrix account exists, when the bridge starts or at its next hourly look, it sends one sign-in URL per tenant in her direct chat with it, or, if she has none, in one it invites her to. Accept the invite, or send `link` to the bot in a chat of your own: it answers with the same. Each URL opens the simulator's sign-in page with her address filled in; signing in there links the account, and the bot confirms the link in the direct chat. `status` shows her links, and `unlink` ends them.

## Deploy

Each build of `main` publishes the image and the Helm chart. [docs/deploy.md](docs/deploy.md) lists what a deployment needs to run the bridge, the notification service and the platform from them, and [docs/setup-m365.md](docs/setup-m365.md) what the sponsor and each tenant admin set up on Microsoft's side. The Twake Chat tab also needs changes in the Twake Chat web client, which [docs/twake-chat-client-changes.md](docs/twake-chat-client-changes.md) asks of the Twake Chat team.

The organization admin of a sponsor follows [docs/admin-guide/](docs/admin-guide/en/README.md), in English and in French, which tells the whole onboarding, from the bridge to the guest accounts, and has a page to forward to each kind of tenant admin.

## Develop

The bridge needs Node 24 (`.nvmrc`). `npm run check` runs the lint, the format check, the type check, the tests and the build; the tests start Postgres and Synapse in Docker.

```sh
npm ci
npm run check
```

The bridge reads its settings from the environment only: [.env.example](.env.example) lists them all. With a `.env` file next to it:

- `npm run registration` prints the main registration for the homeserver, and `npm run registration -- double-puppet` the one that lets the bridge act as the allowlisted users;
- `npm run dev` starts the bridge from its sources;
- `npm run db:generate` writes the migration of a schema change into `drizzle/`.

The notification service reads its own settings, which [.env.notification-service.example](.env.notification-service.example) lists. With a `.env.notification-service` file next to it:

- `npm run dev:notification-service` starts it from its sources;
- `npm run --silent teams-app-package > twake-chat-teams-app.zip` writes the Teams app package, a home tenant's or the Teams Store's, from the settings that `.env.notification-service.example` describes for it;
- `npm run db:generate:notification-service` writes the migration of a change to its schema into `drizzle-notification-service/`.

The partner tenant admin's script, [scripts/setup-partner-tenant.ps1](scripts/setup-partner-tenant.ps1), runs on PowerShell 7, and CI checks it apart, with PSScriptAnalyzer and Pester 5:

```sh
pwsh -c 'Invoke-ScriptAnalyzer -Path scripts -Recurse -Severity Warning, Error'
pwsh -c 'Invoke-Pester -Path scripts'
```

[docs/architecture.md](docs/architecture.md) records how the bridge departs from ADR 068, the architecture of Twake side services, and [AGENTS.md](AGENTS.md) the rules of the repository. [docs/test-report.md](docs/test-report.md) gives the status of the brief's test scenarios, from runs against real Microsoft 365 tenants. [docs/production-readiness.md](docs/production-readiness.md), in French, weighs from them whether a pilot can start, on which conditions, with which risks and at what cost.
