# The Teams tab prototype's run, 2026-12-15

## 0. How to read this file

- What the run of the throwaway tab prototype showed on 2026-12-15, from 16:29 to 17:34 Paris time, against the four questions the maintainer set it ([decisions](../decisions.md), 2026-12-15, "The tab prototype answers four questions, in Teams on the web and on the Mac").
- RUN marks what the prototype's logs showed, the homeserver's access log and the notification service's, or the maintainer's screenshots of Teams. INFERENCE marks what the run suggests without showing it. Microsoft's documentation is in the [facts of 2026-12-15](2026-12-15-teams-tab-facts.md).
- Times are Paris time.

## 1. What ran

- The Twake Chat web client at `a6df548`, in a local copy that is never pushed, built with these changes:
  - `docker/40-twake-env.sh`: a variable adds Teams' hosts, `https://teams.microsoft.com`, `https://*.teams.microsoft.com` and `https://*.cloud.microsoft`, to the `frame-ancestors` of the main page and of the `/embed/` routes.
  - `public/index.html` loads the UMD bundle of TeamsJS 2.60.0, served from `public/teams/`, which leaves the client's lockfile alone.
  - `src/app/teamsTab.ts`, a new file: `?teams=a` or `?teams=b` in the tab's URL marks a tab and its route of sign-in; the tab calls `app.initialize()` and opens the room a deep link names in `page.subPageId`; route B's start and callback pages live under `/embed/`, which has no `Cross-Origin-Opener-Policy`.
  - `src/app/session.tsx`: the tab signs in as the client's framed routes do, while the whole client shows, its list of chats and the open chat. Route A tries the hidden frame, then the client's own window. Route B skips the hidden frame, and its sign-in button calls `authentication.authenticate()`.
  - `src/app/main.tsx`: the window Teams opens for route B never starts the app.
- A stack cut down from the client's end-to-end one: Synapse 1.162.0 and the identity provider Dex, on a test machine behind an HTTPS proxy. Dex holds the Teams colleague's identity, with a password. Two internal users of the homeserver, Paul Martin and Julie Bernard, have no Microsoft account; a script drives them over the Client-Server API.
- A notification service: an application service whose namespace takes in the Teams colleague's account without holding it. For each new message another person writes in one of the colleague's rooms, it calls `sendActivityNotification` with the `systemDefault` type, the text "<name> vous a écrit dans Twake Chat", the preview "Nouveau message de <name>", no message text, and a deep link to the tab with the room in `subEntityId`. It signs in to Graph as the prototype's Microsoft Entra app, under `TeamsActivity.Send.User`.
- The Teams app: manifest 1.17, two personal tabs, "Chat A" for route A and "Chat B" for route B, `webApplicationInfo` naming the prototype's Entra app, and `TeamsActivity.Send.User` as a resource-specific permission of the `Application` type.
- The Entra app: single-tenant, without API permissions, created by a script by 16:30, after the test tenant's admin signed in by device code.
- Teams: Marc Petit, the test tenant's admin, plays the Teams colleague in Teams on the web, at `teams.cloud.microsoft`, in Chrome 159 on macOS.

## 2. Installing the Teams app

- RUN, 16:30: the test tenant's global app setup policy has the upload of custom apps off (`AllowSideLoading` False, read by `Get-CsTeamsAppSetupPolicy` with the MicrosoftTeams module 8.0.0, after a second sign-in by device code). The admin account could not upload the app for itself, as framed, and the maintainer chose the org catalog ([decisions](../decisions.md), 2026-12-15, "The tab prototype's Teams app goes through the org catalog").
- RUN, 16:39: the admin uploaded the package in the Teams admin center, under Teams apps, Manage apps. The app's page showed it available to one user, Marc Petit.
- RUN: at 16:48, "Built for your org" in Marc Petit's Teams was still empty. By 16:57 the app was there and its tab open: 18 minutes after the upload, where Microsoft says an app the admin uploads reaches the organization's users "after a few hours" ([teams-custom-app-policies-and-settings](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings), page of 2026-10-15, read on 2026-12-15).
- RUN: the admin center gave the app an id other than its manifest's. Microsoft's page on deep links gives the org catalog id for an app of the org catalog ([deep-link-application](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-application), page of 2026-07-29, read on 2026-12-15). The notification service's links carried that id, and they opened the tab.

## 3. Signing in

