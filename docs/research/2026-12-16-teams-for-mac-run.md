# The Teams tab prototype's run in Teams for Mac, 2026-12-16

## 0. How to read this file

- What the throwaway tab prototype showed in Teams for Mac on 2026-12-16, from 07:23 to 08:23 Paris time: the run that the [run of 2026-12-15](2026-12-15-teams-tab-prototype-run.md) could not make there (its section 6). The prototype, its Teams app, its identity provider and its accounts are that run's.
- RUN marks what the prototype's logs showed, the chat client's web server's, the homeserver's and the prototype's notifier's, or the maintainer's screenshots and answers. INFERENCE marks what the run suggests without showing it.
- Times are Paris time.

## 1. What ran

- RUN: Teams for Mac, version 26304.1206.5384.1209, installed again at about 07:23, after its window had stayed blank since the run of 2026-12-15. Marc Petit, the Teams colleague, signed in to Teams and added the prototype's Teams app, "Twake Chat (prototype)", from the org catalog.
- Route B only, the tab "Chat B": route A failed in Teams on the web.

## 2. Signing in

- RUN: the desktop app opened the sign-in page of the prototype's identity provider in a window of its own, and Marc Petit signed in there with his prototype account.
- RUN, 07:37:02: the chat client's web server served the tab's page and TeamsJS, twice; from 07:38:42 to 07:38:44, the client's modules. The requests came from Teams for Mac's web view: 73 with "Edg/… maglev/26304.1206.5384.1209", 19 with "Teams/26304.1206.5384.1209".
- RUN, from 07:38:42: the homeserver saw Marc Petit's new device sync, upload its keys and set its push rules.
- RUN: the maintainer's screenshots show the client's splash at 07:38:00 and Marc Petit's rooms at 07:42:21, the group "Équipe terrain" with Julie Bernard's message. About 1 min 40 s passed from the page to the client's modules. The maintainer: "C'était long mais cela fonctionne".

## 3. Two messages of the client

- RUN: a banner said the account had neither a recovery key nor a key backup, with "Réinitialiser": the encrypted history of spec [#188](https://github.com/linagora/twake-teams-connect/issues/188).
- RUN: a modal asked to allow the browser's notifications, through the site's icon left of the address. Teams for Mac shows no address bar. [Native device permissions](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/device-capabilities/native-device-permissions) (updated 2026-11-30, read 2026-12-16): a tab shows browser notifications only when the Teams app's manifest declares `devicePermissions: ["notifications"]` and the user allows them in Teams; the prototype's manifest declares none. Issue [#199](https://github.com/linagora/twake-teams-connect/issues/199) asks the Twake Chat team that the client, in the Teams tab, neither ask for that permission nor show the modal ([decisions](../decisions.md), 2026-12-16).

## 4. A start that failed, then a restart

- RUN, about 07:56: after a click on an earlier activity notification, the tab showed the client's splash only, and at about 08:01, "Échec de la connexion : Le chat n'a pas pu démarrer. Rechargez la page." Meanwhile the homeserver and the chat client's web server answered, and Teams used little processor time.
- RUN: the client gives that error when the start of its shared session worker takes more than 60 seconds, 65 in a frame (twake-space-chat at a6df548, `src/app/session.tsx` and `src/app/deadWorker.ts`).
- RUN, 08:07 to 08:09: Marc Petit quit Teams and launched it again; at 08:09:14 the tab showed his rooms, without a new sign-in. The session held across a restart of Teams.
- INFERENCE: what stalled the start is not known: a Teams process worn by the tab's reloads, or the prototype's call to `app.getContext()`, which has no time limit (prototype commit 3d1d359, `src/app/teamsTab.ts`). The run shows neither.

## 5. Activity notifications and their clicks

- RUN, 08:12:02: a click on Julie Bernard's notification in Teams for Mac's activity feed opened the group "Équipe terrain" in the tab at once (the maintainer: "Affichage immédiat"); the homeserver saw the client start again.
- RUN, 08:22:43: Paul Martin wrote to Marc Petit in their 1:1, and Graph answered `204` to the activity notification at 08:22:44. Teams for Mac's activity feed showed it, and a click opened the 1:1 in the tab (the maintainer's answer).
- The run does not record whether Teams for Mac also showed a banner of macOS.

## 6. For Lot 6

- Route B, the session's keeping across a restart, the activity feed and the deep links work in Teams for Mac as in Teams on the web.
- INFERENCE: the client's start in the tab can stall after reloads; a time limit on its TeamsJS calls, and a start that can be tried again without restarting Teams, would let the tab mend itself. #199 does not ask for them.
