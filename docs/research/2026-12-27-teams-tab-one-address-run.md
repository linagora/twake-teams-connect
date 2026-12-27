# One address for every home tenant: the Twake Chat client and the notification service together, 2026-12-27

## 0. How to read this file

- What the first run of the two sides of one address showed ([ADR 0014](../adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md)): the Twake Chat client of the draft pull request [linagora/twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834), at `d80ec774`, and this repository's notification service with a tenant registry, at `96ab4d15`, on one machine, on 2026-12-27 from 10:22 to 10:25, then at 10:40, Paris time. The tests of each side run it against a stand-in of the other.
- Status: partial. A page plays Teams at its address, and the service's simulator plays Microsoft. What Teams does at one address is for the run of [#503](https://github.com/linagora/twake-teams-connect/issues/503).
- LOCAL marks what this stack showed. It proves the client, a homeserver and the notification service together, and nothing of what Teams or Microsoft Graph does.

## 1. What ran

- The client, in its image, with no `HOMESERVER_URL` and a `/config.json` of its own that names no homeserver, and gives LINAGORA's support page as `support_url`.
- The notification service with its tenant registry, which held one home tenant.
- Synapse 1.160.0, with one identity provider for its single sign-on.
- One host for both, as in [deploy.md](../deploy.md#one-service-for-every-home-tenant): a proxy gives the service its three paths, `/pairings`, `/homeserver` and `/_matrix/push/v1/notify`, and the client every other. The homeserver called the push gateway at the service's own address on the machine, and not through that host.

## 2. A home tenant that the registry holds

In a Teams set to French, then to English:

- LOCAL, first opening: the tab shows its sign-in screen, with the homeserver that the service named. Nobody types an address.
- LOCAL, sign-in: the window goes to the identity provider, comes back to `/embed/teams-callback` and closes by itself; the list of chats shows. That was at 10:40, with that page in the homeserver's `sso.client_whitelist`. At 10:22, without it, Synapse showed its page "Continue to your account" first, in English, and the sign-in ended the same way after one more click.
- LOCAL, pairing: the homeserver holds one pusher of the tab, without a `format`, so that the push carries the event's type and the sender's name. The next opening goes straight to the list.
- LOCAL, a message in a chat gives one activity notification of the type `newMessage`, with the sender's name, whose link names the app of the settings and opens that chat. An invitation gives one of the type `newInvitation`.
- LOCAL, sign-out, from the tab's settings: the pusher leaves the homeserver, and the pairing leaves the service's database.

## 3. A home tenant that the registry does not hold

- LOCAL: the tab says that the organization is not connected to Twake Chat yet, in French as in English, with the link of `support_url`.
- LOCAL: once `tenants add` has put the home tenant in the registry, "Check again" on that same screen leads to the sign-in. Neither the service nor the tab starts again.

## 4. What it changed

- The client's image serves a `/config.json` that names a homeserver of LINAGORA's, with which the tab asks the notification service for none. A deployment for every home tenant mounts its own: [deploy.md](../deploy.md#one-service-for-every-home-tenant), step 2.

## 5. What stays to be run, in Teams

- The same journey with an app of a tenant's catalog, on the web, for Mac, for Android and for iOS, with an activity notification in French and in English.
- The push gateway at its public path, called by a homeserver of an organization.
- A home tenant with an app of its own, which goes on getting its activity notifications meanwhile.
