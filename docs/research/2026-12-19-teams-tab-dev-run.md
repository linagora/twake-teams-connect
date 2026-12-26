# The Twake Chat tab and its activity notifications on the dev platform, 2026-12-19

## 0. How to read this file

- What the run of [#200](https://github.com/linagora/twake-teams-connect/issues/200) showed on 2026-12-19, from 09:03 to 10:11 Paris time: the Twake Chat tab and the notification service, in Teams on the web, Teams for Mac and Teams for Android, for Marc Petit, the test tenant's Teams colleague.
- RUN marks what the notification service's logs, database and metrics, the phone's usage statistics read over `adb`, the agent's own tab of Teams on the web, or the maintainer saw. INFERENCE marks what the run suggests without showing it.
- Times are Paris time; the service logs UTC, an hour earlier.

## 1. What ran

- The notification service, from the image and the chart of main's build `24a9fd3`, in a release of its own on the dev platform, without the bridge, with a database of its own and a public address of its own for its pairing route ([decisions](../decisions.md), 2026-12-19, "On the dev platform, the notification service runs in a release of its own"). Its readiness answered `{"ready":true,"failing":[]}`: Microsoft took the Teams app's Entra app's credentials.
- The homeserver: the Synapse, v1.160.0, of the dev platform's test organization. Its listener already served the `openid` resource, with `federation`, which the pairing asks; its `ip_range_whitelist` got the push gateway's ClusterIP alone, as [deploy.md](../deploy.md) asks.
- The Twake Chat client: the agent's changes, as the maintainer chose ([decisions](../decisions.md), 2026-12-19, "The run of #200 uses the agent's changes to the Twake Chat client"), on the prototype's local copy of twake-space-chat at `a6df548`, never pushed, over the prototype's commit `3d1d359`:
  - `a72dc14`: change 5, pair and set the pusher (`src/app/teamsTab.ts`, `src/app/matrixSession.ts`, `src/app/session.tsx`, `src/adapters/browser/StorageTeamsTab.ts`, `docker/40-twake-env.sh`); the Teams app package's marker alone, `?teams`, takes the sign-in through the window Teams opens;
  - `e9ff453`: change 7, no browser notifications in the tab (`src/adapters/browser/TeamsTabNotifier.ts`, `src/app/wireChatApp.ts`);
  - `24093c4`: the trial image, whose defaults let Teams frame the page and name the notification service's address (`Dockerfile`);
  - `d477a1f`: the tab stays in its frame for the Twake SSO (`src/app/twakeSso.ts`, section 2).
  The test organization's web client ran the trial image from 08:35, by the organization's values, and `d477a1f` from 09:07. The client's typecheck and lint passed, and the specs of the files changed, `src/app/teamsTab.spec.ts` and `src/app/twakeSso.spec.ts` among them; one spec of meetings failed with or without the changes, on the date.
- The notification service ran from 08:33.
- The dev platform's Teams app, package 1.0.0, installed for Marc Petit since 2026-12-17 ([setup](../setup-m365.md)). Marc Petit's Twake Chat account in the test organization was made that morning by the platform's invitation; the internal user was the maintainer's account of the same organization.

## 2. Teams on the web

- RUN, sign-in: at 09:03, the first sign-in left the tab on the identity provider's page, which refused to show in Teams' frame. After the Matrix sign-in, the client signs in to the Twake SSO too, for the platform's bar, from a hidden frame first, then by leaving the page; at `a6df548` only Twake Space's frame stays (`src/app/twakeSso.ts`, D39), and the prototype's homeserver had no Twake SSO. With `d477a1f`, at 09:08, the sign-in through the window Teams opens showed Marc Petit's Twake Chat in the tab.
- RUN, pairing:
  - the tab's first pairings never reached the service: the browser still resolved the service's new address to the dev platform's wildcard record, which resolvers keep for its 3600 seconds, and the request went to another server. Once the maintainer emptied macOS's and Chrome's caches, it reached the service;
  - the service refused the Teams token on its issuer, at 09:15:58 and 09:23:38. The Teams app's Entra app had `requestedAccessTokenVersion` unset, so Teams sent v1.0 tokens, which the service refuses (`src/notification-service/product/teams-token.ts`). The maintainer set it to 2, under `api` in the Entra admin center's Microsoft Graph manifest, which refused the AAD Graph manifest's name for it, `accessTokenAcceptedVersion`: "Expected property 'accessTokenAcceptedVersion' is not present on resource of type 'ApiApplication'";
  - Teams on the web kept giving the tab its v1.0 token: refusals at 09:32:58, 09:35:30 and 09:35:49, at each start of the tab. A pairing of the same Teams colleague came at 09:57:36. INFERENCE: Teams on the web's session, once its cached token had expired.
- RUN, the session: at 09:15, a new tab of Teams on the web, in the same browser, showed Marc Petit's Twake Chat without a new sign-in.
- RUN, chat both ways, between Marc Petit in the tab and the internal user: messages, an image, reactions each way, an edit and deletions.
- RUN, activity notifications, the service storing each then Graph accepting it, about a second later:
  - the invitation to the 1:1, stored at 09:32:39 and sent at 09:32:41, which the activity feed listed as a new invitation;
  - the internal user's messages, stored at 09:33:19, 09:49:09 and 10:11:09, and sent at 09:33:20, 09:49:10 and 10:11:10, which the feed listed as new messages;
  - none for Marc Petit's own message and image, his deletion, the reactions, the internal user's edit and deletion: the service stored nothing for them, Synapse pushing none of them, as [#194](https://github.com/linagora/twake-teams-connect/issues/194) read in its source.
- RUN, 09:36: from a Teams chat, a click on the activity feed's message item opened the tab on that 1:1.
- RUN: the 21 lines the service logged from its start through 10:11, all at `info`, hold ids, outcomes and checks, and neither the run's texts, nor the accounts' names, nor a token, searched for them and for `eyJ`; `teams_token` shows there as a refusal's reason only.
- RUN, the metrics at the end: `pushes_total` stored 4, duplicate 1, badge 2; `activity_notifications_total` sent 4; `pairings_total` made 2, `teams_token_refused` 5, `bad_request` 2, the agent's own two checks of the route.

## 3. Teams for Mac

- RUN, the maintainer's answers: the sign-in through the window Teams for Mac opens; the activity feed listed the notifications, and a click opened the chat in the tab; after Teams for Mac was quit and launched again, the tab showed the chats without a new sign-in.
- RUN, 09:26:43: the service's first pairing, which the maintainer made in Teams for Mac, Teams on the web's still being refused after it. INFERENCE: Teams for Mac had asked for no token of the app before the manifest's change, and got a v2.0 one.

## 4. Teams for Android

- RUN, the phone's usage statistics: Teams notified on its channel for apps at 09:32:43, 09:37:42, 09:49:11 and 10:11:11, after the service's sends at 09:32:41, 09:33:20, 09:49:10 and 10:11:10. The second came 4 minutes 22 seconds after its send. INFERENCE: the phone held it, asleep, as Android may delay a notification.
- Before the run, at 09:27 and 09:29, the phone notified on Teams' channels for chats and for reactions: the maintainer's first messages went to Marc Petit's Teams chat through the bridge, case 1's path, of which the notification service saw nothing.
- RUN, 09:58, the maintainer's answer of 2026-12-26 to the agent's question on that message: they wrote it on the phone, as Marc Petit, in the Twake Chat tab that Teams for Android showed, with the agent's changes to the client. The tab thus shows a chat there and sends a message. Not recorded: how the tab signed in on the phone.

## 5. One notification for two sessions

- RUN, 10:11:09: with two of Marc Petit's sessions paired, Teams for Mac's and Teams on the web's, one message of the internal user came as two pushes, one per pusher, two milliseconds apart. The service stored one activity notification and told of the second push as one it already had (`duplicate` 1), sent one at 10:11:10, and the phone showed one notification at 10:11:11.

## 6. For case 2

- T14 and T15 pass on the dev platform, in Teams on the web, Teams for Mac and Teams for Android ([test report](../test-report.md)), where the tab's use is the one message of section 4, with the agent's changes to the Twake Chat client: the Twake Chat team's changes must behave as these.
- The client's changes gain one: in the tab, the client never leaves the page for the Twake SSO either ([Twake Chat client's changes](../twake-chat-client-changes.md), change 3).
- A tenant admin sets the token version under `api` in the Microsoft Graph manifest ([setup](../setup-m365.md)); Teams then keeps giving a v1.0 token it holds until that token expires.
- A new host under a wildcard DNS record answers only once the resolvers that hold the wildcard's answer drop it, up to its lifetime.
- Not run: Teams for iOS.
