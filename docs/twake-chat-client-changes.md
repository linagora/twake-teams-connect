# The Twake Chat web client's changes for the Twake Chat tab

A request to the Twake Chat team, for the maintainer to send ([#199](https://github.com/linagora/twake-teams-connect/issues/199)). It lists the seven changes the Twake Chat web client needs so that Teams colleagues use Twake Chat in a tab of Teams, and the contract between that tab and this repository's notification service. Section 6 adds the four changes that the Teams Store's app needs ([#502](https://github.com/linagora/twake-teams-connect/issues/502)).

## 0. The Twake Chat tab

- In an organization that moves to Twake Chat, some people stay on Teams: the Teams colleagues. Their tenant admin installs a Teams app for them, whose personal tab, the Twake Chat tab, shows the whole Twake Chat web client, the list of chats and the open chat, signed in with the Teams colleague's own Twake Chat account ([ADR 0007](adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md), spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)).
- This repository's notification service sends the Teams colleague an activity notification in Teams for each new message or invitation that their Twake Chat notification settings let through, and a click on it opens the chat in the tab. It learns of them as the push gateway of an HTTP pusher that the tab sets on its session.
- This repository writes the Teams app's package ([#198](https://github.com/linagora/twake-teams-connect/issues/198)) and delivers the notification service ([#197](https://github.com/linagora/twake-teams-connect/issues/197)). The changes below are the Twake Chat team's to make, in Twake Chat. They apply only when the client runs in the Teams tab, which a marker in the tab's URL tells it (change 2); elsewhere the client stays as it is.
- The tab shows in Teams on mobile too: on 2026-12-18, in Teams for Android, a tap on an activity notification opened it ([run note](research/2026-12-18-teams-mobile-and-mac-run.md)), and on 2026-12-19, with the agent's changes, the maintainer wrote a message from it ([run note](research/2026-12-19-teams-tab-dev-run.md), section 4). Each change below applies there as well (decision of 2026-12-18, "The Twake Chat tab's changes cover Teams on mobile"). On 2026-12-28 the same held in Teams for iOS, on an iPhone ([run note](research/2026-12-28-teams-tab-one-address-dev-run.md), section 7).

## 1. How to read this page

- A throwaway prototype showed the path, on a local copy of twake-space-chat at `a6df548` that was never pushed. In that copy, commit `3d1d359` holds the prototype's changes, over a commit that holds `a6df548` as it was. The paths and lines below are that copy's, and the maintainer holds it.
- RUN marks what the prototype's runs showed: in Teams on the web, in Chrome, on 2026-12-15 ([run note](research/2026-12-15-teams-tab-prototype-run.md)), and in Teams for Mac on 2026-12-16 ([run note](research/2026-12-16-teams-for-mac-run.md)); and what the dev platform's Teams app showed in Teams for Android on 2026-12-18 ([run note](research/2026-12-18-teams-mobile-and-mac-run.md)); and what the run of #200 showed on the dev platform on 2026-12-19, with the agent's changes on that copy, commits `a72dc14` to `d477a1f` over the prototype's ([run note](research/2026-12-19-teams-tab-dev-run.md)). INFERENCE marks what they suggest without showing it.
- Microsoft's pages cited by their slugs, each with the page's date, were read on 2026-12-15 and are quoted in the [facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md). The pages read on other days carry their own dates.

- The changes are in twake-space-chat's main since 2026-12-31, when the Twake Chat team merged the maintainer's three pull requests: [#1832](https://github.com/linagora/twake-space-chat/pull/1832) holds those of section 2, and two more those of section 6. No version of Twake Chat held them on that day: the last one, v0.37.1, is of 2026-12-24. The first run of #1832 in Teams has a [run note](research/2026-12-27-teams-tab-client-run.md), and so has the run of the three with the notification service, [on one machine](research/2026-12-27-teams-tab-one-address-run.md), then [in Teams](research/2026-12-28-teams-tab-one-address-dev-run.md), on the web, for Mac and for Android.

## 2. The changes

### Change 1: Teams may frame the client

- Ask: when a deployment turns the tab on, add `https://teams.microsoft.com`, `https://*.teams.microsoft.com` and `https://*.cloud.microsoft` to the `frame-ancestors` of the main page and of the `/embed/` routes.
- Why: Teams shows a personal tab's content URL in a frame (create-personal-tab, 2026-11-03), and lists the hosts a tab lets frame it: `*.cloud.microsoft` for every host, `teams.microsoft.com` and `*.teams.microsoft.com` for Teams (tab-requirements, 2026-05-29). Teams also frames the start page of a sign-in in the window it opens (auth-flow-tab, 2026-07-20), and the prototype's start page sits under `/embed/` (change 3). At `a6df548`, the main page sends `frame-ancestors 'none'` (`docker/40-twake-env.sh`, line 91), and the `/embed/` routes let the client itself and Twake Space alone frame them (lines 102 to 106).
- RUN: with these hosts, the tab showed in Teams on the web and in Teams for Mac, whose web view loaded the tab's page.
- RUN, in Teams for Android: a tap on an activity notification opened the tab, which showed the identity provider's sign-in page, while the dev platform's client still sent `frame-ancestors 'none'`. INFERENCE: Teams for Android does not frame the tab's page, so that `frame-ancestors` does not keep it away there, and the client behaves there as on a page of its own: it went on to the identity provider's page, without the window Teams opens (change 3).
- Prototype: `docker/40-twake-env.sh`, lines 89 to 92 and 109: a variable, `TEAMS_FRAME_ANCESTORS`, empty by default, adds the hosts to both policies.

### Change 2: TeamsJS starts the client in Teams

- Ask: when the tab's URL carries the marker, load TeamsJS, version 2.19.0 or later, and call `app.initialize()` before any other TeamsJS call.
- The marker: the tab's content URL is the client's URL with a marker that tells the client it runs in Teams. The prototype used the query parameter `teams`, kept for the frame's session (`src/app/teamsTab.ts`, lines 36 to 45). The Twake Chat team chooses the marker and tells the maintainer. The Teams app's package writes it into the content URL, which is one of the package's settings, so that the package does not wait for the choice (#198; decision of 2026-12-17, "The Twake Chat team chooses the Twake Chat tab's marker").
- Why: Microsoft asks a tab for TeamsJS 2.19.0 or later, and for a call to `app.initialize()` (tab-requirements, 2026-05-29). At `a6df548`, neither `teams-js` nor `microsoftTeams` appears in `src/` or `package.json`.
- RUN: TeamsJS 2.60.0 started the tab in Teams on the web and in Teams for Mac.
- Prototype: `public/index.html`, lines 39 and 40, loads the UMD bundle of TeamsJS 2.60.0 from `public/teams/MicrosoftTeams.min.js`, which leaves the client's lockfile alone; `src/app/teamsTab.ts`, lines 47 to 54, calls `app.initialize()` with a limit of 5 seconds; `src/app/main.tsx`, lines 41 and 42, does it before the app starts.

### Change 3: In Teams, sign in through the window Teams opens

- Ask: in the tab, the sign-in button calls `authentication.authenticate()` with a start page of the client. The window Teams opens loads that page, which goes on to the homeserver's single sign-on; the homeserver comes back to a callback page of the client, which hands its URL to the tab with `authentication.notifySuccess()`. Teams closes the window, and the tab signs in to Matrix with the login token. Neither page starts the client, and neither sends a `Cross-Origin-Opener-Policy`. In the tab, the client skips its hidden frame and its own window.
- Constraints:
  - Teams opens a start page only on a domain among the Teams app's valid domains, the same as the callback page's (auth-flow-tab, 2026-07-20); the package lists the client's host (#198).
  - When the callback comes back, the tab checks the state it gave the start page (auth-flow-tab).
  - Synapse sends the window straight back to the callback page only when the page's URL starts with an entry of `sso.client_whitelist`, and shows a confirmation page otherwise (Synapse v1.160.0, `synapse/handlers/auth.py`, read 2026-12-17). The client's README lists the full URLs of its two callback pages, never the host alone (`README.md`, line 147), so a new callback page needs adding there; the prototype's homeserver listed the client's host alone, and the runs never tried the README's way.
- Why: a sign-in page does not render in a frame, whose cookies are third-party, and browsers block them; a sign-in in a window popped out of the tab escapes that (tab-requirements, 2026-05-29; samesite-cookie-update, 2026-07-13). INFERENCE: a `Cross-Origin-Opener-Policy` on the start or the callback page would cut the window from Teams, which opened it, as the client's own configuration says of its popup (`docker/nginx/embed-headers.conf`, lines 1 to 4, at `a6df548`).
- RUN, the client's own sign-in in Teams on the web:
  - the hidden frame went through the homeserver to the identity provider and never came back, and the tab showed the sign-in screen;
  - the client's own window signed in, the homeserver sent it back to `/embed/callback` with a login token, and the window closed itself; the tab never used the token and stayed on the sign-in screen;
  - INFERENCE: that window, a top-level page of the client's site, handed the callback over a `BroadcastChannel`, which Chrome partitions by top-level site, while the tab is a frame under Teams' site.
- RUN, the window Teams opens: in Teams on the web, it went to the identity provider and back, Teams closed it, and the tab signed in with the login token 11 seconds after the click; in Teams for Mac, the desktop app opened the sign-in page in a window of its own, and the tab signed in.
- Prototype:
  - `src/app/teamsTab.ts`: lines 28 to 35, the start page `/embed/teams-start` and the callback page `/embed/teams-callback`; lines 61 to 73, the window Teams opens; lines 76 to 92, the call to `authenticate()`. The pages sit under `/embed/`, which sends no `Cross-Origin-Opener-Policy` at `a6df548` (`docker/nginx/embed-headers.conf`), where the main page sends `same-origin-allow-popups` (`docker/nginx/security-headers.conf`, line 14).
  - `src/app/main.tsx`, lines 38 and 39: the window Teams opens never starts the app.
  - `src/app/session.tsx`: lines 67 to 78, the tab signs in as the client's framed routes do; lines 917 and 918, no hidden frame; lines 1095 to 1099, the button.
- Ask, for the Twake SSO: in the tab, the client never leaves the page to sign in to the Twake SSO either, as in Twake Space's frame (D39): it skips that sign-in when it starts, and an action that needs it signs in through a window.
- RUN, on the dev platform on 2026-12-19: with changes 1 to 7, the Matrix sign-in through the window Teams opens worked, then the client left the tab's page for the Twake SSO, whose sign-in page refused to show in Teams' frame; with the Twake SSO kept in the frame, the tab showed the chats. The prototype's homeserver had no Twake SSO.
- Trial: `src/app/twakeSso.ts` at `d477a1f`, `staysInFrame()`: the Teams tab joins the client's own `isEmbedded()` for the Twake SSO alone, as the screens read `isEmbedded()` for their layout.

### Change 4: Open the room a deep link names

- Ask: at each start in Teams, read `page.subPageId` from `app.getContext()`, and open the room it names.
- Contract: an activity notification links to the tab with the deep link's `context` set to `{"subEntityId":"<room id>"}`, URL-encoded (spec #188, "The request"), which Teams hands the tab as `page.subPageId`.
- Why: a deep link names an item within a personal tab by the `subEntityId` of its context (deep-link-application, 2026-07-29).
- RUN: clicks on activity notifications opened their rooms in the tab: three rooms in turn in Teams on the web; a group, then a 1:1, in Teams for Mac, where the homeserver saw the client start again after the click. An earlier click in Teams for Mac left the tab on the client's splash (section 4).
- Prototype: `src/app/teamsTab.ts`, lines 95 to 107; `src/app/main.tsx`, line 42.

### Change 5: Pair, and set the pusher

At each start in Teams, once signed in, the tab:

1. Looks for its pusher, the one with the app id `com.linagora.twake_teams_connect.activity` and the pushkey it keeps with its session, among the pushers that `GET /_matrix/client/v3/pushers` lists. That list holds the pushers of every session of the user, and a session tells its own by its pushkey (Synapse v1.160.0, `synapse/rest/client/pusher.py`, read 2026-12-17; decision of 2026-12-17, "The Twake Chat tab tells its own pusher by the pushkey it keeps"). When the pusher is there, the tab is done.
2. Asks for two tokens:
   - a Teams single sign-on token, `authentication.getAuthToken()`;
   - an OpenID token of the homeserver, `POST /_matrix/client/v3/user/{userId}/openid/request_token`, which lasts an hour (Synapse v1.160.0). The tab sends that answer's `access_token`, never its session's own access token.
3. Pairs with the notification service, from the client's origin. The service's host is a setting of the client's deployment.

   ```http
   POST https://<notification service host>/pairings
   Content-Type: application/json

   {"teams_token": "<the Teams single sign-on token>", "openid_token": "<the OpenID token's access_token>"}
   ```

4. On `201`, sets the pusher with `POST /_matrix/client/v3/pushers/set`: the kind `http`, and the answer's `app_id`, `pushkey` and `data` as they come, without a `format`. The format `event_id_only` would send neither the event's type nor the sender's display name (Synapse v1.160.0, `synapse/push/httppusher.py`, read 2026-12-17), and the service ignores a push without them. Synapse also requires `app_display_name`, `device_display_name` and `lang`, the client's own. The tab keeps the pushkey with its session.

The answers of `POST /pairings`, as [docs/architecture.md](architecture.md) records them (decisions of 2026-12-16, "The pairing route's contract" and "The pairing route's settings and metric"):

- `201`, a pairing made, with the pusher to set:

  ```json
  {
    "app_id": "com.linagora.twake_teams_connect.activity",
    "pushkey": "<random, unique to the pairing>",
    "data": { "url": "<the push gateway's URL>" }
  }
  ```

- Every other answer has an empty body:
  - `401`: a token refused, Teams' or the homeserver's alike;
  - `403`: an origin other than the Twake Chat web client's, or none;
  - `400`: a body that is not a request to pair; the route reads 16 KiB at most;
  - `503`: Microsoft's keys, the homeserver or the database did not answer.
- The route answers the client's origin alone, with `Access-Control-Allow-Origin`; its preflight allows `POST`, `DELETE` and the `Content-Type` header, for ten minutes.
- When pairing fails, the chat goes on, and the tab pairs at its next start. The service's logs and metrics tell the bridge admin which token failed, and why.

When the Teams colleague signs out, the tab ends its session's pairing, from the client's origin, with the pushkey it keeps with the session (added on 2026-12-27; decision of that day, "A pairing ends when its Teams colleague signs out, or after a year without a push"):

```http
DELETE https://<notification service host>/pairings
Content-Type: application/json

{"pushkey": "<the pairing's pushkey>"}
```

- The answer is `204`, with an empty body, whether the pushkey had a pairing or not; `400`, `403` and `503` mean what they mean above.
- The tab signs out without waiting for the answer, and a failure tells the Teams colleague nothing: a pairing left behind gets no push, since the homeserver drops the pushers of a session that signs out, and the service erases it after a year without one.

What the service accepts (decision of 2026-12-16, "The pairing route accepts v2.0 Teams tokens that carry the tab's scope"):

- a Teams token only as v2.0, from `https://login.microsoftonline.com/{home tenant}/v2.0`, where the home tenant is the one of the service's settings, or one of its tenant registry's for the Teams Store's app (section 6), for the Teams app's Microsoft Entra app, with `access_as_user` among its scopes. With `getAuthToken()`, Teams asks Microsoft Entra ID for a token of the Teams user (tab-sso-overview, 2026-07-22). Teams' single sign-on sets the Entra app's tokens to v2.0 (tab-sso-register-aad, 2026-11-03), and an API checks a token's audience, tenant, user and scope (claims-validation, 2026-12-05), both pages read on 2026-12-16. The Teams app's manifest names the Entra app in `webApplicationInfo`, and the Entra app exposes the scope with Teams' clients pre-authorized (#198). RUN, on 2026-12-19: the route took Teams' v2.0 tokens, and refused the v1.0 ones that Teams sent until the Entra app asked for v2.0 ([run note](research/2026-12-19-teams-tab-dev-run.md), section 2);
- an OpenID token only when the organization's homeserver, the one that the service's settings or its tenant registry give for the Teams token's tenant, vouches for it, for one of its own users.

Why: a pairing proves both accounts, so that nobody can send their Twake Chat activity to another's Teams feed, and the Teams colleague types nothing (decision of 2026-12-16, "A pairing rests on Teams' single sign-on and the homeserver's OpenID"). Signing out deletes the session's device, and its pushers with it (Synapse v1.160.0, spec #188), which the service does not see: the call above erases what it holds of the session, the Teams colleague's Matrix user id and Teams user id.

Prototype: none, as its activity notifications came from an application service. This repository's black-box suite pairs as the tab will: `test/harness/pairing.ts` (`pairSession`) and `test/harness/matrix-user.ts` (`requestOpenIdToken` and `setHttpPusher`).

### Change 6: Keep the session across restarts of Teams

- Ask: keep doing in the tab what the client does at `a6df548`, the Matrix session kept in IndexedDB under a key the browser cannot export, and checked with `whoami` before use (`README.md`, line 76; `src/adapters/matrix/persistentSession.ts` and `src/adapters/matrix/sessionStore.ts`).
- RUN: in Teams on the web, the tab checked its session seven times, each answered `200`, and asked for no sign-in, also after Teams' browser tab was closed and opened again. In Teams for Mac, after Teams was quit and launched again, the tab showed the Teams colleague's chats without a new sign-in.
- Prototype: no change.

### Change 7: In the tab, ask for no browser notifications

- Ask: in the Teams tab, the client neither asks for the browser's permission to notify (`src/adapters/browser/BrowserNotifier.ts`, line 94) nor shows its prompt about it (`src/ui/NotificationPrompt.tsx` and `src/ui/useUnblockSteps.ts`, with the keys `notifications.prompt` and `notifications.unblock` of `src/locales/en.json` and `fr.json`, from line 944; decision of 2026-12-16, "In the Teams tab, the client asks for no browser notifications").
- Why: the Teams colleague's activity notifications take their place (spec #188). The prompt's steps point at the site's icon left of the address, and Teams for Mac shows no address bar. A tab shows the browser's notifications only once its Teams app's manifest declares `devicePermissions: ["notifications"]` and the user allows them in Teams ([Native device permissions](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/device-capabilities/native-device-permissions), updated 2026-11-30, read 2026-12-16). The prototype's manifest declared none ([Teams for Mac's run](research/2026-12-16-teams-for-mac-run.md), section 3), nor does the manifest that #198 describes.
- RUN: in Teams for Mac, the client's prompt asked to allow notifications through the site's icon left of the address.
- Prototype: no change.

## 3. A question

Spec #188 would have the homeserver set `push.include_content` off where Twake Chat's pushers can do without a push's content, as the notification service reads none of it. At `a6df548`, the web client's Web Push pusher asks for the format `full`, and may show a message's text (`src/adapters/matrix/MatrixPushPusher.ts`, lines 34 and 51). Which of Twake Chat's pushers, the mobile apps' included, read a push's content?

## 4. Seen in the runs, not asked

- At its first start in Teams for Mac, the client took about 1 min 40 s from the tab's page to its modules.
- Once, after a click on an activity notification in Teams for Mac, the client's start stalled, and the client showed its error after the 60 seconds its session worker may take, 65 in a frame (`src/app/deadWorker.ts`, line 12, and `src/app/session.tsx` at `a6df548`); quitting and launching Teams again mended it. The run shows no cause. INFERENCE: a Teams process worn by the tab's reloads, or a TeamsJS call without a time limit, such as the prototype's `app.getContext()`. RUN, in Teams for Windows on 2026-12-29, on an overloaded computer ([run](research/2026-12-29-teams-tab-second-tenant-run.md), section 12): the same error, which a click on a notification does not mend, and Teams' own reload of the tab does. [#1834](https://github.com/linagora/twake-space-chat/pull/1834) adds a button that reloads the tab there.
- The tab's session is a new device of the Teams colleague's account, and the client's banner said the account had neither a recovery key nor a key backup. Encrypted history needs the key backup the client offers (spec #188, "Further Notes").

## 5. What the run in the test tenant waits for

This project's test scenarios T14, a Teams colleague who signs in and chats from the tab, and T15, one activity notification per new message, pass only after a run of the Teams app in the test tenant, with these changes deployed where it runs ([#200](https://github.com/linagora/twake-teams-connect/issues/200)). They passed on 2026-12-19 on the dev platform with the agent's changes, deployed for the run's organization alone ([decisions](decisions.md), 2026-12-19, "The run of #200 uses the agent's changes to the Twake Chat client"). The maintainer needs to know when the Twake Chat team's changes are deployed, with the marker and the client's setting for the notification service's host.

## 6. What the Teams Store's app adds

The Teams Store's app opens one Twake Chat client at one address of LINAGORA's for every organization ([ADR 0014](adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md), spec [#495](https://github.com/linagora/twake-teams-connect/issues/495)). It keeps the seven changes above and adds the four below. An app per home tenant needs none of them.

How to read this section:

- Three pull requests of the maintainer's hold the changes, which the Twake Chat team reviewed, then merged on 2026-12-31: [#1832](https://github.com/linagora/twake-space-chat/pull/1832) for changes 1 to 7, then [#1833](https://github.com/linagora/twake-space-chat/pull/1833) for changes 8 to 10, then [#1834](https://github.com/linagora/twake-space-chat/pull/1834) for change 11. "Merged" names the one that does it.
- "Today" is the client at `058d7be7`, main of twake-space-chat on 2026-12-26, read in its code; the paths and lines are that commit's.
- The rules are those of Microsoft's [Teams Store validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines), updated 2026-10-23, read 2026-12-26. A rule marked "Must fix" blocks a submission: "Your app submission passes Teams Store validation only after you've fixed the issues." One marked "Good-to-fix" does not.

### Change 8: Take the homeserver from the notification service

- Ask: when the deployment names no homeserver, the tab asks the notification service for it before anything else, and signs in there.
- Why: the address is the same for every organization, and each organization has its own homeserver. The Teams token names the tenant, so that nobody has to type or choose a server.
- The route, from the client's origin, which alone may read the answer:

  ```http
  POST https://<notification service host>/homeserver
  Content-Type: application/json

  {"teams_token": "<the Teams single sign-on token>"}
  ```

  - `200`: `{"base_url": "<the homeserver's public URL>", "server_name": "<its server name>", "sign_in_code": "<random>"}`.
  - `404` with `{"error": "tenant_not_served"}`: the token is good, and the tenant registry does not hold its tenant (change 10). A `404` without this body says nothing of the tenant.
  - `400`, `401`, `403` and `503`, with an empty body, mean what they mean for `POST /pairings` (change 5).
- The sign-in window: the page that the window opens gets the `sign_in_code` in its URL, never an address, since anyone can open that page with an address of their choice. It gives the code back to the same route, `{"sign_in_code": "<the code>"}`, and gets `{"base_url", "server_name"}`, or `401` for a code unknown or older than ten minutes. A code serves more than once within its ten minutes, for a person who closes the window and opens it again.
- The sign-in options: the window goes to `GET /_matrix/client/v3/login/sso/redirect` without an identity provider's id, as an id belongs to one homeserver. Synapse then goes straight to its provider when it has one, and shows its own page of choice when it has several (Synapse v1.160.0, `synapse/handlers/sso.py`, read 2026-12-27).
- What each organization's homeserver needs: the callback page of that one address in its `sso.client_whitelist` (change 3).
- Today: the client reads one homeserver at its start, from `HOMESERVER_URL`, then `config.json`, then a default (`src/app/config.ts`, lines 134 to 138), and an added account alone may use another (D373).
- The content security policy: the container names the homeserver among the origins of images and media (`docker/40-twake-env.sh`, lines 84, 91 and 103), and cannot know it here. `connect-src` already allows any `https:` origin (line 48, D385).
- Merged: [#1833](https://github.com/linagora/twake-space-chat/pull/1833). It keeps the last answer, for a start while the service does not answer, and allows the images and media of every `https:` origin in this deployment alone.

### Change 9: Keep one session for each Teams account

- Ask: in the tab, keep the sessions under the Teams account that opened it, the pair of the Teams token's `tid` and `oid`, and show no session of another.
- Why: with one address, Teams opens every organization's tab on the same origin, so in the same storage of the browser. Without this, a person who uses two organizations' Teams, or two people who share a browser, would find in one tab the chats of the other. The two claims only name a drawer of the storage: they prove nothing there, and the homeserver alone decides what a session reads.
- Today: the client keeps one list of accounts for its origin (`src/adapters/matrix/persistentSession.ts`).
- RUN, on a local stack on 2026-12-27: Chrome also keeps the tab's storage apart for each site that shows it, so that a person signs in once at `teams.microsoft.com` and once more at `teams.cloud.microsoft` ([run note](research/2026-12-27-teams-tab-client-run.md)).
- Merged: [#1833](https://github.com/linagora/twake-space-chat/pull/1833).

### Change 10: Say when the organization is not connected, and when the lookup fails

- Ask: three screens.
  - The tenant is not in the registry: the screen says that the organization is not connected to Twake Chat yet and that its Microsoft 365 administrator can ask LINAGORA to connect it, with a link to the app's support page. LINAGORA alone adds a tenant to the registry ([ADR 0014](adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md)). It offers no other homeserver and no personal account (decision of 2026-12-27, "Someone whose organization is not connected gets a contact screen, and the Twake Chat client's changes for the Store are proposed as drafts").
  - Teams gives no token, because the person or their administrator refused the consent or has not given it yet: the screen says that Twake Chat needs it, and offers to try again.
  - The service does not answer: the tab opens on the homeserver of its last start, or says that it could not start, and offers to try again.
- Why: "Apps that depend on external accounts or services must provide a way forward for new users to sign up or contact the app publisher to learn more about the services and get access to the services." (Must fix). The rule wants it in the app's manifest, in the listing's long description and in the first screen of the app.
- Today: the sign-in screen offers one button, and neither a sign-up nor a contact link (`src/ui/LoginScreen.tsx`). The client already reads a `support_url` in its `config.json`.
- Merged: [#1833](https://github.com/linagora/twake-space-chat/pull/1833) for the three screens; [#1834](https://github.com/linagora/twake-space-chat/pull/1834) for the same link under the sign-in button.

### Change 11: Meet the Store's rules on a tab

Each point gives the rule, what the client does today, and the smallest change that meets the rule in the tab. Points 1 to 7 and 11 block a submission; points 8 to 10 do not.

1. A sign that the page loads.
   - "Tabs must respond within two seconds or display a loading message or warning." (Must fix), and "Your app must show a graceful failure message on unsupported browsers and operating systems." (Must fix).
   - Today: `public/index.html` is blank until the client's code runs, and the splash that follows says "Connecting to…" to screen readers alone (`src/ds/SplashLoader/SplashLoader.tsx`, lines 67 to 69). RUN, on a local stack on 2026-12-27: at a first opening on a network of 4 Mbit/s, the first text comes after 2.2 to 2.4 seconds.
   - Change: in the tab, a text in the page itself, before the code, and the same place says when the code cannot start.
2. The four sections.
   - "Bottom rail used for navigation in tabs mustn't conflict with Teams native mobile app navigation." (Must fix), and a left navigation "mustn't include only icons or icons with stacked text" (Must fix); the rule names "hamburger menus" among the ways out.
   - Today: Contacts, Activity, Chat and Settings are four icons with their name below, at the foot of the list (`src/ds/BottomNav/BottomNav.tsx`). On a phone, that bar stands above Teams' own.
   - Change: in the tab, a menu with words instead of the bar.
3. What opens outside Teams.
   - "Button UI text that launches external functionality must include content to indicate the user is taken out of the Teams instance." (Must fix), "Add Pop-out icon to let the users know that they're being navigated outside Teams." (Must fix), and "your app must take explicit user permission to launch the functionality" (Must fix).
   - Today: links in messages, link previews, a meeting's "Join", the cards of files and tasks, "Help and support" and the Twake settings open a browser tab without a pop-out icon, and several without the name of what opens. Scheduling a meeting, creating a task and writing a mail open a browser tab without notice when their own form cannot open in the tab (`src/ui/useScheduleMeeting.tsx`, lines 60 to 62 and 80 to 96). A phone number in a message has no `target`, where Microsoft asks to launch `tel:` "in a new window" (`src/ds/RichText/RichText.tsx`, lines 81 to 111).
   - Change: the pop-out icon and the destination's name on each, and the notice that the client already shows when the browser refuses a tab, in place of each tab that opens by itself.
4. Words that Teams keeps for itself.
   - "App feature names in buttons and other UI text mustn't use terminology reserved for Teams and other Microsoft products. For example, Start meeting, Make call, or Start chat" (Must fix); the rule suggests adding the app's name.
   - Today: "Start a call", "Start call" and "start a chat" (`src/locales/en.json`, lines 1167, 1523, 1539 and 1769).
   - Change: "Start a Twake Chat call" and the like, in the tab.
5. A file that downloads.
   - "Apps must always notify the user before downloading any file or executable on the user's environment." (Must fix); a button that makes the download clear is enough.
   - Today: a click on a file in a message downloads it at once, and only a hover says so (`src/ds/FileChip/FileChip.tsx`).
   - Change: in the tab, a download icon on the file.
6. The way to an account: change 10's link, on the sign-in screen too.
7. Undo.
   - "Users must be able to undo their last action in the tab." (Must fix).
   - Today: only the deletion of a chat can be undone (`src/ui/DeletedChatNotice.tsx`). Deleting a message, leaving a conversation and deleting a folder ask for a confirmation and are then final.
   - Change: the same notice for these three. The homeserver gives back neither a deleted message nor, without a new invitation, a conversation that the person left, so that the tab waits a few seconds before it sends them.
8. The header.
   - "Tabs mustn't have a duplicate header. Remove duplicate logos from the I-frame since the tab framework already displays the app icon and name." (Good-to-fix).
   - Today: a bar of 56 pixels holds Twake Chat's logo and name (`src/ds/AppBar/AppBar.tsx`).
   - Change: no such bar in the tab.
9. Teams' theme.
   - "Tabs must be responsive to Teams themes. When a user changes the theme, the app's theme must reflect the selection." (Good-to-fix).
   - Today: the client has a light, a dark and a high-contrast theme, and does not read Teams' (`src/ui/useThemeMode.ts`).
   - Change: read `app.theme` in Teams' context, and follow its changes.
10. Teams' fonts and components.
    - "Tabs must use Teams styled components such as, Teams fonts, type ramps, color palettes, grid system, motion, tone of voice, whenever possible." (Good-to-fix).
    - Today: the client has Twake's own fonts and components. No change is asked.
11. What overlaps on a phone.
    - "Content mustn't truncate or overlap within the tab." (Must fix).
    - Today: RUN, on an iPhone on 2026-12-28 ([run note](research/2026-12-28-teams-tab-one-address-dev-run.md), section 7): the messages show through the header of the chat. With the keyboard open, that header leaves the tab, and an empty band stays over the keyboard. The notice about a new session leaves its second answer a column one word wide.
    - Change: in the tab, the messages stop at the header and at the message field, the page takes the height that the keyboard leaves, and a notice with several buttons sets them under its words.
    - RUN, with the draft, in Apple's simulator on 2026-12-28 (iOS 27.2): the header and the last message of the chat stay in sight over the keyboard, and the two answers of the notice stand on one row. Not run on an iPhone.

Merged: [#1834](https://github.com/linagora/twake-space-chat/pull/1834) for points 1 to 8 and 11. Nobody has written point 9.

The client already meets these rules, and they need care when a screen changes: no large logo on the sign-in screen, a sign-out that leaves the person signed in to Teams, a way back from each screen, no horizontal scroll of the whole page, neither a price nor the word "free" on a phone (all Must fix). Whether Microsoft's testers take a video meeting or a Twake Drive file for a core scenario, which "must occur within Teams capabilities", is for the submission to tell.

### What a deployment outside Teams keeps

- Without `TEAMS_TAB_ENABLED`, no page may be framed by Teams, and nothing of changes 1 to 10 runs. A deployment that names its homeserver never asks the notification service for one.
- Change 11 shows in the tab alone, so that Twake Chat outside Teams keeps its loading screen without a visible text, a decision of the Twake Chat team (D278), and its files without a download icon.
