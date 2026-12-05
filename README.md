# twake-teams-connect

A bridge between Twake Chat (Matrix) and Microsoft Teams chats, so that people who moved to Twake Chat keep chatting with the people who stay on Teams, partners in other Microsoft 365 tenants included. It is a proof of concept: [docs/prd.md](docs/prd.md) is its brief and [docs/feasibility.md](docs/feasibility.md) its feasibility study. The words it uses are in [GLOSSARY.md](GLOSSARY.md).

So far, the bridge bot joins a direct chat it is invited to and answers its commands. The Teams side comes with the next tickets of Lot 1.

## Run the stack

With Docker, one command starts the bridge, its Postgres, and a disposable Synapse that loads the registration the bridge produces from its configuration:

```sh
docker compose up --build
```

Synapse answers at `http://localhost:8008`, with the server name `localhost` and open registration. Sign up there with any Matrix client, start a direct chat with `@teamsbot:localhost`, and send `help`: the bridge bot joins and lists its commands, in French.

The bridge serves `/health/live` and `/health/ready` at `http://localhost:8080` and its Prometheus metrics at `http://localhost:9464/metrics`. Its logs are JSON lines on its standard output: `docker compose logs bridge`.

`docker compose down --volumes` stops the stack and deletes its data. The tokens and passwords in `docker-compose.yml` serve this stack only.

## Develop

The bridge needs Node 24 (`.nvmrc`). `npm run check` runs the lint, the format check, the type check, the tests and the build; the tests start Postgres and Synapse in Docker.

```sh
npm ci
npm run check
```

The bridge reads its settings from the environment only: [.env.example](.env.example) lists them all. With a `.env` file next to it:

- `npm run registration` prints the main registration for the homeserver;
- `npm run dev` starts the bridge from its sources;
- `npm run db:generate` writes the migration of a schema change into `drizzle/`.

[docs/architecture.md](docs/architecture.md) records how the bridge departs from ADR 068, the architecture of Twake side services, and [AGENTS.md](AGENTS.md) the rules of the repository.
