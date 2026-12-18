# Activity notifications in Teams for Android and Teams for Mac, 2026-12-18

## 0. How to read this file

- What a one-off script showed on 2026-12-18, from 14:56 to 14:58 Paris time, in Teams for Android and in Teams for Mac:
  - whether Teams on mobile shows the activity notifications of the product's Teams app, which Microsoft allows only for an app on its allow list ([facts of 2026-12-15](2026-12-15-teams-tab-facts.md), section 3), and which the run of [#200](https://github.com/linagora/twake-teams-connect/issues/200) is to note;
  - how these two apps tell of each activity notification, and whether a second notification of a chain takes the place of the first there, as in Teams on the web ([the chain id run](2026-12-18-chain-id-run.md), of the same morning).
- RUN marks what the maintainer saw, and three screenshots the maintainer keeps: Teams for Android's activity feed at 14:57:44, the tab a tap opened there at 14:57:54, and Teams for Mac's activity feed at 14:58:16. INFERENCE marks what the run suggests without showing it.
- Times are Paris time.

## 1. What ran

- The dev platform's Teams app, as in the chain id run: a custom app that the test tenant's admin uploaded to the org catalog and installed there for Marc Petit, the Teams colleague ([setup](../setup-m365.md)). It sends through `TeamsActivity.Send.User`.
- RUN: the maintainer ran a script kept out of the repository, typing the Entra app's client secret at its prompt. With an app-only token of the home tenant, it sent Marc Petit five `sendActivityNotification` requests, shaped as the service's and as the chain id run's, with a deep link to the tab on a room that does not exist, and waited for the maintainer to look after each. Its output, Graph's answers and their request-ids, was not kept: what Teams showed tells of each notification.
- The phone ran Teams for Android, signed in as Marc Petit. The versions of Teams were not noted.
- Nothing of the notification service ran: no push, no pairing.

## 2. Teams for Android

- RUN, from 14:56, with Teams for Mac quit, Teams on the web closed and the phone locked: a first notification of a chain, a second one of the same chain with another preview and text, and a witness of another chain. Android showed a notification for each of the three, the second of the chain included, the maintainer said.
- RUN, 14:57:44: Teams for Android's activity feed listed the app's items under its name, "Twake Chat": the witness and the second notification of the chain, each at 14:56 and each with its own preview and text, above the chain id run's two items of 06:58. Neither the first notification of the chain nor the chain id run's first was listed: in Teams for Android too, the second took the place of the first.
- RUN, 14:57:54: a tap on an item opened the Twake Chat tab, which showed a sign-in page of Twake Workplace, by phone number or email address and password, or by the company's single sign-on.
- INFERENCE: Teams for Android shows the activity notifications of a custom app the tenant uploaded, in its feed and as Android notifications. Microsoft writes that iOS and Android show them only for an app on its allow list, and only for third-party apps (Send activity feed notifications to users in Microsoft Teams, updated 2026-11-26, read 2026-12-18), without naming the list or what puts an app on it; the facts of 2026-12-15 inferred that a custom app would not show there (section 3). Whether Teams for iOS shows them, and whether Microsoft may stop Teams for Android from showing them, the run does not tell.
- INFERENCE: Teams for Android does not load the tab's page in a frame. The dev platform's Twake Chat client sent `frame-ancestors 'none'` on its main page that day (read at 14:26), which leaves the tab blank in Teams on the web and in Teams for Mac (section 3; the chain id run, section 2), while in Teams for Android the client started and went on to the identity provider's sign-in page, as it does on a page of its own.

## 3. Teams for Mac

- RUN, 14:57, with Teams for Mac open as Marc Petit: two notifications of another chain, the second with another preview and text. macOS showed Teams' banners for them, and the phone notified too, the maintainer said.
- RUN, 14:58:16: Teams for Mac's activity feed listed the second notification of that chain above section 2's two items and the chain id run's; the first was not listed. A click on it opened the Twake Chat tab in the feed's pane, blank.
- The tab stays blank in Teams for Mac until the client lets Teams frame it, change 1 of the [Twake Chat client's changes](../twake-chat-client-changes.md).

## 4. Not run

- Teams for iOS.
- Whether a second notification of a chain made its item unread again: no item had been read before its chain's second notification came.
- The notification service, its pairing and its pushes: they wait for the client's changes and for the run of #200.

## 5. For case 2

- For the Go / No-Go of case 2 ([#201](https://github.com/linagora/twake-teams-connect/issues/201)): Teams for Android shows the product's activity notifications, in its feed and as Android notifications, and a tap on one opens the Twake Chat tab; Teams for iOS is still to try.
- The Twake Chat client's changes cover Teams on mobile ([decisions](../decisions.md), 2026-12-18, "The Twake Chat tab's changes cover Teams on mobile").
- Teams for Android and Teams for Mac put a second notification of a chain in the place of the first, as Teams on the web and the simulator do.
- A Teams colleague is told on the phone too while Teams for Mac is open.
