# The chain id run in Teams on the web, 2026-12-18

## 0. How to read this file

- What a one-off script showed on 2026-12-18, from 06:55 to 06:58 Paris time, about two facts the notification service relies on:
  - whether a second activity notification of a chain takes the place of the first in Teams ([decisions](../decisions.md), 2026-12-17, "The simulator plays an override by putting the activity notification in the place of the one before it");
  - what Graph answers for an object id Microsoft does not know ([decisions](../decisions.md), 2026-12-18, "Ending a pairing deletes it").
- RUN marks what the script printed, Graph's answers, or the maintainer's screenshot of Teams on the web at 06:58:36. INFERENCE marks what the run suggests without showing it.
- Times are Paris time.

## 1. What ran

- The dev platform's Teams app, uploaded to the test tenant's org catalog and installed there for Marc Petit, the Teams colleague ([setup](../setup-m365.md)). It sends through `TeamsActivity.Send.User`, the resource-specific permission that the Teams app's installation grants.
- RUN: the maintainer ran a script kept out of the repository, typing the Entra app's client secret at its prompt.
  - The script got an app-only token of the home tenant.
  - It then sent `sendActivityNotification` requests shaped as the service's ([Microsoft events](../microsoft-events.md)): a `text` topic, "Twake Chat", whose `webUrl` deep-links to the tab on a room that does not exist; the `systemDefault` activity type; a preview; a text; and a `chainId` drawn at random.
- Nothing of the notification service ran: no push, no pairing.

## 2. A second notification of a chain

- RUN, 06:55:54: a first notification of a chain to Marc Petit; Graph answered `204` (request-id `1803b8f1-efeb-4a1d-87b3-3150db1148e0`).
- RUN, 06:58:07: a second notification of the same chain, with another preview and text; Graph answered `204` (request-id `739747d5-51a3-42ea-b540-fd04f3cb68bb`).
- RUN, 06:58:20: a witness, of another chain; Graph answered `204` (request-id `d298300a-fe6d-4e80-8555-0773ac9be183`).
- RUN, 06:58:36: Marc Petit's activity feed in Teams on the web listed the witness and then the second notification, each at 06:58, above the feed's older items. The first notification, sent at 06:55, was no longer listed. The second took the place of the first, with its own preview, text and time, as the simulator plays it. INFERENCE: the feed does not show whether Teams kept the first notification's position or ordered the second by its own time, since both give the order seen.
- RUN: opening the witness opened the Twake Chat tab in the feed's pane, where the dev platform's Twake Chat client refused to connect. INFERENCE: that client does not let Teams frame it yet, which is change 1 of the [Twake Chat client's changes](../twake-chat-client-changes.md).

## 3. An object id Microsoft does not know

- RUN, 06:58:21: a notification to an object id drawn at random, which no tenant holds. Graph answered `403` (request-id `fb9f8cae-0219-417f-8413-17800ddf2975`): "Missing role permissions on the request. API requires one of 'TeamsActivity.Send, TeamsActivity.Send.User'. Roles on the request ''. Resource specific consent grants on the request ''."
- The tab prototype's run got the same answer before the Teams app was installed for Marc Petit ([run of 2026-12-15](2026-12-15-teams-tab-prototype-run.md), section 5). The app-only token carried no role: the Entra app has no tenant-wide permission, as [setup](../setup-m365.md) asks.
- INFERENCE: Graph checks that the app may send to the Teams user before it looks the user up. With the resource-specific permission alone, an object id Microsoft does not know therefore reads as a Teams user for whom the Teams app is not installed. An app holding the tenant-wide `TeamsActivity.Send` might get another answer: the product asks for no such permission, and the run did not try it.

## 4. Not run

- Teams for Mac and Teams on mobile: the maintainer looked at Teams on the web alone.
- Whether Teams showed a banner or a toast for each notification, and whether the second notification made its item unread again.
- A Teams colleague the tenant deleted, rather than an object id no tenant holds: that run needs a test account deleted, an admin action.
- The same day's [run in Teams for Android and Teams for Mac](2026-12-18-teams-mobile-and-mac-run.md) looked at those two apps and at how they tell of each notification.

## 5. For the notification service

- The simulator puts a notification of a chain in the place of the one before it, and Teams on the web does the same.
- A Teams colleague Microsoft does not know reads as the Teams app not installed: the notification counts as `app_not_installed`, and their pairing is kept. With the product's permission, the end of their pairings on a `404` does not come ([decisions](../decisions.md), 2026-12-18, "A Teams colleague Microsoft does not know reads as the Teams app not installed").
