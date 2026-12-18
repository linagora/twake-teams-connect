# Deploying the bridge and the notification service

What the bridge admin and the platform do to run the bridge from its chart, next to a Synapse homeserver, and the Twake Chat tab's notification service ([The notification service](#the-notification-service)). [setup-m365.md](setup-m365.md) covers Microsoft's side: the bridge's app registration, what each tenant admin does, and the Twake Chat tab's Teams app.

## The build

Each build of `main` publishes the image `ghcr.io/linagora/twake-teams-connect:sha-<X>` and the chart `oci://ghcr.io/linagora/twake-teams-connect`, version `0.1.0-sha-<X>`, where `<X>` is the first seven characters of the commit ([architecture.md](architecture.md#delivery)). A deployment pins both from one build: the chart's version `0.1.0-sha-<X>`, and `image.tag: sha-<X>` in the release's values.

The chart runs one bridge process at a time, as non-root, on a read-only root filesystem, and always with the Graph adapter.

## The platform's actions

1. **Access to the package**: on 2026-12-06, `ghcr.io` refused an anonymous pull of `linagora/twake-teams-connect`. The cluster pulls the image with a pull secret for `ghcr.io`, named in `imagePullSecrets`, and whoever installs the chart runs `helm registry login ghcr.io` first, as for `docker run` below.
2. **A database**: a Postgres database of the bridge's own. The bridge migrates it when it starts, under a lock.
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
   | `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`, kept: a value sealed under another key no longer opens, the links' refresh tokens included |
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

6. **One public HTTPS address**: a DNS name for the Ingress's host, and a certificate for it in `tlsSecretName`. Browsers open the sign-in URLs there, and Entra sends them back to `/signin/callback`; the readers of a file sent from Twake Chat open its file URL under `/files`; Graph posts its change notifications to `/graph/notifications` and its lifecycle events to `/graph/lifecycle`. Graph needs an endpoint "publicly accessible, HTTPS-secured" that answers its validation "within 10 seconds" and each notification "within 3 seconds" ([Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), updated 2026-04-22: [feasibility study](feasibility.md), §4.4). The bridge's Ingress routes `/signin`, `/files` and `/graph` only: the homeserver's transactions, the probes and the metrics stay inside the cluster.
7. **The redirect URI**: the sponsor adds `https://<host>/signin/callback` to the app registration's redirect URIs ([setup-m365.md](setup-m365.md), step 2).
8. **The network**. Out of the bridge: HTTPS to `login.microsoftonline.com`, for the sign-ins, the tokens and the readiness check, and to `graph.microsoft.com`; the homeserver; the database; Sentry's host, when `SENTRY_DSN` is set. Into it, on port 8080: the homeserver, which sends its transactions to the bridge's Service, and the ingress controller; on port 9464, Prometheus, if it scrapes the bridge's metrics.

## Checking the deployment

1. **Ready**: `kubectl -n <namespace> port-forward deploy/<release> 8080`, then `curl -s localhost:8080/health/ready` answers `{"ready":true,"failing":[]}`. Until then, `failing` names what does not answer: `database`; `homeserver`, out of reach, refusing the bridge's token or refusing to register the bridge bot, when the registration is not loaded or its tokens are not the Secret's; `teams`, when `login.microsoftonline.com` is out of reach.
2. **The bridge bot**: a Twake Chat user invites `@teamsbot:<server name>` (`config.botLocalpart` names it otherwise) to a direct chat. The bot joins, and answers `help` with its commands.
3. **Graph**: an internal user on the allowlist writes `link` to the bot, then signs in at each sign-in URL it sends, one for each of their tenants not linked yet: two for Alice above. A sign-in URL that answers « Liaison pas encore possible » means the homeserver has not loaded a double-puppeting registration that covers the user, and the logs show `sign-in refused`. The bridge then subscribes to the account's chat messages, and its logs, `kubectl -n <namespace> logs deploy/<release>`, show `subscription created` once Graph has validated the notification URL through the public address, or `subscription call postponed`, with the failure, until it does.

## The notification service

The chart runs the notification service, which sends Teams colleagues the Twake Chat tab's activity notifications, when `notificationService.enabled` is true: from the same image, by its own command, as non-root, on a read-only root filesystem, and always with the Graph adapter. Unlike the bridge's, its upgrade starts the new process before it stops the old one, so that the push gateway keeps answering. A sponsor who runs it without the bridge sets `bridge.enabled: false`, and leaves out the bridge's values. [setup-m365.md](setup-m365.md#the-twake-chat-tabs-teams-app) covers its Microsoft Entra app and its Teams app, and [twake-chat-client-changes.md](twake-chat-client-changes.md) what the Twake Chat web client needs for the tab.

1. **A database**: the bridge's, or one of its own. Its tables keep to the schema `notification_service`, apart from the bridge's, and it migrates them when it starts, under a lock.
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

   The URL that each pusher names, `pushGatewayUrl`, is by default the push gateway behind the notification service's Service, `http://<release>-notification-service.<namespace>.svc:8080/_matrix/push/v1/notify`, where a homeserver in the same cluster reaches it.
4. **One public HTTPS address**, for the pairing route alone: a DNS name for the Ingress's host, and a certificate for it in `tlsSecretName`. The Twake Chat tab pairs there from the browser, at `/pairings`, and the client's deployment names that host ([twake-chat-client-changes.md](twake-chat-client-changes.md), change 5). The push gateway, the probes and the metrics stay inside the cluster.
5. **The homeserver's settings**:
   - **The push gateway's address in `ip_range_whitelist`.** Synapse's pushers call their push gateway through the HTTP client that applies `ip_range_blacklist` and `ip_range_whitelist` (Synapse v1.160.0, `synapse/push/httppusher.py` and `synapse/server.py`, read 2026-12-17), and the blacklist defaults to the private address ranges, 10.0.0.0/8 among them ([Configuration Manual](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), read 2026-12-17). The notification service's Service has its addresses there, its ClusterIPs, one for each IP family it serves, which `kubectl -n <namespace> get service <release>-notification-service -o jsonpath='{.spec.clusterIPs}'` lists. The list names each alone, as a single address, `/32` in IPv4 and `/128` in IPv6: an address the list names is open to the homeserver's federation and identity server requests too (the same manual), and Synapse refuses a name of which any address is refused (the development stack's homeserver, run of 2026-12-16). The ClusterIPs last as long as the Service: a release uninstalled and installed again gets others, which the list then names.
   - **The `openid` resource**, on a homeserver without federation. The pairing route asks the homeserver, at `HOMESERVER_URL`, whose OpenID token the tab sent, at `/_matrix/federation/v1/openid/userinfo`. A listener serves it with the resource `openid`, which the resource `federation` implies (the same manual): the listener that `HOMESERVER_URL` reaches lists `openid` among its resources, as the development stack's homeserver does with `names: [client, openid]`.
   - **`push.include_content: false`, once the Twake Chat team agrees.** By default, each push carries the event's content, a message's text included, which the notification service never reads. With the setting off, a push still carries the event's type and the sender's display name, which the service needs (Synapse v1.160.0, `synapse/push/httppusher.py`, read 2026-12-17). The setting covers every pusher of the homeserver, the Twake Chat apps' included: whether those do without a push's content is the question that [twake-chat-client-changes.md](twake-chat-client-changes.md), section 3, asks the Twake Chat team.
6. **The network**. Out of the notification service: HTTPS to `login.microsoftonline.com`, for its app token and the keys that sign Teams tokens, and to `graph.microsoft.com`, for the activity notifications; the homeserver; the database; Sentry's host, when `SENTRY_DSN` is set. Into it, on port 8080: the homeserver, which calls the push gateway through the Service, and the ingress controller, and no other pod; on port 9464, Prometheus, if it scrapes the metrics. The chart adds no NetworkPolicy, since the pods to let in carry the platform's own labels: a platform whose cluster applies network policies keeps other pods away from port 8080 with one of its own. A push whose pushkey is no pairing's changes nothing anyway: the push gateway rejects it.

To check it: `kubectl -n <namespace> port-forward deploy/<release>-notification-service 8080`, then `curl -s localhost:8080/health/ready` answers `{"ready":true,"failing":[]}`. Until then, `failing` names what does not answer: `database`, or `teams`, when Microsoft refuses the Microsoft Entra app's credentials or is out of reach.
