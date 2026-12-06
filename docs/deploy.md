# Deploying the bridge

What the bridge admin and the platform do to run the bridge from its chart, next to a Synapse homeserver. [setup-m365.md](setup-m365.md) covers Microsoft's side: the bridge's app registration, and what each tenant admin does.

## The build

Each build of `main` publishes the image `ghcr.io/linagora/twake-teams-connect:sha-<X>` and the chart `oci://ghcr.io/linagora/twake-teams-connect`, version `0.1.0-sha-<X>`, where `<X>` is the first seven characters of the commit ([architecture.md](architecture.md#delivery)). A deployment pins both from one build: the chart's version `0.1.0-sha-<X>`, and `image.tag: sha-<X>` in the release's values.

The chart runs one process at a time, as non-root, on a read-only root filesystem, and always with the Graph adapter. A cluster that cannot pull from `ghcr.io/linagora` anonymously needs a pull secret, named in `imagePullSecrets`.

## The platform's actions

1. **A database**: a Postgres database of the bridge's own. The bridge migrates it when it starts, under a lock.
2. **The secrets**, in the platform's secret manager, as one Secret whose name goes in `existingSecret`, or under `secretEnv` when the platform fills the release's values from its secret manager. Never in a repository in clear.

   | Variable | Value |
   | --- | --- |
   | `APPSERVICE_AS_TOKEN` | At least 32 random characters, such as `openssl rand -hex 32`'s |
   | `APPSERVICE_HS_TOKEN` | The same, another value |
   | `DATABASE_URL` | The database's `postgres://` URL |
   | `MICROSOFT_CLIENT_SECRET` | The app registration's client secret ([setup-m365.md](setup-m365.md)) |
   | `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`, kept: a value sealed under another key no longer opens, the links' refresh tokens included |
   | `SENTRY_DSN` | Optional: where Sentry receives the errors |

3. **The registration**, before the release: the bridge is ready only once the homeserver accepts its token, so the homeserver loads the registration first. The image renders it from the settings the release will have: `HOMESERVER_NAME`, `APPSERVICE_ID` (the chart's default is `teams-connect`), `APPSERVICE_URL` (by default the bridge's Service, `http://<release>.<namespace>.svc:8080`, where a homeserver in the same cluster reaches it), the two tokens, and `BOT_LOCALPART` and `GHOST_LOCALPART_PREFIX` when the release sets them.

   ```sh
   docker run --rm --env-file registration.env ghcr.io/linagora/twake-teams-connect:sha-<X> \
     node dist/homeserver/registration-cli.js > teams-connect.yaml
   ```

   The registration names the bridge bot and the ghosts as its exclusive users, and holds both tokens: the platform keeps it, as `registration.env`, the way it keeps secrets. Synapse loads each file listed under `app_service_config_files` in its configuration ([Registering an Application Service](https://github.com/element-hq/synapse/blob/develop/docs/application_services.md), read 2026-12-06): the platform adds this one, then restarts the homeserver. The second registration, for double puppeting, comes with #7.
4. **The release's values**: the Secret, then under `config` the homeserver's client URL and server name, the Twake Chat URL, the app registration's client ID, the tenants and the allowlist, written as YAML. `.env.example` describes each setting; its key under `config` is its variable's name in camel case, `homeserverUrl` for `HOMESERVER_URL`.

   ```yaml
   existingSecret: teams-connect-secrets
   config:
     homeserverUrl: http://synapse.<namespace>.svc:8008
     homeserverName: example.org
     twakeChatUrl: https://chat.example.org
     microsoftClientId: <application (client) ID>
     tenants:
       home: { id: <tenant id>, name: Contoso, emailDomains: [contoso.com] }
       partners:
         - { id: <tenant id>, name: Fabrikam, emailDomains: [fabrikam.com] }
     allowlist:
       - { matrixUserId: '@alice:example.org', email: alice@contoso.com, tenants: [Contoso, Fabrikam] }
   ingress:
     enabled: true
     className: <the cluster's ingress class>
     host: teams.example.org
     annotations: {} # such as the certificate issuer's
     tlsSecretName: teams-connect-tls
   ```

5. **One public HTTPS address**, the Ingress's host. Browsers open the sign-in URLs there, and Entra sends them back to `/signin/callback`; Graph posts its change notifications to `/graph/notifications` and its lifecycle events to `/graph/lifecycle`. Graph needs an endpoint "publicly accessible, HTTPS-secured" that answers its validation "within 10 seconds" and each notification "within 3 seconds" ([feasibility study](feasibility.md), §4.4). Only these two paths are public: the homeserver's transactions, the probes and the metrics stay inside the cluster. The app registration's redirect URI is `https://<host>/signin/callback` (setup-m365.md, step 2).
6. **The network**. Out of the bridge: HTTPS to `login.microsoftonline.com`, for the sign-ins, the tokens and the readiness check, and to `graph.microsoft.com`; the homeserver; the database. Into it, on port 8080: the homeserver, which sends its transactions to the bridge's Service, and the ingress controller; on port 9464, Prometheus, if it scrapes the bridge's metrics.

## Checking the deployment

1. **Ready**: `kubectl port-forward deploy/<release> 8080`, then `curl -s localhost:8080/health/ready` answers `{"ready":true,"failing":[]}`. Until then, `failing` names what does not answer: `database`; `homeserver`, out of reach or refusing the bridge's token, when the registration is not loaded or its tokens are not the Secret's; `teams`, when `login.microsoftonline.com` is out of reach.
2. **The bridge bot**: a Twake Chat user invites `@teamsbot:<server name>` (`config.botLocalpart` names it otherwise) to a direct chat. The bot joins, and answers `help` with its commands.
3. **Graph**: an internal user on the allowlist writes `link` to the bot and signs in at the sign-in URL it sends. The bridge then subscribes to the account's chat messages, and logs `subscription created` once Graph has validated both notification URLs through the public address.
