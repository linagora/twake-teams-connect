# Deploying the bridge, the notification service and the platform

What the bridge admin and the platform do to run the bridge from its chart, next to a Synapse homeserver, and the Twake Chat tab's notification service ([The notification service](#the-notification-service)). [The platform](#the-platform) covers the chart's platform mode, where LINAGORA runs the bridge of each Twake Workplace B2B organization: there, the platform is that service, as the glossary names it. [setup-m365.md](setup-m365.md) covers Microsoft's side: the bridge's app registration, what each tenant admin does, and the Twake Chat tab's Teams app.

## The build

Each build of `main` publishes the image `ghcr.io/linagora/twake-teams-connect:sha-<X>` and the chart `oci://ghcr.io/linagora/twake-teams-connect`, version `0.1.0-sha-<X>`, where `<X>` is the first seven characters of the commit ([architecture.md](architecture.md#delivery)). A deployment pins both from one build: the chart's version `0.1.0-sha-<X>`, and `image.tag: sha-<X>` in the release's values. When production changes builds, `.github/deployed-images` names the new tags, which a weekly run scans for the advisories published since ([architecture.md](architecture.md#the-images-scan)).

Main signs both. Before a deployment takes a build, or a platform copies it to its own registry, check that main's workflow made it, with the [GitHub CLI](https://cli.github.com) signed in and a session on ghcr.io (`docker login ghcr.io`):

```bash
image=ghcr.io/linagora/twake-teams-connect
for tag in sha-<X> 0.1.0-sha-<X>; do
  gh attestation verify "oci://${image}:$tag" --repo linagora/twake-teams-connect \
    --signer-workflow linagora/twake-teams-connect/.github/workflows/image.yml \
    --source-ref refs/heads/main
done
docker buildx imagetools inspect "${image}:sha-<X>" --format '{{.Manifest.Digest}}'
```

The check fails when nothing signs a tag's digest: do not deploy that build. The last line gives the image's digest, `image.digest` in the release's values: the cluster then runs the image you checked, whatever its tag names since. A copy keeps the digest, and with it the signature, when it copies the image as it is:

```bash
docker buildx imagetools create --prefer-index=false \
  --tag <your registry>/twake-teams-connect:sha-<X> "${image}@<the digest>"
```

A build older than the signature (2026-12-31, `docs/decisions.md`) has none, and its chart neither: a deployment that goes back to one cannot check it.

The list of what the image holds, signed too, comes as CycloneDX JSON:

```bash
gh attestation verify "oci://${image}:sha-<X>" --repo linagora/twake-teams-connect \
  --signer-workflow linagora/twake-teams-connect/.github/workflows/image.yml \
  --source-ref refs/heads/main --predicate-type https://cyclonedx.org/bom \
  --format json --jq '.[0].verificationResult.statement.predicate'
```

The chart runs one bridge process at a time, as non-root, on a read-only root filesystem, and always with the Graph adapter.

## The platform's actions

1. **Access to the package**: on 2026-12-06, `ghcr.io` refused an anonymous pull of `linagora/twake-teams-connect`. The cluster pulls the image with a pull secret for `ghcr.io`, named in `imagePullSecrets`, and whoever installs the chart runs `helm registry login ghcr.io` first, as for `docker run` below.
2. **A database**: a Postgres database of the bridge's own. The bridge migrates it when it starts, under a lock. [A managed Postgres](#a-managed-postgres) asks for more in its URL.
3. **The secrets**, in the platform's secret manager, as one Secret whose name goes in `existingSecret`, or under `secretEnv` when the platform fills the release's values from its secret manager. Never in a repository in clear.

   | Variable | Value |
   | --- | --- |
   | `APPSERVICE_AS_TOKEN` | At least 32 random characters, such as `openssl rand -hex 32`'s |
   | `APPSERVICE_HS_TOKEN` | The same, another value |
   | `DOUBLE_PUPPET_AS_TOKEN` | The same, a third value: with it, the bridge acts as each internal user of the allowlist |
   | `DATABASE_URL` | The database's `postgres://` URL |
   | `MICROSOFT_CLIENT_SECRET` | The app registration's client secret ([setup-m365.md](setup-m365.md)), or, in its place, the two below |
   | `MICROSOFT_CLIENT_CERTIFICATE` | The certificate of the app registration's certificate credential, in PEM, instead of a client secret, as the platform's LINAGORA app has one (ADR 0010) |
   | `MICROSOFT_CLIENT_PRIVATE_KEY` | Its private key, in PEM: the bridge stops at startup on a key that is not the certificate's |
   | `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`, kept: a value sealed under another key no longer opens, the links' refresh tokens included, and the bridge stops at startup rather than run with links it cannot use. Give it back the key that sealed them. When that key is lost for good, `update links set broken_at = now() where broken_at is null` in the bridge's database lets it start: each internal user then sends `link` to the bridge bot and signs in again |
   | `SENTRY_DSN` | Optional: where Sentry receives the errors |

   A build from #7 on stops at startup without `DOUBLE_PUPPET_AS_TOKEN`: a release that moves to one needs the value in its Secret first.

4. **The registration**, before the release: the bridge is ready only once the homeserver accepts its token, so the homeserver loads the registration first. The image renders it from the settings the release will have, in an environment file, here `registration.env`: `HOMESERVER_NAME`, `APPSERVICE_ID` (the chart's default is `teams-connect`), `APPSERVICE_URL` (by default the bridge's Service, `http://<release>.<namespace>.svc:8080`, where a homeserver in the same cluster reaches it), `BOT_LOCALPART` and `GHOST_LOCALPART_PREFIX` when the release sets them, and the two tokens, with the values the Secret holds.

   ```sh
   docker run --rm --env-file registration.env ghcr.io/linagora/twake-teams-connect:sha-<X> \
     node dist/homeserver/registration-cli.js > teams-connect.yaml
   ```

   `teams-connect.yaml` names the bridge bot and the ghosts as the bridge's exclusive users, and holds both tokens, as `registration.env` does: the platform keeps both the way it keeps secrets. Synapse loads the files listed under `app_service_config_files` in its configuration ([Registering an Application Service](https://github.com/element-hq/synapse/blob/develop/docs/application_services.md), read 2026-12-06), when it starts ([feasibility study](feasibility.md), §5): the platform adds `teams-connect.yaml` to the list, then restarts the homeserver.

   The double-puppeting registration lets the bridge act as each internal user of the allowlist, so that a message one writes in Teams shows under their own Matrix account (#7). The image renders it from `APPSERVICE_ID`, `BOT_LOCALPART` when the release sets it, `DOUBLE_PUPPET_AS_TOKEN` with the Secret's value, and the release's tenants and allowlist as `TENANTS` and `ALLOWLIST`, in JSON on one line each as `.env.example` writes them, here in `double-puppet.env`.

   ```sh
   docker run --rm --env-file double-puppet.env ghcr.io/linagora/twake-teams-connect:sha-<X> \
     node dist/homeserver/registration-cli.js double-puppet > teams-connect-double-puppet.yaml
   ```

   `teams-connect-double-puppet.yaml` lists each Matrix account of the allowlist in a namespace that is not exclusive, since the accounts are their users' own, and has no URL: Synapse sends nothing to a registration whose `url` is null (read in the source of Synapse v1.160.0 on 2026-12-15). It holds the token, so the platform keeps it as a secret too, and adds it to `app_service_config_files` next to `teams-connect.yaml`. Each change of the allowlist renders it again, and the homeserver loads it anew. Until then, the sign-in URL of a user the loaded registration does not cover opens no sign-in: its page says that the bridge admin has to finish.

   On a Twake Workplace B2B organization, the chat control plane renders the organization's Synapse, and its next render drops a registration added by hand. The registration goes instead in a Secret of the tenant's namespace, key `registration.yaml`, which the Secret `twake-chat-values-<orgId>`, key `values.yaml`, names under `synapse.extraAppServices`; the control plane merges those values over each render, and a forced twake-chat update renders them: `POST /api/v1/deployments/deployment/<orgId>/update` with `{"app": "twake-chat", "version": "<the tenant's chart version>", "force": true}`, the operator token and an `x-actor` header naming the operator (twake-chat-control-plane README, Tenant Values, 5.3.24, read 2026-12-12).

   The double-puppeting registration goes the same way, in a Secret of its own.

   ```yaml
   synapse:
     extraAppServices:
       - name: twakeTeamsConnect
         secretName: twake-teams-connect-registration-<orgId>
       - name: twakeTeamsConnectDoublePuppet
         secretName: twake-teams-connect-double-puppet-<orgId>
   ```

   The twake chart then mounts the Secret on `/synapse/appservices/<name>/` and lists its `registration.yaml` after the chart's own registrations, as it did for the development platform's organization `mmmf3da87`: with the main registration on 2026-12-12, then with the double-puppeting one as a second entry on 2026-12-15, when the organization's Synapse acted with its token as the allowlisted account and refused any other. A list in those values replaces the rendered one whole: an organization with other entries under `synapse.extraAppServices` keeps them in the list.
5. **The release's values**: the build, the pull secret and the Secret, then under `config` the homeserver's client URL and server name, the Twake Chat URL, the app registration's client ID, the tenants and the allowlist, written as YAML. `.env.example` describes each setting; its key under `config` is its variable's name in camel case, `homeserverUrl` for `HOMESERVER_URL`.

   ```yaml
   image:
     tag: sha-<X>
   imagePullSecrets:
     - name: <the pull secret for ghcr.io>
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

   An entry of the allowlist may also carry `preparing`, a list of names among its own `tenants`: the tenants whose account is not ready for the person, of which the bridge bot gives no sign-in URL yet, and says once that the access is being prepared. The platform writes it at each start of the bridges it runs, from what its tenant setups recorded. A bridge outside the platform leaves it out, and its bot then offers every tenant of an entry. The bridge stops at its start on a name that is no declared tenant, or that the entry does not list in `tenants`.

6. **One public HTTPS address**: a DNS name for the Ingress's host, and a certificate for it in `tlsSecretName`. Browsers open the sign-in URLs there, and Entra sends them back to `/signin/callback`; the readers of a file sent from Twake Chat open its file URL under `/files`; Graph posts its change notifications to `/graph/notifications` and its lifecycle events to `/graph/lifecycle`. Graph needs an endpoint "publicly accessible, HTTPS-secured" that answers its validation "within 10 seconds" and each notification "within 3 seconds" ([Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), updated 2026-04-22: [feasibility study](feasibility.md), §4.4). The bridge's Ingress routes `/signin`, `/files` and `/graph` only: the homeserver's transactions, the probes and the metrics stay inside the cluster. An access log of the ingress controller holds the paths of the sign-in URLs and of the file URLs, which open without a sign-in as long as they serve: whoever reads that log can open them, so it is kept from anyone who may not, or leaves these paths out.
7. **The redirect URI**: the sponsor adds `https://<host>/signin/callback` to the app registration's redirect URIs ([setup-m365.md](setup-m365.md), step 2).
8. **The network**. Out of the bridge: HTTPS to `login.microsoftonline.com`, for the sign-ins, the tokens and the readiness check, and to `graph.microsoft.com`; the homeserver; the database; Sentry's host, when `SENTRY_DSN` is set. Into it, on port 8080: the homeserver, which sends its transactions to the bridge's Service, and the ingress controller; on port 9464, Prometheus, if it scrapes the bridge's metrics.

## Checking the deployment

1. **Ready**: `kubectl -n <namespace> port-forward deploy/<release> 8080`, then `curl -s localhost:8080/health/ready` answers `{"ready":true,"failing":[]}`. Until then, `failing` names what does not answer: `database`; `homeserver`, out of reach, refusing the bridge's token or refusing to register the bridge bot, when the registration is not loaded or its tokens are not the Secret's; `teams`, when `login.microsoftonline.com` is out of reach.
2. **The bridge bot**: a Twake Chat user invites `@teamsbot:<server name>` (`config.botLocalpart` names it otherwise) to a direct chat. The bot joins, and answers `help` with its commands.
3. **Graph**: an internal user on the allowlist whose Matrix account exists, which Twake Chat makes when its user first signs in, gets the bot's first message, at the bridge's start or within `config.matrixAccountLookupSeconds`, an hour by default: in the direct chat they have with the bot, or, with an invite, in one it opens, unencrypted; the log line `bridge bot sign-in offers queued` names the chat. They sign in at each sign-in URL it sends, one for each of their tenants not linked yet: two for Alice above. `link` gives the same URLs again. A sign-in URL that answers « Liaison pas encore possible » means the homeserver has not loaded a double-puppeting registration that covers the user, and the logs show `sign-in refused`. The bridge then subscribes to the account's chat messages, and its logs, `kubectl -n <namespace> logs deploy/<release>`, show `subscription created` once Graph has validated the notification URL through the public address, or `subscription call postponed`, with the failure, until it does.

## A managed Postgres

The bridge, the notification service and the platform run on a Postgres that a provider manages, OVHcloud's for example: its clients connect through TLS, and its admin role is not a superuser. On 2026-12-29, on a local Postgres 17.11 that refused connections in clear and gave such a role, the notification service's migrations passed, as did the creation of a bridge's database by the platform, its migrations and its deletion.

- **TLS**: each `postgres://` URL ends with `?sslmode=require`, without which the services connect in clear. It encrypts the connection and does not check the server's certificate. `?sslmode=verify-full` checks the certificate's chain against the authorities that Node trusts, and the server's name against the host of the URL. The platform gives the bridges the options of `PLATFORM_DATABASE_ADMIN_URL`, `sslmode` included.
- **The provider's authority**: `verify-full` accepts the certificate of a provider whose authority is its own, which Node does not know, once the services trust that authority. Put the authority's certificate, as a PEM file, in a Secret or a ConfigMap of the release's namespace, and name it in the values, as `postgresCa.secretName` or as `postgresCa.configMapName` (one of the two), with the key that holds the file:

  ```yaml
  postgresCa:
    secretName: database-ca
    key: ca.crt
  ```

  The bridge, the notification service and the platform mount the file at `/etc/postgres-ca/ca.crt` and set `NODE_EXTRA_CA_CERTS` to it. The platform sets `BRIDGE_NODE_EXTRA_CA_CERTS` too: it starts each bridge with the platform's settings that begin with `BRIDGE_`, without that prefix, and with none of its own variables. While neither name is set, nothing is mounted or set. Node reads the file once, as a process starts (`NODE_EXTRA_CA_CERTS` in the command-line manual that Node 24.21.0 ships, read 2026-12-31), so roll the Deployments out after the file changes, and it trusts the authority for every TLS connection of these processes, Microsoft's included, not for Postgres alone. A URL that names a file itself, `?sslmode=verify-full&sslrootcert=<path>`, has the database connection alone trust it, with no variable, for a file that the deployment mounts by other means. `test/postgres-connections.test.ts` connects to a Postgres whose certificate a test authority signed, each of these ways.
- **The admin role**: OVHcloud's `avnadmin` has `CREATEDB` and `CREATEROLE`, and is not a superuser ([Configure incoming connections](https://github.com/ovh/docs/blob/develop/pages/public_cloud/public_cloud_databases/postgresql_07_prepare_for_incoming_connections/guide.en-gb.md), OVHcloud, read 2026-12-29). That is all the platform asks for. By hand, such a role joins the new role before it makes it a database's owner, which Postgres 16 and later refuse otherwise:

  ```sql
  CREATE ROLE teamsconnect WITH LOGIN PASSWORD '<password>';
  GRANT teamsconnect TO CURRENT_USER;
  CREATE DATABASE teamsconnect OWNER teamsconnect;
  ```

- **A direct connection**, never a pool nor a TCP proxy. The services hold session-level advisory locks, which a pool in transaction mode never supports ([PgBouncer features](https://www.pgbouncer.org/features.html), read 2026-12-29). Each connection also asks Postgres to end its session a minute and a half after its client is lost, so that a service that starts again on another machine finds these locks free: PgBouncer refuses a connection that brings such settings, unless `ignore_startup_parameters` names them ([PgBouncer config](https://www.pgbouncer.org/config.html), read 2026-12-31), and whatever stands between the two answers Postgres in the client's place.
- **The number of connections**: the platform, each bridge and each replica of the notification service opens up to 28, and closes none that is idle before 30 to 60 minutes. On 2026-12-29, the development platform with its one bridge held seven, and a notification service two; on 2026-12-30, a bridge of 200 links under load held 29 at most, on the simulator. OVHcloud allows about 100 for 4 GB of the node's memory ([PostgreSQL capabilities](https://github.com/ovh/docs/blob/develop/pages/public_cloud/public_cloud_databases/postgresql_01_capabilities/guide.en-gb.md), read 2026-12-29). The platform makes each bridge's role with `CONNECTION LIMIT 32`, the 28 of the bridge's pool and 4 for its own reads of the bridge's database, and takes `CONNECT` from `PUBLIC` on the bridge's database, which it does again at each start of the bridge: a bridge made before gets both at its next start, or at the platform's. A server that runs the platform and its bridges needs `max_connections` for 28 for the platform, up to 32 for each bridge and 28 for each replica of the notification service, with what the provider keeps for its own roles, and a bridge that fills its 32 cannot take the others' connections.

## The notification service

The chart runs the notification service, which sends Teams colleagues the Twake Chat tab's activity notifications, when `notificationService.enabled` is true: from the same image, by its own command, as non-root, on a read-only root filesystem, and always with the Graph adapter. Unlike the bridge's, its upgrade starts the new process before it stops the old one, so that the push gateway keeps answering. A sponsor who runs it without the bridge sets `bridge.enabled: false`, and leaves out the bridge's values. [setup-m365.md](setup-m365.md#the-twake-chat-tabs-teams-app) covers its Microsoft Entra app and its Teams app, and [twake-chat-client-changes.md](twake-chat-client-changes.md) what the Twake Chat web client needs for the tab.

1. **A database**: the bridge's, or one of its own. Its tables keep to the schema `notification_service`, apart from the bridge's, and it migrates them when it starts, under a lock. [A managed Postgres](#a-managed-postgres) asks for more in its URL.
2. **Its secrets**, in a Secret of its own, whose name goes in `notificationService.existingSecret`, or under `notificationService.secretEnv`, as for the bridge's.

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | The database's `postgres://` URL |
   | `MICROSOFT_CLIENT_SECRET` | The client secret of the Teams app's Microsoft Entra app, not the bridge's |
   | `SENTRY_DSN` | Optional: where Sentry receives the errors |

3. **Its values**, under `notificationService.config`. `.env.notification-service.example` describes each setting and its default; its key under `config` is its variable's name in camel case, `homeTenantId` for `HOME_TENANT_ID`.

   ```yaml
   notificationService:
     enabled: true
     existingSecret: notification-service-secrets
     config:
       homeTenantId: <the home tenant's id>
       microsoftClientId: <the client ID of the Teams app's Microsoft Entra app>
       microsoftClientSecretEndsOn: '<the day its client secret ends, as 2027-11-29>'
       homeserverUrl: http://synapse.<namespace>.svc:8008
       homeserverName: example.org
       twakeChatUrl: https://chat.example.org
       teamsAppCatalogId: <the Teams app's id in the organization's app catalog>
     ingress:
       enabled: true
       className: <the cluster's ingress class>
       host: notifications.example.org
       tlsSecretName: notification-service-tls
   ```

   The service cannot read when its client secret ends: `microsoftClientSecretEndsOn` tells it, so that it warns thirty days before ([the metrics and the alerts](#the-metrics-and-the-alerts)). Without that day, it says at its start that nothing will.

   The URL that each pusher names, `pushGatewayUrl`, is by default the push gateway behind the notification service's Service, `http://<release>-notification-service.<namespace>.svc:8080/_matrix/push/v1/notify`, where a homeserver in the same cluster reaches it. For a homeserver outside the cluster, `ingress.pushGateway: true` serves the push gateway at the Ingress's host too, and makes that public URL the default.
4. **One public HTTPS address**, for the pairing route, and for the push gateway where the values ask for it: a DNS name for the Ingress's host, and a certificate for it in `tlsSecretName`. The Twake Chat tab pairs there from the browser, at `/pairings`, and the client's deployment names that host ([twake-chat-client-changes.md](twake-chat-client-changes.md), change 5). The probes and the metrics stay inside the cluster, and so does the push gateway without `ingress.pushGateway`.
5. **The homeserver's settings**:
   - **The push gateway's address in `ip_range_whitelist`**, where the pushers name the Service. Synapse's pushers call their push gateway through the HTTP client that applies `ip_range_blacklist` and `ip_range_whitelist` (Synapse v1.160.0, `synapse/push/httppusher.py` and `synapse/server.py`, read 2026-12-17), and the blacklist defaults to the private address ranges, 10.0.0.0/8 among them ([Configuration Manual](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), read 2026-12-17). The notification service's Service has its addresses there, its ClusterIPs, one for each IP family it serves, which `kubectl -n <namespace> get service <release>-notification-service -o jsonpath='{.spec.clusterIPs}'` lists. The list names each alone, as a single address, `/32` in IPv4 and `/128` in IPv6: an address the list names is open to the homeserver's federation and identity server requests too (the same manual), and Synapse refuses a name of which any address is refused (the development stack's homeserver, run of 2026-12-16). The ClusterIPs last as long as the Service: a release uninstalled and installed again gets others, which the list then names.
   - **The `openid` resource**, on a homeserver without federation. The pairing route asks the homeserver, at `HOMESERVER_URL`, whose OpenID token the tab sent, at `/_matrix/federation/v1/openid/userinfo`. A listener serves it with the resource `openid`, which the resource `federation` implies (the same manual): the listener that `HOMESERVER_URL` reaches lists `openid` among its resources, as the development stack's homeserver does with `names: [client, openid]`.
   - **`push.include_content: false`, once the Twake Chat team agrees.** By default, each push carries the event's content, a message's text included, which the notification service never reads. With the setting off, a push still carries the event's type and the sender's display name, which the service needs (Synapse v1.160.0, `synapse/push/httppusher.py`, read 2026-12-17). The setting covers every pusher of the homeserver, the Twake Chat apps' included: whether those do without a push's content is the question that [twake-chat-client-changes.md](twake-chat-client-changes.md), section 3, asks the Twake Chat team.
6. **The network**. Out of the notification service: HTTPS to `login.microsoftonline.com`, for its app token and the keys that sign Teams tokens, and to `graph.microsoft.com`, for the activity notifications; the homeserver; the database; Sentry's host, when `SENTRY_DSN` is set. Into it, on port 8080: the homeserver, when it calls the push gateway through the Service, and the ingress controller, and no other pod; on port 9464, Prometheus, if it scrapes the metrics. The chart adds no NetworkPolicy, since the pods to let in carry the platform's own labels: a platform whose cluster applies network policies keeps other pods away from port 8080 with one of its own. A push whose pushkey is no pairing's changes nothing anyway: the push gateway rejects it.

To check it: `kubectl -n <namespace> port-forward deploy/<release>-notification-service 8080`, then `curl -s localhost:8080/health/ready` answers `{"ready":true,"failing":[]}`. Until then, `failing` names what does not answer: `database`, or `teams`, when Microsoft refuses the Microsoft Entra app's credentials or is out of reach.

### The Teams app's package first

The service sends the activity types that the package of its own version declares, `newMessage` and `newInvitation`, and Graph refuses a type that the package installed for a Teams colleague does not declare. An upgrade from a version whose package declared none, before #508, therefore goes in this order:

1. **The new package**, written by the new image with a higher `TEAMS_APP_VERSION` and the other settings unchanged, which the tenant admin of the home tenant uploads on the app's page ([setup-m365.md](setup-m365.md#its-upload-and-installation), step 4). The service in place keeps sending: its type, `systemDefault`, "remains available, regardless of the activity types listed in your app's manifest" ([teams-send-activityfeednotifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications), updated 2026-11-26, read 2026-12-26).
2. **The time for Teams to update the app** of each Teams colleague, on its own. Microsoft does not say how long that takes, and no run has measured it: a new app shows "after a few hours" (setup-m365.md, step 1), so that a day is prudent. In a Teams that is not in French, the tab's name changes from « Discussions » to "Chats", which shows the new version.
3. **The service**, by the release's image. A rollback to the version before goes without a change of package, since `systemDefault` needs no declaration.

A service that goes ahead of the package gives no activity notification to a Teams colleague who still has the older one: Graph refuses each, with a `400` by inference ([microsoft-events.md](microsoft-events.md#calls-of-the-notification-service)), the logs show `microsoft refused a call` with its status, then `activity notification failed` with the event's id, and `teams_connect_activity_notifications_total{outcome="failed"}` rises. Those activity notifications are lost, since the service sends none of them again.

### One service for every home tenant

The Teams app that LINAGORA publishes in the Teams Store opens one address for every home tenant, that of one Twake Chat web client, and one deployment of the notification service serves them all ([ADR 0014](adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md)). The steps above hold, but for what follows. The tests and the chart's check cover it, and Twake's development platform has run it since 2026-12-28, in Teams on the web, for Mac and for Android ([run](research/2026-12-28-teams-tab-one-address-dev-run.md)), then on 2026-12-29 for a second home tenant, which does not register the app, in Teams on the web, for Windows and for Android ([run](research/2026-12-29-teams-tab-second-tenant-run.md)). The pages cited in this part were read on 2026-12-27.

1. **Its values** name the tenant that registers the app, in place of a home tenant and its homeserver:

   ```yaml
   notificationService:
     enabled: true
     existingSecret: notification-service-secrets
     config:
       microsoftAppTenantId: <LINAGORA's tenant id>
       microsoftClientId: <the client ID of the Teams Store's app's Microsoft Entra app>
       microsoftClientSecretEndsOn: '<the day its client secret ends, which the setup script prints>'
       twakeChatUrl: https://chat.example.org
       teamsAppCatalogId: <the same client ID>
     ingress:
       enabled: true
       className: <the cluster's ingress class>
       host: chat.example.org
       pushGateway: true
   ```

   The service then goes by its tenant registry (step 3), and the chart refuses `homeTenantId`, `homeserverUrl` or `homeserverName` beside `microsoftAppTenantId`. [setup-m365.md](setup-m365.md#the-entra-app-of-the-teams-stores-app) registers the Entra app and makes its secret. `teamsAppCatalogId` is the id in the package's manifest, the Entra app's client ID: "When apps are published to the global store, the id of the app matches the id in the app manifest." ([teamsApp](https://learn.microsoft.com/en-us/graph/api/resources/teamsapp?view=graph-rest-1.0), updated 2026-04-03). A home tenant that has the app from its own org catalog, for a trial or for the Store's testers, knows it by the id that this catalog gave ([Create deep links](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-application), updated 2026-07-29): the registry holds that id for that home tenant alone (step 3).
2. **One host, two Ingresses**, for the service and for a web client whose deployment names no homeserver and names this host as its notification service's ([twake-chat-client-changes.md](twake-chat-client-changes.md), change 8): the service's, whose three paths are exact, `/pairings`, `/homeserver` and `/_matrix/push/v1/notify`, and the web client's, which keeps every other path. The exact ones win over the client's `/`: "precedence will be given first to the longest matching path" ([Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)).
   - The client names no homeserver in either of the two places where it reads one: `HOMESERVER_URL` stays unset, and the `/config.json` that it serves holds no `homeserver`. The image's own names a homeserver of LINAGORA's, with which the tab asks the service for none, so that the deployment mounts a file of its own over `/usr/share/nginx/html/config.json`. Its `support_url` is the page where an organization that is not connected asks to be ([run](research/2026-12-27-teams-tab-one-address-run.md)).
   - The client's Ingress names the host itself, not a wildcard that covers it. INFERENCE: nginx looks for "the exact name" before a wildcard ([Server names](https://nginx.org/en/docs/http/server_names.html)), so that ingress-nginx would give the host to the service alone, and none of the client's pages would answer there.
   - `tlsSecretName` stays empty where the client's Ingress names the certificate: "If more than one Ingress contains a TLS section for the same host, the oldest rule wins." ([How it works](https://kubernetes.github.io/ingress-nginx/how-it-works/), of ingress-nginx). Traefik turns TLS on for each Ingress apart, by an annotation or for a whole entrypoint ([Kubernetes Ingress](https://doc.traefik.io/traefik/reference/routing-configuration/kubernetes/ingress/)): `ingress.annotations` then carries what the client's Ingress has.
3. **Its tenant registry**, which the bridge admin changes with commands in the pod, once the service has started on its database:

   ```sh
   kubectl -n <namespace> exec deploy/<release>-notification-service -- \
     node dist/notification-service/tenants-cli.js add --tenant <the home tenant's id> \
     --server-name example.org --homeserver-url https://matrix.example.org
   ```

   `--server-name` is the server name in the organization's Matrix user ids, and `--homeserver-url` its homeserver's public base URL, over HTTPS and without a path, where the tab signs in from the browser. `list` prints the home tenants, and `remove <the home tenant's id>` takes one out, with its pairings. `add` also takes `--teams-app-catalog-id <the app's id there>` for a home tenant that has the app from its own org catalog: the id that its Teams admin center shows, by which the links of its activity notifications name the app. A Global Administrator of that home tenant adds the package to its catalog, for Teams refuses it from anyone else there ([run](research/2026-12-29-teams-tab-second-tenant-run.md), section 2). The web client's `TEAMS_APP_IDS`, where it is set, names that id too, beside the client ID of step 1. Each prints what it read or did as JSON, or writes on its standard error why it did nothing, as `add` does for a home tenant that the registry holds already. The service goes by a change at once. For an organization that changes homeserver, or whose home tenant goes from its own org catalog's app to the Store's, remove its home tenant, then add it again: its Teams colleagues sign in once more.
4. **What each organization's homeserver needs**, once per organization:
   - the web client's callback page in `sso.client_whitelist`, by its whole URL, `https://chat.example.org/embed/teams-callback`, "so that the user does not have to confirm giving access to their account to the URL" ([Configuration Manual](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html));
   - the `openid` resource at its public base URL (step 5 above): `curl -s 'https://matrix.example.org/_matrix/federation/v1/openid/userinfo?access_token=none'` answers `M_UNKNOWN_TOKEN` where it is served;
   - HTTPS out to `chat.example.org`, where its pushers call the push gateway. `ip_range_whitelist` needs nothing for it, unless the name resolves to a private address for that homeserver;
   - `push.include_content: false`, as in step 5 above.
5. **The network**: out of the service, HTTPS to every homeserver of the registry; into it, on port 8080, the ingress controller alone.
6. **What a tenant admin does**, once the Store lists the app, as a Teams Administrator in the Microsoft Teams admin center:
   - gives their home tenant's id to the organization, for the registry;
   - allows the app. Its package asks for that step ([setup-m365.md](setup-m365.md#the-package-of-the-teams-stores-app)): until then, "it shows as Blocked by publisher in the admin center" ([manage-apps](https://learn.microsoft.com/en-us/microsoftteams/manage-apps), updated 2026-08-18), and "an admin can select Allow in the Manage apps page" ([add-default-install-scope](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/add-default-install-scope), updated 2026-08-14). The same page's "Org-wide app settings" also have to let third-party apps in;
   - installs it for the Teams colleagues ([setup-m365.md](setup-m365.md#its-upload-and-installation), step 3);
   - has a Global Administrator consent to its permissions for everyone, on the app's page, in its Permissions tab ([manage-consent-app-permissions](https://learn.microsoft.com/en-us/microsoftteams/manage-consent-app-permissions), updated 2026-11-30, read 2026-12-29). Without it, Teams asks each Teams colleague, once, at their first opening, and a home tenant that lets nobody consent stops them there ([run](research/2026-12-29-teams-tab-second-tenant-run.md), section 3). No run has shown that tab for this app.
7. **From a home tenant's own app to the Store's**, in this order. Both at once would give each Teams colleague two tabs, and each activity notification twice.
   1. The bridge admin adds the home tenant to the registry, and its organization's homeserver gets what step 4 lists.
   2. The tenant admin allows the Store's app, then deletes the organization's own, on its page: "select More commands > Actions > Delete" ([teams-custom-app-policies-and-settings](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings), updated 2026-10-15), after which "Existing app users also can't use it anymore." (same page). They install the Store's for the same people, who sign in once more, since the tab has another address, and find the same chats.
   3. The bridge admin upgrades the home tenant's own notification service with `microsoftAppTenantId`, set to that home tenant's id, in place of the three settings of its homeserver and home tenant, and leaves its registry empty. Its push gateway then rejects the pushkeys of the app that is gone, on which the homeserver drops their pushers, each at its next push. Uninstalled at once, the release would leave those pushers behind, for the homeserver to go on calling: it goes some days later.

## The platform

The chart runs the platform, which runs the bridge of each Twake Workplace B2B organization as a process of its own ([ADR 0009](adr/0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md), [architecture.md](architecture.md#the-platform)), when `platform.enabled` is true and both `bridge.enabled` and `notificationService.enabled` are false: the platform runs the bridges itself, and the chart then renders nothing of the bridge's or the notification service's. It runs one platform at a time, replaced rather than doubled at an upgrade, from the same image, by its own command, as non-root, on a read-only root filesystem, and its bridges always with the Graph adapter. The image needs its pull secret as for the bridge (step 1 above); the platform creates each bridge's database, registrations and tokens itself, which the bridge's other steps do by hand.

1. **A database** of the platform's own. Its tables keep to the schema `platform`, and it migrates them when it starts, under a lock. Postgres lets every role connect to a database until `CONNECT` is taken from `PUBLIC`, which each bridge's role would then do to this one. The platform does that for the bridges' databases, which it makes. For this one, whoever makes it runs, as its owner, with its name and its role in place of `teamsconnect`:

   ```sql
   REVOKE CONNECT ON DATABASE teamsconnect FROM PUBLIC;
   GRANT CONNECT ON DATABASE teamsconnect TO teamsconnect;
   ```

   The same two statements fit any other database of that server that a bridge's role has no business in, such as the notification service's.
2. **A role that creates the bridges' databases**, with `CREATEROLE` and `CREATEDB`: the platform creates a role and a database `teamsconnect_<id>` for each bridge with it, on that role's server, which each bridge then connects to ([architecture.md](architecture.md#the-platform)). The role need not be a superuser, and [a managed Postgres](#a-managed-postgres) has one like it.
3. **Its secrets**, in a Secret of its own, whose name goes in `platform.existingSecret`, or under `platform.secretEnv`, as for the bridge's.

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | The platform's database's `postgres://` URL |
   | `PLATFORM_ADMIN_TOKEN` | At least 32 random characters, such as `openssl rand -hex 32`'s: the platform admins and their command line call the admin API with it |
   | `PLATFORM_DASHBOARD_TOKEN`, `PLATFORM_TWAKE_PRO_TOKEN` | Optional, each as long and as random as the admin token, and different from it and from each other, or the platform stops at startup: the tokens of the Twake dashboard and of Twake Pro, which read the platform and change it on the internal listener ([Twake Pro and the Twake dashboard](#twake-pro-and-the-twake-dashboard)). An application whose token is not set is not served |
   | `PLATFORM_SECRET_KEY` | `openssl rand -base64 32`, kept: the bridges' tokens and keys, sealed in the platform's database, open under it alone |
   | `PLATFORM_PREVIOUS_SECRET_KEY` | Only while that key changes: the key before it ([A new key for the bridges' secrets](#a-new-key-for-the-bridges-secrets)) |
   | `PLATFORM_DATABASE_ADMIN_URL` | The `postgres://` URL of the role that creates the bridges' databases |
   | `CONTROL_PLANE_TOKEN` | The platform's own token on the chat control plane, at least 16 random characters, such as `openssl rand -hex 32`'s, which the platform checks at startup: the same value as the control plane's `TEAMS_CONNECT_TOKEN`, which the deployment team sets |
   | `BRIDGE_MICROSOFT_CLIENT_CERTIFICATE` | The certificate of the platform's app registration (ADR 0010), in PEM, which every bridge signs in with, and the platform itself reads tenants with: the environment's own, which `scripts/setup-linagora-app.ps1` writes to the environment's OpenBao ([setup-m365.md](setup-m365.md#the-platforms-app-registration)) |
   | `BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY` | Its private key, in PEM, which the script writes there too; or, in place of both, `BRIDGE_MICROSOFT_CLIENT_SECRET`, a client secret |
   | `ONBOARDING_MICROSOFT_CLIENT_ID`, `ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE`, `ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY` | Optional, all three or none, or the platform stops at startup: LINAGORA's onboarding app, with which the platform sets a tenant up in its tenant admin's session ([setup-m365.md](setup-m365.md#the-onboarding-app)). The same script prints the client id, which is no secret and comes here with the two others since `platform.config` has no key for it, and writes the certificate and its private key, in PEM |
   | `SSO_PLATFORM_CLIENT_SECRET` | With the console ([The console](#the-console)): the secret of the platform's confidential client in Twake's SSO, which the SSO's team gives |
   | `LDAP_REST_HMAC_SECRET` | With the console too: the secret of the platform's HMAC credential on Twake Workplace's directory API, ldap-rest, which its team issues ([The console](#the-console), step 3) |
   | `SENTRY_DSN`, `BRIDGE_SENTRY_DSN` | Optional: where Sentry receives the platform's errors, and its bridges' |

4. **Its values**, under `platform.config`. `.env.platform.example` describes each setting and its default; its key under `config` is its variable's name in camel case, `controlPlaneUrl` for `CONTROL_PLANE_URL`.

   ```yaml
   bridge:
     enabled: false
   platform:
     enabled: true
     existingSecret: teams-connect-platform-secrets
     config:
       controlPlaneUrl: https://<the control plane's host>/api/v1/deployments
       controlPlaneActor: <the email address the control plane's audit names as acting>
       bridgeMicrosoftClientId: <the client ID of the platform's app registration, the LINAGORA app's, on the line of the script's output that starts "The app's client id">
     ingress:
       enabled: true
       className: <the cluster's ingress class>
       host: teams-connect.example.org
       tlsSecretName: teams-connect-platform-tls
   ```

   The chart refuses to render without `controlPlaneUrl`, `controlPlaneActor`, `bridgeMicrosoftClientId`, without which no bridge starts, or a public address: `platformPublicUrl`, which is by default `https://` and the Ingress's host. `platformInternalUrl` is by default the internal listener behind the platform's Service, `http://<release>-platform.<namespace>.svc:8081`, where the organizations' homeservers reach their bridges. The platform passes its `BRIDGE_` variables on to every bridge, without the prefix: the chart sets `BRIDGE_TEAMS_ADAPTER` to `graph`, `BRIDGE_MICROSOFT_CLIENT_ID` from `bridgeMicrosoftClientId`, `BRIDGE_LOG_LEVEL` from `bridgeLogLevel`, and the bridges' Sentry environment and release as the platform's; the platform gives each bridge its own addresses, tokens, database, tenants and allowlist.

   A connection URL serves for seven days, unless its tenant is connected or it is revoked first: `platformConnectionUrlLifetimeSeconds`, for `PLATFORM_CONNECTION_URL_LIFETIME_SECONDS`, sets that time in seconds, 604800 by default, and the platform stops at startup on a value that is not a whole number of seconds, or is less than one. A URL asked before the setting changed keeps the time it was given.
5. **Its token on the control plane**, in `CONTROL_PLANE_TOKEN`: with it, the platform lists the organizations whose Twake Chat the control plane deploys, has it put a bridge's registrations on an organization's Synapse or take them off, and reads the organization's status until the control plane's check of the update ended, each call naming `controlPlaneActor` as acting ([architecture.md](architecture.md#the-platform)). The control plane's version has to serve the `teams-bridges` routes: twake-chat-control-plane 5.3.27 or later, deployed before the platform, with its `TEAMS_CONNECT_TOKEN` set to the same value. It registers a bridge only on an organization that runs the twake chart 0.8.20 or later, the first that reads `synapse.extraAppServices`, whose last deployment succeeded and which is not suspended; it deletes one only on an organization in the same state, or one it no longer deploys (its release 5.3.27, read 2026-12-24 on the development platform; docs/decisions.md, 2026-12-24). The platform asks it nothing to delete a bridge that was never registered, whatever the state of its organization (docs/decisions.md, 2026-12-31). A bridge that a platform older than v0.1.0 registered has the entries' and Secrets' names that the control plane gives, so that the control plane takes it off as one of its own.
6. **Its rights**: none on the cluster. The control plane writes the registrations, and the chart gives the platform's pod no ServiceAccount token. The bridges run in the platform's container, as its user, and the image closes each process to the others: a flaw that lets a bridge run code of an attacker's reaches neither the platform's settings nor another bridge's ([ADR 0015](adr/0015-close-each-process-of-the-platforms-container-to-the-others.md), which says what it still reaches). A deployment that sets `NODE_OPTIONS` keeps `--disable-sigusr1` in it, which the image sets, and gives the container no capability: `SYS_PTRACE` alone would undo it.
7. **One public HTTPS address**: a DNS name for the Ingress's host, and a certificate for it in `platform.ingress.tlsSecretName`. Browsers open each bridge's sign-in URLs and file URLs there, under `/bridges/<id>/`, and Entra sends them back to `/signin/callback`, the redirect URI of every bridge's sign-in, `https://<host>/signin/callback` ([setup-m365.md](setup-m365.md)); Graph posts each bridge's change notifications and lifecycle events under `/bridges/<id>/graph/`. A tenant admin opens a connection URL there too, under `/connect/<token>`, and Entra sends them back to `/connect/consent/callback`, then `/connect/signin/callback` ([setup-m365.md](setup-m365.md#connect-a-tenant-through-a-connection-url)): the three redirect URIs of the platform's app registration, which `scripts/setup-linagora-app.ps1` lists. The console's people open `/console` there too ([The console](#the-console)). The Ingress routes `/bridges`, `/connect`, `/signin/callback` and, once `ssoIssuer` is set, `/console` to the public listener, which answers `404` to any other path: the admin API, the homeserver's transactions, the probes and the metrics stay on the internal listener. An access log of the ingress controller holds the paths of the sign-in, file and connection URLs, as the bridge's does, and is kept in the same way. The ingress controller bounds how many requests one address makes, which the platform does not, and ends the requests that come too slowly. Traefik does the first with a [rateLimit](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/ratelimit/) middleware, which `platform.ingress.annotations` names under `traefik.ingress.kubernetes.io/router.middlewares`: 100 requests a second for an address, with bursts of 1,000, leave room for an organization's people behind one address. Graph sends a notification refused so again, for up to four hours ([Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), updated 2026-04-22, read 2026-12-31). Traefik ends by default a request that it could not read whole within 60 seconds (its sources at v3.7.5, read 2026-12-31).
8. **The network**. Out of the platform: the control plane; the Postgres servers of its database and of the bridges'; each organization's homeserver; HTTPS to `login.microsoftonline.com` and `graph.microsoft.com`, for its bridges, and for the tenants it connects, with the app registration it gives its bridges (`MICROSOFT_AUTHORITY_URL` and `MICROSOFT_GRAPH_URL` name them, for a national cloud's); Sentry's host, when `SENTRY_DSN` or `BRIDGE_SENTRY_DSN` is set. Into it, on port 8080, its public listener: the ingress controller; on port 8081, its internal listener: the organizations' homeservers, which send their transactions to the platform's Service, the platform admins' command line, Twake Pro's and the Twake dashboard's back ends ([Twake Pro and the Twake dashboard](#twake-pro-and-the-twake-dashboard)), and Prometheus, which scrapes the platform's metrics and its bridges' at `/metrics` ([The metrics and the alerts](#the-metrics-and-the-alerts)). In a cluster that applies network policies, `platform.networkPolicy.enabled` adds one that leaves port 8080 to anyone and port 8081 to the peers that `platform.networkPolicy.internalFrom` lists, as the policy's own `from` does: list all of these, by the labels of their namespaces and pods, since one that is left out no longer reaches the platform. The admin API asks for its token anyway, as does each application's prefix, and each bridge checks its homeserver's.
9. **Its grace period**, which follows `shutdownDeadlineMs` by ten seconds: the platform stops its bridges, then itself, before Kubernetes kills the pod.
10. **Its resources**: an estimate, since no platform ran yet. The bridge alone used 234 MiB when idle in the development stack on 2026-12-06, and each bridge is a process of the platform's pod, so that `platform.resources` grows with the bridges: the chart's request holds the platform and a bridge, its limit about a dozen.

To check it: `kubectl -n <namespace> port-forward deploy/<release>-platform 8081`, then `curl -s localhost:8081/health/ready` answers `{"ready":true,"failing":[]}`, or names `database` until the platform's database answers, and `publicListener` until its public listener accepts connections. `kubectl -n <namespace> exec deploy/<release>-platform -- env PLATFORM_URL=http://127.0.0.1:8081 node dist/platform/cli.js bridges list` lists the bridges, with their state and their count of links, and `trace list` the changes made to them, newest first, with their author, their targets and how they ended. The same command with `bridges connection-url <bridge id> --role partner` prints the URL that a tenant admin opens to connect their tenant to that bridge, `bridges connection-urls <bridge id>` lists the URLs of the bridge that are still pending, and `bridges revoke-connection-url <bridge id> <connection id>` revokes one ([setup-m365.md](setup-m365.md#connect-a-tenant-through-a-connection-url)).

## A new key for the bridges' secrets

`PLATFORM_SECRET_KEY` seals each bridge's tokens and keys in the platform's database. To change it, because it leaked or because its time has come:

1. Make the new key: `openssl rand -base64 32`.
2. In the platform's Secret, put the key in use under `PLATFORM_PREVIOUS_SECRET_KEY` and the new one under `PLATFORM_SECRET_KEY`, then start the platform again: `kubectl -n <namespace> rollout restart deploy/<release>-platform`, which an upgrade of the release does by itself when the keys are under `platform.secretEnv`.
3. The platform seals each bridge's secrets under the new key before it starts any bridge, and logs `bridge's secrets sealed under the new key` for each, then `the previous key seals no bridge any more`. A platform stopped before that line goes on at its next start. A line `neither key opens the bridge's secrets` names a bridge that a third key sealed, which cannot start: put that key back as the previous one.
4. Remove `PLATFORM_PREVIOUS_SECRET_KEY` from the Secret, and start the platform again.

The bridges' secrets stay the same, so that no link breaks and no organization's Twake Chat restarts: the bridges stop for the platform's two starts alone. A connection under way in Microsoft's pages starts again from its connection URL, and the page of a setup left incomplete no longer shows its update URL: a platform admin or an organization admin makes another. A backup made before the change opens under the previous key alone: keep that key as long as those backups.

## A restore from a backup

The platform's state is in its Postgres server: its own database, and `teamsconnect_<id>` with its role for each bridge. The rest is in its Secret, `PLATFORM_SECRET_KEY` above all, without which no bridge's secrets open. OVHcloud backs a managed Postgres up continuously, and restores it as it was at any moment of the plan's retention, on a new service ([Automated backups](https://github.com/ovh/docs/blob/develop/pages/public_cloud/public_cloud_databases/databases_05_automated_backups/guide.en-gb.md), updated 2026-04-30, and [Restore a backup](https://github.com/ovh/docs/blob/develop/pages/public_cloud/public_cloud_databases/databases_06_restore_backup/guide.en-gb.md), updated 2024-07-31, both read 2026-12-29).

1. **Stop the platform**, so that it writes nothing more: `kubectl -n <namespace> scale deploy/<release>-platform --replicas=0`.
2. **Restore the whole server** on a new one, at the last moment before the damage. Keep the damaged one as long as it answers: step 5 compares them. OVHcloud's copy keeps neither the IP restrictions nor the users of the old service, says the second page: let the cluster reach the new one, then check that `SELECT rolname FROM pg_roles;` names the platform's role and `teamsconnect_<id>` for each bridge. The platform makes a missing bridge's role again as it starts, but not its ownership of its tables, without which the bridge does not start. No run has shown whether the copy keeps the roles made in SQL, as these are: try this step on the staging server before you need it.
3. **Name the new server** in `DATABASE_URL` and `PLATFORM_DATABASE_ADMIN_URL`, in the platform's Secret. Each bridge's address follows the second one, with the role and the password that the backup holds. `PLATFORM_SECRET_KEY` stays the one of the backup's time. If it [changed since](#a-new-key-for-the-bridges-secrets), the one of that time goes in `PLATFORM_PREVIOUS_SECRET_KEY`.
4. **Start the platform**: `kubectl -n <namespace> scale deploy/<release>-platform --replicas=1`. `bridges list` then shows each bridge `running`, with its links.
5. **Make again what the restore undid**, all that came after the moment of step 2:
   - **Links that ended since are back**, and the bridge reads these people's chats again, in their name. If the damaged server still answers, compare `SELECT matrix_user_id, tenant_id FROM links;` in each bridge's database on both servers. The person sends `unlink` to the bridge bot again, or an admin takes them off the allowlist. Someone who linked since links again.
   - **Allowlists and languages** are as they were: make their changes again.
   - **A bridge deleted since is back**: delete it again, first of all. One created since is unknown to the platform, while the control plane keeps its registrations and refuses another bridge for its organization: have them taken away there, through the [two deletion routes](architecture.md), then create the bridge again.
   - **A bridge registered since**, which the backup holds as waiting for its home tenant, is held as never registered: its deletion asks the control plane nothing and leaves the registrations there. Have them taken away as for a bridge created since.
   - **Rooms opened since are forgotten.** Their chats open a second room. In the first one, the bridge bot answers each message that it did not go to Teams, and asks to write in the newest room. A direct chat with the bot opened since is forgotten too: the bot answers no command there, and its person opens another.
   - **Messages.** Each bridge reads again what its links' chats had since: as it starts if the backup is more than four hours old, or else within a day. In Twake Chat, what crossed since can show a second time. In Teams, only a message that waited to go out at the moment of the backup comes twice. One that waited at the moment of the damage never goes out, without a notice.

On 2026-12-29, the platform and one bridge went on from a dump of their server on another one, with the simulator in place of Teams: the link held, and messages crossed both ways ([record](research/2026-12-29-restore-run.md)). A bridge that runs without the platform restores the same way, with its database, its Secret and `DATABASE_URL`.

## The console

The platform serves the console, the web application of the platform admins and the organization admins, at `https://<host>/console` ([architecture.md](architecture.md#the-console)): the image carries it, the platform's Ingress routes `/console` to it, and the platform's chart takes its settings. It is off until `platform.config.ssoIssuer` is set, so that an environment that has no clients in Twake's SSO yet runs as before.

1. **Two clients in Twake's SSO**, which the SSO's team registers for each environment, since LemonLDAP::NG keeps its relying parties in its database and not in git (read 2026-12-20). Their names are the settings' defaults:

   | Client | Settings | What the SSO's team sets |
   | --- | --- | --- |
   | `teams-connect-console`, public | `platform.config.ssoConsoleClientId` | PKCE `S256`, no secret; the scopes `openid email profile`; the redirect URI `https://<host>/console/callback`; the post-logout redirect URI `https://<host>/console/`; the back-channel logout URI `https://<host>/console/api/backchannel-logout`, with the session required; "Bypass logout confirmation" set (`oidcRPMetaDataOptionsLogoutBypassConfirm`), so that the console's sign-out, which hands the SSO the ID token, ends there without a page that asks again; userinfo carrying `sub`, `sid`, `email` and, to show who signs in, `name`; the browser's calls from `https://<host>` allowed at the SSO's discovery, keys, token and userinfo endpoints (CORS) |
   | `teams-connect-platform`, confidential | `platform.config.ssoPlatformClientId`, `SSO_PLATFORM_CLIENT_SECRET` | token introspection of the console's access tokens, whose `aud` must hold `teams-connect-console`; nobody signs in through it |

   The platform sends the confidential client's credentials in Basic form as they are, not percent-encoded, which LemonLDAP reads from every version, since only those from 2.23 decode them: the client's id and secret must hold no percent sign nor colon. The console's access tokens are the ones the platform's introspection and userinfo call vouch for. The SSO's back-channel logout ends a session at the platform for 24 hours, longer than any token of a session lasts; the console's own sign-out ends the access token it signs out with, until that token expires, and leaves the SSO's session to the SSO. The platform keeps both in its database.
2. **Its values**, under `platform.config`, and its secret:

   ```yaml
   platform:
     # holds SSO_PLATFORM_CLIENT_SECRET with the platform's other secrets, which the environment's
     # secret manager fills (OpenBao, for Twake's)
     existingSecret: teams-connect-platform-secrets
     config:
       ssoIssuer: https://<the SSO, as its discovery document names itself>
       platformAdmins:
         - <the email address of a platform admin>
       # what the console proposes when a platform admin creates an organization's bridge: the
       # homeserver's address inside the cluster, and the Twake Chat address (below)
       organizationsHomeserverUrlPattern: http://chat-org-{organization}-twake-synapse.saas-a.svc:8008
       organizationsTwakeChatUrlPattern: https://chat-{organization}.tc-apps.dev.twake.lin-saas.com
   ```

   `.env.platform.example` describes each setting. The chart refuses nothing, and the platform stops at startup on a secret without an issuer, an issuer without a secret, an issuer that is neither HTTPS nor on the machine itself, a confidential client's id or secret that holds a percent sign or a colon, a pattern (below) that is no address, or a console it finds no build of. `platformAdmins` lists the addresses, as the SSO's userinfo gives them, of the people who see every organization; anyone else the SSO vouches for gets the page that says the console is for the organizations' admins, unless Twake Workplace's directory lists them as owner or admin of an organization (the next step). List only addresses of accounts that exist: the directory refuses to give an address that an account holds to another account, which is what lets the console tell people by their address, and an address that no account holds yet is not protected that way: another person's account could take it, and sign in as a platform admin.

   The two patterns are the addresses that follow an organization, which each environment names its own way: `{organization}` stands for the organization's id and `{domain}` for the domain the chat control plane deploys its Twake Chat for. The values above are Twake's development platform's, read on 2026-12-20: the organization `teamsmaudetcloudfaab43` has its homeserver in the Service `chat-org-teamsmaudetcloudfaab43-twake-synapse` of the namespace `saas-a`, and its Twake Chat at `https://chat-teamsmaudetcloudfaab43.tc-apps.dev.twake.lin-saas.com`. Left empty, a pattern proposes nothing and the platform admin types the address.

   The homeserver pattern is also what the bridges created from it follow (#317, [architecture.md](architecture.md#the-platform)): a bridge whose homeserver address was the pattern's when it was created, as the console proposes it and the platform admin leaves it, reaches its organization's homeserver at the address the pattern gives from the platform's next start. When the deployment team renames the organizations' Services, it changes `organizationsHomeserverUrlPattern` in the platform's values and rolls the platform out, which starts it again: each bridge that follows starts at the new address, as the same bridge, with its links, and no organization's Synapse is updated. A bridge whose address a platform admin typed keeps it, and so does every bridge while the pattern is empty. The platform logs `bridge homeserver address changed with its pattern`, with the ids of the bridge and its organization, for each bridge it moves, and `GET /api/bridges/{id}` gives the address in use. A bridge made before the platform kept where its address came from, or while no pattern was set, follows from the first start at which its address is the pattern's: roll the platform out once with the pattern as it stands, and change the pattern for a rename in a later rollout. If one rollout carried the new pattern first, the bridge stays at its old address: put the old pattern back for one start, then the new one. A bridge whose address was typed follows from the moment a platform admin has it follow: `bridges follow-homeserver-pattern <bridge id>` gives it the address the pattern gives, starts its process again at that address, and keeps its links (#430, docs/decisions.md, 2026-12-31). `bridges set-homeserver-url <bridge id> --homeserver-url <url>` sets another address, which the bridge keeps through the changes of the pattern unless it is the pattern's. Both first check that the address answers as a homeserver, with the list of versions and no credential, and refuse it with nothing changed otherwise. They then stop the bridge's process and start it again at the address, and answer once it is ready. The server name does not change, and neither the check nor the bridge's start compares it: an address that is another organization's homeserver, which holds none of the bridge's registrations, leaves the bridge not ready, the command answers `502` at the step `restart` after `PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS`, and the address stays saved. Set the right address with the same command. A homeserver that holds the registrations and serves another server name is not told apart. A bridge that waits for its home tenant takes the address and starts at it with its home tenant. The Twake Chat pattern only proposes its address to the console: a bridge keeps the Twake Chat address it was created with (docs/decisions.md, 2026-12-31).
3. **The directory's credential**, which tells the console who administers an organization: Twake Workplace's directory API, ldap-rest, lists the organizations an address is owner or admin of, and an organization's users. The platform signs its requests with an HMAC credential of its own, which ldap-rest's team issues, as it does for Twake Pro's back end: on the development platform, a line in the deployment repository beside the other services' credentials, and a key in OpenBao. ldap-rest gives a service with such a credential every right unless its deployment limits the services, so that the platform must be unable to write: it makes two reads, and its client has no other method. ldap-rest's plugin `core/auth/authzPerRoute` limits them by route: two rules leave the platform's credential these two reads alone, `<service name>:GET:/api/v1/users/*/organizations` and `<service name>:GET:/api/v1/organizations/*/users`. Every other service then needs rules of its own, since the plugin refuses one that has none ([its page](https://github.com/linagora/ldap-rest/blob/v2.15.5/docs/usage/plugins/auth/authz-per-route.md), read 2026-12-30).

   ```yaml
   platform:
     config:
       ldapRestUrl: http://<ldap-rest's Service>:<its port>
       # defaults to twake-teams-connect-platform
       ldapRestServiceId: <the platform's id on ldap-rest>
       # defaults to 180, at most 300
       ldapRestCacheSeconds: 180
   ```

   and the credential's secret, `LDAP_REST_HMAC_SECRET`, in the Secret of step 2. The address has no path, and the id and the secret hold no colon nor space, which ldap-rest's own reading of a credential would split. The platform stops at startup on an address without a secret and on a secret without an address, and the console has no organization admin while it has neither. It keeps what ldap-rest says for `ldapRestCacheSeconds`, and for no longer, whether ldap-rest answers or not: an organization admin whom the directory stops listing loses the console within that time. While ldap-rest does not answer, nobody gains access through it, and a person it would have to tell about is shown a page that says the platform does not answer, which is no verdict on whether they have a role. A platform admin does not depend on it. ldap-rest tells no more than an address's organizations: it answers an empty list for a person who has none, and, as its code reads, also when its own search of the directory fails, so that a directory in trouble can read as no role.
4. **One public HTTPS address**, the platform's: the console, its settings and its API share its origin, and nothing of them is on the internal listener. The console forbids framing and holds a content security policy that connects to the platform and the SSO's origin alone.
5. **The network**. Out of the platform: HTTPS to the SSO's issuer, for its discovery, its keys, its introspection and its userinfo, and HTTP or HTTPS to ldap-rest; into it, from the SSO: the back-channel logout, at the public address.

To check it: open `https://<host>/console/` in a browser, which goes to the SSO and comes back with the console's home for a platform admin. `curl -s -o /dev/null -w '%{http_code}' https://<host>/console/api/me` answers `401` without an access token.

## Twake Pro and the Twake dashboard

The platform answers Twake Pro and the Twake dashboard on its internal listener, under `/twake-pro` and `/dashboard` ([architecture.md](architecture.md#twake-pro-and-the-twake-dashboard), and [applications-api.md](applications-api.md) for each route and its answers). Each is served only when its token is set, so that an environment that sets neither runs as before, and neither needs the console.

1. **A token for each application**, in the platform's Secret ([The platform](#the-platform), step 3): `PLATFORM_DASHBOARD_TOKEN` for the Twake dashboard and `PLATFORM_TWAKE_PRO_TOKEN` for Twake Pro, each at least 32 random characters, such as `openssl rand -hex 32`'s. The platform stops at startup, naming the setting and never its value, on a token shorter than that and on a token that another of the three is, so that each can be replaced or cut without the others. An application sends its token as a bearer token. Any other token, the command line's and the other application's included, gets `401` on every path of its prefix, and a prefix whose token is not set answers `404`, as any path that is no route does.
2. **What each token reaches.** The Twake dashboard's reaches every organization: the list of those that the chat control plane deploys, each with its bridge and its tenants, and the bridges whose organization it no longer deploys, and one organization, whose bridge it is still told when the control plane does not answer. Twake Pro's reaches one organization at a time, for the person it names in `x-actor`, their address, URL-encoded: the platform asks Twake Workplace's directory whether that person is the organization's owner or admin, and lets in no other, with the same `403` for an organization that exists and one that does not. It reads the organization's bridge and tenants, the connection URLs not used yet, the allowlist with each person's links, and the search of the organization's people. Both change the platform too, each call naming in `x-actor` the person it acts for, whom the trace records: the Twake dashboard's token creates and deletes the bridge of any organization, and Twake Pro's asks for and revokes connection URLs, corrects and disconnects tenants and changes the allowlist, only in an organization that the person administers. The platform takes the person named in `x-actor` at the application's word, so keep both tokens as you keep the admin token: whoever holds the dashboard's can delete any organization's bridge, with its links and its database, and whoever holds Twake Pro's can act for any organization admin whose address they know.
3. **The directory**, for Twake Pro: its address and credential ([The console](#the-console), step 3). Without them the platform serves Twake Pro's prefix and nobody gets in, which it says in its log when it starts. While the directory does not answer, a person that it has not told of within `ldapRestCacheSeconds` gets `503`, and nobody gains access through it. The Twake dashboard does not depend on the directory.
4. **The network**: both applications call the platform's Service on port 8081, `http://<release>-platform.<namespace>.svc:8081`, from inside the cluster. The public listener answers `404` to both prefixes, and the Ingress routes neither.
5. **Each application's side.** The application's server takes two settings together: the address of the platform's Service, above, and the application's own token. Keep each token once in the secret manager, under a key that the platform's release and the application's both read, so that the two never differ. An application that has neither setting never calls the platform, and the Twake dashboard then shows nothing of Microsoft Teams. Twake Pro's section opens one organization at a time, by a flag that the Twake team sets, so that the wiring alone shows it to nobody; opened without the two settings, it says that Microsoft Teams is not activated.
6. **The order.** The platform's release first, with both tokens, then each application's, whose pods have to restart to read the settings. To replace a token, change it in the secret manager, then apply the platform's release and the application's: between the two, the application's calls get `401`. A platform that asks for the agreement (#578) goes with a Twake Pro that shows it: with an older one, an organization that has not accepted it gets no connection URL from Twake Pro, and LINAGORA records its agreement on paper meanwhile. The bridges that run, their tenants, their update URLs and the connection URLs already given are not touched.

To check that the platform's public address serves nothing of this, from outside the cluster and without a token: `curl -s -o /dev/null -w '%{http_code}' https://<host>/dashboard/organizations` and the same for `https://<host>/twake-pro/organizations/<organization id>` answer `404`.

To check it from inside: `kubectl -n <namespace> port-forward deploy/<release>-platform 8081`, then `curl -s -H "Authorization: Bearer $PLATFORM_DASHBOARD_TOKEN" localhost:8081/dashboard/organizations` answers the organizations, and the same call with any other token answers `401`. For Twake Pro, `curl -s -H "Authorization: Bearer $PLATFORM_TWAKE_PRO_TOKEN" -H "x-actor: <the admin's address, URL-encoded>" localhost:8081/twake-pro/organizations/<organization id>` answers the organization for its owner or an admin, and `403` for anyone else.

## The metrics and the alerts

The platform gives its metrics, and those of every bridge it runs, at `/metrics` on its internal listener, port 8081. A bridge's samples carry its id in the label `bridge`, so that Prometheus needs one address however many bridges come and go, and `/bridges/<id>/metrics` gives one bridge's alone. The notification service gives its own at `/metrics` on port 9464. None names a person, a chat or a message.

On a cluster that runs the Prometheus operator, the chart declares both the targets and the alerts, once the values ask for them:

```yaml
monitoring:
  targets: true
  alerts: true
  labels:
    release: obs-stack
```

`labels` holds what the cluster's Prometheus selects its targets and its rules by, which `kubectl get prometheus -A -o yaml` tells in `serviceMonitorSelector` and `ruleSelector`: without it, Prometheus takes neither and says nothing. A cluster without the operator refuses these objects, so that both are off by default: its Prometheus scrapes the two addresses above from its own configuration.

What each alert asks of the platform admin, whom [a page](second-operator.md) trains in about a day, `critical` ones at once and `warning` ones within the working day:

| Alert | What happened | What to do |
| --- | --- | --- |
| `TeamsConnectDown`, critical | Prometheus has had no metrics from the platform, or from the notification service, for five minutes | Read the pod's state and its last lines, `kubectl -n <namespace> logs deploy/<release>-platform --previous` included. The bridges start again with the platform and catch up on what they missed |
| `TeamsConnectNotReady`, critical | The platform or the notification service has failed its probe for ten minutes | `/health/ready` names what fails: the database, the public listener, or, for the notification service, `teams`, when Microsoft refuses the app's credentials or is out of reach |
| `TeamsConnectBridgeCheckFailing`, critical | A bridge has failed one of its three checks for ten minutes: `live`, a worker is stuck; `ready`, it does not reach its database, its homeserver or Microsoft; `metrics`, it does not answer; all three, it does not run | `curl -s localhost:8081/bridges/<id>/health/ready` through a port-forward names what does not answer. For a bridge that does not run, the platform's log says why at each `bridge failed to start`. The platform ends a bridge whose `live` has failed for a minute and a half, and starts it again: when this alert still comes, each new process gets stuck too, and the platform's log says `bridge process stuck, ending it` each time |
| `TeamsConnectBridgeFailing`, critical | A bridge keeps exiting | `bridges list` names it, and the platform's log holds its lines, with its id as `bridge` |
| `TeamsConnectCredentialsRejected`, critical | Microsoft rejects the app's credentials, since its certificate ended or its registration no longer holds it, or refuses the app, which someone disabled or took out of a tenant | For an app that Microsoft itself disabled, [when Microsoft cuts the access](#when-microsoft-cuts-the-access). For its certificate, renew it with `scripts/setup-linagora-app.ps1` ([setup-m365.md](setup-m365.md#renewing-a-certificate-or-a-client-secret)), then restart the platform. No link breaks. Until then, what people write in Twake Chat fails, and the bridge bot tells them; the catch-up brings what came from Teams afterwards |
| `TeamsConnectCredentialEndsSoon`, warning | A certificate of LINAGORA's apps, or the client secret of the Teams app, ends within thirty days: from then on, Microsoft refuses its app, and every bridge stops at once | [Renew it](setup-m365.md#renewing-a-certificate-or-a-client-secret), which stops nothing. The log of the platform, or of the notification service, says it once a day too, and the console's home shows the certificates |
| `TeamsConnectSendQueueStuck`, warning | Messages have waited for Teams for half an hour | `teams_connect_teams_rate_limited_total` tells whether Microsoft throttles the bridge, and its log what each message waits for |
| `TeamsConnectMessagesFailing`, warning | Five messages or more failed within an hour, in one direction | The bridge's log gives each one's cause, with its ids. The bridge bot told the people who wrote in Twake Chat; a later catch-up reads again what came from Teams, which nobody was told of |
| `TeamsConnectActivityNotificationsFailing`, warning | Five activity notifications or more did not reach Teams within an hour | The notification service's log gives Microsoft's answer |

To check it: in Prometheus, `teams_connect_links` gives the links of each bridge, and `up{namespace="<namespace>"}` its targets.

How long the messages take to cross, in each direction, from their posting to their showing on the other side: the time that 95 % of a week's messages stay under, then the share of them that took at most five seconds.

```promql
histogram_quantile(0.95, sum by (le, direction) (increase(teams_connect_message_crossing_seconds_bucket[7d])))

sum by (direction) (increase(teams_connect_message_crossing_seconds_bucket{le="5"}[7d]))
  / sum by (direction) (increase(teams_connect_message_crossing_seconds_count[7d]))
```

A message that waited for its bridge, for Microsoft or for a person to mend their link counts with its whole wait. The history that a portal room opens with does not count.

## The sponsor's bridge on the pilot's first day

What the platform admin does to give the sponsor its bridge, once the platform runs in production ([The platform](#the-platform)) with its console ([The console](#the-console)) and Twake Pro ([Twake Pro and the Twake dashboard](#twake-pro-and-the-twake-dashboard)). The sponsor's own part is in the [admin guide](admin-guide/en/README.md), [in French too](admin-guide/fr/README.md), which its organization admin gets before that day. The commands below run as the ones that check the platform, at the end of [The platform](#the-platform).

The days before, so that the day itself waits for nobody:

1. **The platform answers**: its checks pass, `bridges list` tells no bridge of the sponsor's organization, and the platform admin signs in to the console.
2. **The organization is ready**: the console's Organizations page lists it as Deployed. The control plane registers no bridge on an organization that is suspended, whose last deployment did not succeed, or that runs a twake chart older than 0.8.20: the deployment team mends that first.
3. **LINAGORA's two apps are ready**: `scripts/setup-linagora-app.ps1 -WhatIf`, with production's values, has no change to list ([setup-m365.md](setup-m365.md#the-platforms-app-registration)), and Microsoft shows the LINAGORA app's publisher as verified ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)).
4. **Twake Pro shows the section**: the Twake team opened it for the organization, and the organization admin sees it there.
5. **The people are chosen**: the organization admin has the list of the first people, with the tenants where each has an account and the one email address that these accounts carry ([admin guide](admin-guide/en/README.md#2-decide-who-needs-an-account-where), step 2). One of them can try it with you that day.
6. **The tenant admins are free that day**: the administrator of each tenant holds the Cloud Application Administrator or the Application Administrator role, and the Guest Inviter or the User Administrator role too in a partner tenant that restricts who may invite guests. Each has read the page written for them, [the home tenant](admin-guide/en/home-tenant.md) or [a partner tenant](admin-guide/en/partner-tenant.md).

That day:

1. **Create the bridge.** On the console's Organizations page, select Create the bridge for the organization, check the server name and the two addresses that it proposes, and confirm; or run `bridges create --organization <id> --server-name <name> --homeserver-url <url> --twake-chat-url <url>`. The bridge then waits for its home tenant: it has its database and no registration, so that nothing changed for the organization's people. Its language is French, unless the command names another with `--language`; `bridges set-language` changes it. A file sent from Twake Chat reaches Teams as an address that opens for whoever has it, for seven days: for an organization that refuses this, `bridges set-file-urls <bridge id> --enabled false` keeps the files in Twake Chat, and their author is told.
2. **Have the agreement accepted.** The organization admin accepts it in Twake Pro, for the sponsor, on the page that then asks for the connection URLs: no tenant connects without it. A sponsor that signed it on paper is recorded with `bridges record-agreement <bridge id> --signatory <name> --position <what they are> --signed-on <YYYY-MM-DD>`, and `bridges agreement <bridge id>` tells what was accepted, by whom and when.
3. **Connect the home tenant.** The organization admin asks for its connection URL in Twake Pro, with the people who have an account there, and sends it to the tenant admin. The URL works once, for seven days by default. When the tenant admin's session has connected the tenant, the platform has the control plane register the bridge, which updates the organization's Twake Chat: its Synapse starts again, since it reads its registrations as it starts, and Twake Chat may not answer for a moment. Agree on an hour that suits the sponsor. On Twake's development platform, on 2026-12-21, the bridge ran 23 seconds after the consent ([test-report.md](test-report.md#platform-console)).
4. **Check that it runs.** The console shows the bridge as Running, and `bridges show <bridge id>` tells the state `running`, no `failedStep`, and the home tenant.
5. **Connect each partner tenant**, in the same way, once the bridge runs: a tenant connected while it starts waits for it, and its page may time out though the tenant is connected. The bridge starts again with the tenant in a few seconds, and Synapse does not.
6. **Follow the first person.** The bridge bot writes to each person of the allowlist in Twake Chat. This one opens the sign-in URL that it sends, and signs in to Microsoft with the account of that tenant: the bot confirms the link, and their Teams chats of the last thirty days show as rooms. They write to a Teams user, who answers, and each message shows on the other side. `bridges list` counts the link.

If something stops:

- **The creation**: the console tells the step that failed, as `bridges show` does, and Create again goes on from there.
- **A tenant's session**: the page names each step that it left and the roles that the step needs, and gives an update URL that makes the steps left once the account has one of them.
- **A connection URL**: `bridges connection-urls <bridge id>` tells why a pending one last failed, and `trace list --organization <id>` lists every change and every failure, newest first.
- **A person whose sign-in is refused** used an account of another tenant, or one whose address is not the one of their allowlist entry. The page tells which ([admin guide](admin-guide/en/README.md#what-an-internal-user-sees)), and the organization admin corrects a wrong address in Twake Pro.

To give up, `bridges delete <bridge id>` ends the links, tells the people in Twake Chat, takes the bridge off the organization's Synapse, which starts again, and erases the bridge's database. It cannot be undone. A bridge that was never registered asks the control plane nothing. One that may be registered needs it: while the organization is suspended or its last deployment did not succeed, the command stops at `registrations` with the control plane's reason, and says what to do, which is to unsuspend the organization or have its deployment repaired, then run the command again, which goes on from there. The people keep their rooms with their history, and the app and the guest accounts stay in the tenants until their admins remove them.

The platform reads the bridge's database as the bridge's role, which owns it, and Postgres cancels a statement of that read after 30 seconds, and a wait for a lock after 10. A deletion that fails at its step `links` with `Failed with the code 57014` or `55P03` found a database that does not answer in time. Drop it, `DROP DATABASE "teamsconnect_<bridge id>" WITH (FORCE);`, and run `bridges delete <bridge id>` again, which then ends. The periods of the links that the platform copied stay, and the deletion ends the open ones; those made since the last copy, which `PLATFORM_LINK_PERIODS_COPY_SECONDS` sets, an hour by default, are lost with the database.

## The end of a contract

`bridges delete <bridge id>` ends the service, as above. What the bridge copied stays in the organization's Twake Chat: the portal rooms, with their messages, images and files, belong to the internal users. What becomes of these copies is the sponsor's choice, in writing, since they hold the messages of its partners too, and Microsoft's API terms ask to follow its instruction to return the data or delete them (10(b)):

- **It keeps them**: nothing more to do.
- **It asks for them**: [hand them back](#hand-the-messages-back), which it may ask for at any time.
- **It leaves Twake Chat too**: once handed back, where it asks for them, they go with the organization's Synapse, its media included.
- **It keeps Twake Chat and asks for their deletion**: once the bridge is deleted, [delete them](#delete-the-messages).

[`scripts/copied-rooms.sh`](../scripts/copied-rooms.sh) does both on the organization's Synapse. It needs the access token of a server admin of that Synapse, in `SYNAPSE_ADMIN_TOKEN`, and an address that serves both `/_synapse/admin` and `/_matrix`, such as a port-forward to its Service. `scripts/copied-rooms.sh http://127.0.0.1:<port>` counts the portal rooms, those that closed long ago included, and the ghosts, and changes nothing. It takes only what the bridge bot and the ghosts made under the server name of the token's own account: a room that another server created, or an account of another server, is left alone by the count, the export and the deletion.

### Hand the messages back

1. `scripts/copied-rooms.sh http://127.0.0.1:<port> export <folder to make>` writes the portal rooms into a folder that it makes. `index.html` lists them with the people of each. Each room has a folder of its own, named after its id with the letters, digits, `_` and `-` of it alone: `messages.html` to read in a browser, `messages.json` to take the messages over into another tool, and its images and files. What was deleted in Teams or in Twake Chat is not there, an edited message has its last text, and the reactions are left out. The script tells each file that the homeserver no longer has. One that stopped starts again into another folder.
2. The folder holds private conversations, those of the partners included. Encrypt it, give it to the person that the sponsor named in writing, and delete every copy once they opened it.

The allowlist, the statements and the trace are not in it: the organization admins read them in Twake Pro, the allowlist before the bridge is deleted.

### Delete the messages

1. Tell the sponsor how many rooms go, and that its people lose them, with what they wrote there themselves.
2. `scripts/copied-rooms.sh http://127.0.0.1:<port> delete` deletes each room with its media, then the names and photos of the ghosts. It cannot be undone. One that stopped halfway goes on where it was when it is run again.

An image or a file that someone forwarded to another room goes from that room as well, since both show the same media. People's direct chats with the bridge bot, which hold its notices alone, stay, and so do the backups of the homeserver until they expire. The script uses Synapse's [room](https://element-hq.github.io/synapse/latest/admin_api/rooms.html), [media](https://element-hq.github.io/synapse/latest/admin_api/media_admin_api.html) and [user](https://element-hq.github.io/synapse/latest/admin_api/user_admin_api.html) admin APIs, the deletion of a room in its version 2, which its page calls experimental: `test/end-of-contract.test.ts` runs it on the version that the tests pin.

### When Microsoft cuts the access

Microsoft may suspend an app's access to its APIs when it chooses to (API terms, 10(a)). Nothing crosses any more, each message written in Twake Chat gets a notice that it was not sent, and `TeamsConnectCredentialsRejected` goes off. What was copied stays in Twake Chat, and no link ends: the bridges go on by themselves if Microsoft gives the access back.

1. **Tell each sponsor** the day it stopped, and that its people write in Teams meanwhile, with the licence they keep.
2. **Stop invoicing from that day.** The statements go on counting the links until the bridge is deleted: LINAGORA leaves the days after the cut out of the invoice itself.
3. **If the access does not come back**, [hand the messages back](#hand-the-messages-back) to each sponsor within the time that its contract sets, then delete its bridge. Neither needs Microsoft.