- RUN, route A, 16:57:44: at the tab's first load, the hidden frame went through the homeserver to the identity provider and never came back, and the tab showed the client's sign-in screen. INFERENCE: Dex asked for a password the frame cannot give, as the framing expected ([decisions](../decisions.md), 2026-12-15, "The tab prototype runs on a copy of the client's end-to-end stack until Lot 6 is specified").
- RUN, route A, 16:59:31 to 16:59:50: the button opened the client's own window. Marc Petit signed in there, the homeserver sent the window back to `/embed/callback` with a login token at 16:59:50, and the window closed itself. The tab never used the token: the homeserver saw no login from it, and the tab stayed on the sign-in screen. **Route A fails in Teams on the web.**
- INFERENCE: the window, a top-level page of the client's site, handed its callback over a `BroadcastChannel`, which Chrome partitions by top-level site; the tab, a frame under Teams' site, listened in another partition ([facts of 2026-12-15](2026-12-15-teams-tab-facts.md), §6, first hypothesis).
- RUN, route B, 17:01:18 to 17:01:29: the button called `authentication.authenticate()`. Teams opened its window on route B's start page, which went on to the identity provider. Back at 17:01:28 on route B's callback page, which called `notifySuccess()`, Teams closed the window, and the tab signed in with the login token at 17:01:29. The tab then showed the whole client. **Route B passes in Teams on the web.**
- RUN: the session held. The client keeps it in the browser and checks it with `whoami` before use (`src/adapters/matrix/persistentSession.ts` and `sessionStore.ts` at `a6df548`). From 17:02:50 to 17:10:01 the tab made that check seven times, each answered `200`, and asked for no sign-in: three as the client's first-run wizard ended, two at 17:05 and one at 17:08:56, around the clicks on notifications and the reload asked of the maintainer, and one at 17:10:01, after Teams' browser tab was closed and opened again, as the maintainer confirmed.

## 4. Chatting

- RUN: the tab showed the internal users' messages in three rooms. Paul Martin made the first with Marc Petit at 16:50, and the script joined Marc Petit's account to it through the notification service's application service. At 17:06, Paul Martin opened a 1:1 with Marc Petit and a group with Julie Bernard and Marc Petit, and the tab joined both at 17:06:21 and 17:06:22; the run does not show whether Marc Petit accepted them or the client joined them itself.
- RUN: in the first room, the maintainer's screenshot of 17:06:31 shows Paul Martin's text, marked as edited and with a reaction, his image and PDF, and his deleted message. Marc Petit answered Paul Martin in the 1:1 from the tab at 17:09:13, an answer Paul Martin's script read.

## 5. Activity notifications

- RUN, 16:50:04: before the app was installed for Marc Petit, Graph refused the notification with `403`: "Missing role permissions on the request. API requires one of 'TeamsActivity.Send, TeamsActivity.Send.User'".
- RUN, 17:02:17 to 17:07:44: five new messages of the internal users gave five notifications, and Graph answered `204` to each: a text, an image and a PDF in the first room, a text in the 1:1, and Julie Bernard's text in the group. Teams' activity feed showed five, one each, titled "Paul Martin vous a écrit dans Twake Chat" or "Julie Bernard vous a écrit dans Twake Chat". The edit, the reaction and the deletion gave none, and neither did Marc Petit's own answer.
- RUN: the maintainer's screenshots of 17:05:26 and 17:06:31 show the tab open in the activity feed's pane, before and after the image and the PDF of 17:06, whose notifications came all the same. The run does not record whether Teams also showed a banner.
- RUN: in Teams on the web, a click on a notification opened the tab in the activity feed's pane, on the notification's room: the first room, then the 1:1, then the group.

## 6. Not run

- Teams for Mac, version 26304.1206.5384.1209: at 17:34, the desktop app showed an empty window, and Marc Petit could not sign in there. Neither route, the notifications nor their clicks have run in it. It ran on 2026-12-16, once installed again: [Teams for Mac's run](2026-12-16-teams-for-mac-run.md).
- Teams on mobile, installing the app for every Teams colleague, linking accounts in numbers and Teams' single sign-on stay out of the prototype, as framed.

## 7. For the Lot 6 specification

- The client changes route B needs, for the Twake Chat team: Teams' hosts in `frame-ancestors`, TeamsJS and `app.initialize()`, a sign-in through `authentication.authenticate()` with start and callback pages that are not cut from their opener, and a deep link that opens a room.
- The client's own window did not reach a tab under Teams' site in Chrome. INFERENCE: the hidden frame would only spare a click where the identity provider keeps a session that a frame under Teams' site can read.
- What Teams for Mac does with route B, its activity feed and its deep links was still to run; it ran on 2026-12-16 ([Teams for Mac's run](2026-12-16-teams-for-mac-run.md), section 6).
