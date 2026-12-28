# One address for every home tenant, in Teams: the run of #503, 2026-12-28

## 0. How to read this file

- What the run of [#503](https://github.com/linagora/twake-teams-connect/issues/503) showed on Twake's development platform on 2026-12-28, from 07:12 to 07:42 UTC, then from 13:38 to 13:48 on an iPhone: the Twake Chat tab as the Teams Store's app is to open it, at one address, with one notification service that goes by a tenant registry ([ADR 0014](../adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md)). The morning's part took place in Teams on the web, in Teams for Mac and in Teams for Android (sections 1 to 6), and the afternoon's in Teams for iOS (section 7).
- RUN marks what the logs of the two notification services and of the homeserver, the phone's own logs, the screens, their captures and the maintainer's answers showed. INFERENCE marks what they suggest without showing it. The maintainer signed in and wrote the messages; the agent opened the tab, clicked and read the logs.
- Times are UTC, an hour behind Paris time. Neither an address, nor a token, nor a text of an account's chats is in this file.

## 1. What ran

- The notification service of main's build `96ab4d1`, with its tenant registry, empty at the start, in a release of its own; the Twake Chat client of the draft pull request [linagora/twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834), at `d80ec774`, with a `/config.json` that names no homeserver. The two share one host, each with its Ingress ([deploy.md](../deploy.md#one-service-for-every-home-tenant)).
- A custom app, "Twake Chat (Store)", which the test tenant's admin uploaded to the org catalog about 06:00 and installed for Marc Petit, the Teams colleague. Its Entra app is registered in that same tenant, with the script of [setup-m365.md](../setup-m365.md#the-entra-app-of-the-teams-stores-app), and the package declares `newMessage` and `newInvitation` in English and in French.
- Beside them, unchanged since 2026-12-27: the home tenant's own app, "Twake Chat", and its notification service at `b95066b`, with which Marc Petit had two sessions paired.
- Teams on the web in Chrome, in English, at `teams.cloud.microsoft`; Teams for Mac 26334.2006.5488.1498, in French; Teams for Android 1416/1.0.0.2026224502 on Android 17, in French.
- The homeserver of the platform's test organization, Synapse 1.160.0, whose settings did not change for the run.

## 2. A home tenant that the registry does not hold

- RUN: at 07:09, about an hour after its upload, the app was in none of Marc Petit's lists in Teams for Mac; at 07:12, its link, `msteams:/l/entity/<its id in the catalog>/twake-chat`, opened its page, with the package's French texts, where the maintainer added it.
- RUN, 07:13:13 in Teams for Mac and 07:15:17 in Teams on the web: the tab said that the organization is not connected to Twake Chat yet, in French there and in English here, with the button that checks again and the link of `support_url`. The service logged `tenant not served` each time.
- RUN, 07:15:30: `tenants add` put the home tenant in the registry. The button that checks again, on the same two screens, led to the sign-in screen, which named the homeserver (`homeserver named`, at 07:15:33 and 07:15:34). Nobody typed an address, and nothing started again.

## 3. The sign-in

- RUN: Marc Petit signed in once in each Teams, with one Twake Chat account: the pairings came at 07:26:23 for Teams for Mac, at 07:27:57 for Teams for Android and at 07:31:08 for Teams on the web. In Teams for Mac, where the identity provider's session was already open, the window took six seconds from its opening to the pairing.
- RUN: each sign-in went through Synapse's page "Continue to your account" (`200` on its callback, with a page of 14 kB, and not a redirect), one click more, since the homeserver does not list this client's callback page in `sso.client_whitelist` ([deploy.md](../deploy.md#one-service-for-every-home-tenant), step 4).
- RUN: a password recovery made in the sign-in window ended on the home page of Twake Workplace, in that same window, and not in the tab. The maintainer closed the window and pressed the tab's button again: the sign-in then went to its end without asking for the password. The way back belongs to Twake's identity provider, and not to the client.
- RUN: once signed in, the tab was in English in the three, while Teams for Mac and Teams for Android were in French. The client takes the language of the Twake Chat account's common settings before the browser's, by a decision of its own (its D67). INFERENCE: this account's is English.

## 4. A message, and its activity notifications

- RUN, 07:36:45: one message of the maintainer, from Twake Chat in a browser, in an end-to-end encrypted 1:1, came to the Store's service as three pushes, one for each session, within ten milliseconds. The service stored one activity notification, told of the two others as ones it already had, and Microsoft took it at 07:36:46.0.
- RUN: Marc Petit's activity feed showed it in English in Teams on the web, "`<the sender's name>` wrote to you in Twake Chat", and in French in Teams for Mac and in Teams for Android, "`<the sender's name>` vous a écrit dans Twake Chat". No setting changed between the three.
- RUN: a click opened the tab on the chat of the message, in Teams on the web at 07:37:02, in Teams for Mac at 07:37:39 and in Teams for Android at 07:39:21.
- RUN, 07:38: an answer written in the tab in Teams for Mac showed in the maintainer's Twake Chat, and in the tab in Teams for Android.
- RUN: the home tenant's own app went on. The same two messages gave Marc Petit its activity notifications, which its service sent at 07:36:45.9 and at 07:40:21.6. They read in French in every Teams, as that service, older than the declared types, writes its texts itself.

## 5. Android's notifications

- RUN, the first message, while Teams for Android showed the tab: Android kept one notification, that of the home tenant's own app.
- RUN, 07:40:20, a second message, with Teams for Android in the background. Teams' log on the phone tells of two pushes, at 07:40:22.3 and at 07:40:22.5, then of two alerts, one of the type `newMessage`, the Store's app's, and one of the type `systemDefault`, the other's. Android's log tells of two notifications posted at 07:40:23.4, seven milliseconds apart, under one and the same id. The second took the place of the first, and Android kept that of the home tenant's own app again. The first message had left the same trace, under the same id.
- RUN: from the message on the homeserver to the notification on Android, 2.0 seconds for the first message and 2.7 for the second, of which 0.7 and 0.5 up to Microsoft's answer to the service. The [validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines) (updated 2026-10-23, read 2026-12-28) give a notification five seconds in their part on notifications, and two in their part on response times.
- INFERENCE: Teams for Android posts the activity notifications that come through Graph under one Android notification, whatever their app, so that the latest alone stays there, while the activity feed lists them all. Someone who has the Store's app alone, as [deploy.md](../deploy.md#one-service-for-every-home-tenant) asks (step 7), sees its own.

## 6. After the run

- RUN, 07:42: the twelve checks of the deployment passed again, as before the run: the client's page and settings, the service's three paths from the client's origin and from another, and the push gateway from the internet and from the homeserver.
- The test tenant stays in the registry.

## 7. Teams for iOS

- What ran: the app of section 1, installed for Marc Petit since the morning, with the same service and the same client; Teams from the App Store, in French, on an iPhone 15 with iOS 27.2.1. The phone was lent for the run.
- RUN: the tab found its homeserver at 13:38:19, the sign-in window opened at 13:38:23, and the pairing came at 13:42:05, six seconds after the identity provider's answer. Nobody typed an address. The minutes between went into finding the account's password.
- RUN, 13:42:42: a message written in the tab on the iPhone reached the homeserver, encrypted.
- RUN, 13:43:21.1: the maintainer's message, from Twake Chat in a browser. The service stored one activity notification 0.1 second later, and Microsoft took it at 13:43:22.2, 1.1 seconds after the message. The home tenant's own app sent its own at 13:43:22.1.
- RUN: iOS showed the banner over the open tab, the phone unlocked, in French: "`<the sender's name>` vous a écrit dans Twake Chat". The two apps' banners lay one over the other, and the activity feed listed both, one under each app's name. The minute of the phone's clock is all that the captures tell of the banner's time.
- RUN: a tap on it opened the chat of the message, in the tab that was already loaded, and the message was read at 13:43:39. At 13:45:35 and at 13:45:51 the tab loaded anew, without a sign-in, and asked within two seconds for the room of that message by its id. Opened again at 13:47:08, it asked for no room so. INFERENCE: the first two came from the activity feed, and the third from the list of apps.
- RUN, 13:47:25: the sign-out from the tab's menu ended the pairing at the service (`pairing ended`), with the homeserver's logout.
- RUN: the captures show two flaws of the client on this phone. Under the chat's header, which floats over the messages, the text of the message that scrolls there shows through the name and the line under it. With the keyboard open, the chat's header has left the top of the screen, and an empty band stays between the message field and the keyboard; the field itself stays in sight and works.
- Not run: a notification with the phone locked, and the time from the message to the banner.

## 8. For the Teams Store

- The five criteria of #503 are met.
- [The test notes](../teams-store-listing.md#the-test-notes) said that the tab follows the language of Teams. It follows the account's: they now say so, and the test accounts have to be set in English.
- For the Twake Chat team: on a phone, the client's banner about a new session leaves its second answer, "No, sign it out", a column one word wide; and the two flaws of section 7. The [validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines) let no content of a tab be cut nor overlap.
- Not run: a home tenant other than the one that registers the app, with its Teams token and its consent, which the Store's test tenant is to show ([#504](https://github.com/linagora/twake-teams-connect/issues/504)); Teams on Windows; an invitation; a homeserver that lists the callback page.
