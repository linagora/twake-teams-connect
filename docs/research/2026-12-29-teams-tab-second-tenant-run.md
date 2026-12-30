# The Teams Store's app in a second tenant: the run of #504, 2026-12-29

## 0. How to read this file

- What the run for [#504](https://github.com/linagora/twake-teams-connect/issues/504) showed on Twake's development platform on 2026-12-29, from 06:17 to 08:09 UTC, then in Teams for Windows from 12:44 to 13:27 with the corrected client (section 12), and on 2026-12-30 with what its review changed (section 13): the Twake Chat tab in a home tenant that does not register its Microsoft Entra app, as each organization that takes the app from the Teams Store will be, in Teams on the web, in Teams for Windows and in Teams for Android. The listing's images and the testers' recording were made during that run.
- RUN marks what the notification service's log, the screens, their captures and films, and the phone's own settings showed. INFERENCE marks what they suggest without showing it. The maintainer signed the test person in to Teams on the three clients, accepted Microsoft's consent, and ran the script that adds the app to the tenant's catalog. The agent opened the tab, wrote the messages as the test people and read the log.
- Times are UTC, an hour behind Paris time. The people, their organization and their chats are made up. No address, token nor tenant's name is in this file.

## 1. What ran

- The notification service of main's build `96ab4d1`, in the same release as on [2026-12-28](2026-12-28-teams-tab-one-address-dev-run.md). Its tenant registry held two home tenants: the one that registers the app's Entra app, and a second one, the Store's test environment. Both go to one homeserver, Synapse 1.160.0.
- The Twake Chat client of the draft pull request [linagora/twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834), at `324d8b80`.
- The Store's package, "Twake Chat" 1.0.1 ([setup-m365.md](../setup-m365.md#the-package-of-the-teams-stores-app)), whose Entra app is that of 2026-12-28.
- Teams on the web in Chrome 159.0.8154.113, at `teams.cloud.microsoft`; Teams for Windows 26334.1708.5530.6563, on Windows 11 for ARM; Teams for Android 1416/1.0.0.2026224502, on Android 17, on a phone in French.
- Six Twake Chat accounts. One belongs to a Teams colleague, Claire Martin, a member of the second tenant with a Teams licence and no administrator's role.

## 2. The package in a tenant that does not register its Entra app

- RUN, 06:29, in Teams on the web: Claire Martin uploaded the package, which the tenant's policies let people do. Teams refused it, "App package can't be uploaded": "Custom apps must come from the same organization that they are being installed in, and the webApplicationInfo.id must be registered in the same organization." Microsoft's page on [resource-specific consent](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/declare-resource-specific-consent-requirements) (updated 2026-11-02, read 2026-12-29) gives the same text.
- An [answer on Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/1385902/how-to-get-teams-app-to-work-for-only-a-list-of-sp) of October 2023, a claim to test, says that "Global admins are exempted from this restriction".
- RUN, 06:35:32: the tenant's Global Administrator added the same package to its org catalog with `New-TeamsApp -DistributionMethod organization` (module MicrosoftTeams 8.0.0). The catalog gave the app an id of its own, and not the manifest's. Nobody tried with the Teams Administrator role alone, nor in the Teams admin center.
- RUN, 06:43:09, less than eight minutes later: Claire Martin opened the app by its link, `https://teams.cloud.microsoft/_#/l/entity/<its id in the catalog>/twake-chat`, and added it in Teams on the web. Teams for Windows then had it under "View more apps", and Teams for Android under "More".
- INFERENCE: an app of the Teams Store does not meet this rule, which speaks of custom apps.

## 3. Each person's consent

- RUN, 06:43:42, at the first opening: the tab stayed on "Loading Twake Chat…", behind a dialog of Teams, "Almost there!": "We need to ask for additional permissions. You should only need to do this once for Twake Chat". Its "Continue" opened Microsoft's page "Permissions requested", which named the Entra app, "unverified", and asked for two things: "View your basic profile" and "Maintain access to data you have given it access to".
- RUN, by 06:46:50: Claire Martin's account accepted alone, without an administrator, and the tab went on. Neither Teams for Windows nor Teams for Android asked again.
- Microsoft's pages say so: "An app user needs to consent only in a multitenant environment.", and people "don't need to be prompted for consent at all" once an administrator consented for the tenant ([tab-sso-overview](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview), updated 2026-07-22, read 2026-12-29). No run had shown the dialog: the others took place in the tenant that registers the Entra app.
- A tenant may let nobody consent, or only to a verified publisher's apps, which is what Microsoft advises: "we recommend that you allow user consent only for applications that have been published by a verified publisher" ([configure-user-consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent), updated 2026-12-07, read 2026-12-29). There, without an administrator's consent or a verified publisher ([#510](https://github.com/linagora/twake-teams-connect/issues/510)), nobody gets past this step.
- Not run: the administrator's consent. In the Teams admin center, it is on the app's page, in its Permissions tab, for a Global Administrator alone ([manage-consent-app-permissions](https://learn.microsoft.com/en-us/microsoftteams/manage-consent-app-permissions), updated 2026-11-30, read 2026-12-29). Whether that tab offers it for these two permissions alone is not known.

## 4. An organization that is not connected

- RUN, 06:46:59 and 06:48:03, with the second tenant out of the registry: "Your organization is not connected to Twake Chat yet", whom to ask, "Check again" and the link to the support page. The service logged `tenant not served`.
- RUN, 06:48:14, the tenant back in the registry: "Check again" led to the sign-in screen, without a restart.

## 5. The first sign-in

- RUN, Teams on the web: the sign-in screen showed 5.7 seconds after the click that opened the app, and the chats two seconds after the sign-in window closed. The pairing came at 06:52:19.
- RUN, Teams for Android: the pairing came at 07:17:07. The maintainer typed the password of the test account.
- RUN, Teams for Windows, where nobody had opened this tab before: the sign-in screen showed at 07:30:38, the sign-in opened in a window of Teams, and the pairing came at 07:31:24. The list of chats, a 1:1 and a group chat showed there as on the web. Nobody wrote from it.
- RUN: "Continue to your account" still came between the password and the tab on the three, since the homeserver does not list the callback page yet ([deploy.md](../deploy.md#one-service-for-every-home-tenant), step 4).
- RUN: each new session makes a notice about a new device in the sessions of the same account that are open elsewhere. Claire Martin confirmed it in each before the images.

## 6. The activity notifications

- RUN: the service stored 43, sent 33 and superseded 10 (section 7). None failed, nor was dropped. Microsoft took those that did not wait 0.3 to 1.4 seconds after the service had stored them.
- RUN, Teams on the web: the badge and the pop-up showed 2.5 and 2.6 seconds after a message, and 2.1 after an invitation. The [validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines) (updated 2026-10-23) give a notification five.
- RUN, 07:33:51, one message to a person paired on three clients: the service stored one activity notification, told of two others as ones it had already, and Microsoft took it 0.8 second later. Teams for Android showed a banner and Teams for Windows a line of its activity feed: each opened the chat of the message. So did the line of the feed in Teams on the web, at 07:03.
- RUN: these links named the app by its id in the second tenant's catalog, which was the service's `TEAMS_APP_CATALOG_ID` for the time of the run, and which the other home tenant's catalog does not know. The tenant registry now holds such an id for each home tenant ([decisions](../decisions.md), 2026-12-29).
- RUN, their language: in Teams on the web and in Teams for Windows, that of Teams, English then French. In Teams for Android, set in English on a phone in French, the feed and the banner stayed in French. INFERENCE: there, they follow the phone's language.

## 7. Ten in a minute

The first sight of the limit with Teams itself, twice, when the sample chats were written:

- RUN, 07:41:33 to 07:41:49: seventeen activity notifications for one person. The service sent ten between 07:41:34.0 and 07:41:41.4, then none for a minute. Five more were superseded by a later one of the same chat, and the last one of each of the two chats that waited went at 07:42:34.8 and at 07:42:36.2, a minute after the first of the ten.
- RUN, 07:50:31 to 07:50:47: seventeen again, with the same outcomes: ten sent at once, five superseded, two sent at 07:51:32.0 and at 07:51:33.3.

## 8. The sign-out, and the language of the sign-in screen

- RUN: "Sign out", in the tab's settings, ended the pairing at the service at once (`pairing ended`, `signed_out`) and brought the sign-in screen back: at 07:36:32 in Teams on the web, at 07:54:24 in Teams for Android and at 08:04:55 in Teams for Windows.
- RUN: after a sign-out, the next sign-in in the same browser showed "Continue to your account" alone, with the same account and without its password. The session of Twake's sign-in service outlives the tab's.
- RUN, 07:41, Teams and the browser in French, after the sign-out of an account in English: the sign-in screen was in English. The client keeps the language of the last account in the browser's storage. In a browser that held none, the screen followed the browser's language. It does not read the language of Teams.

## 9. For the Twake Chat team

- RUN: a chat that a notification opens stays unread until the person touches the tab. The client counts a chat as read when the page has the focus, which the frame of Teams does not have by then.
- RUN: while such a chat loads, its header shows the room's id, for an instant, in place of its name.
- RUN: the language of the sign-in screen, above.

The client's draft [twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834) corrects the three since the same day. The tab speaks the language of Teams until an account sets its own, and again after a sign-out; it reads at once the chat that a notification opens; and the header keeps the place of a name until the client knows it. RUN, in Chromium, with a page that plays Teams and a local homeserver: the seven end-to-end tests of the tab pass, and those of these points fail on the version of this run. The trial's address serves the corrected version since 09:14, and section 12 is its run in Teams for Windows.

## 10. What it settles before any submission

- The [study of the Teams Store](2026-12-22-teams-store-study.md) left two questions to the submission, since a custom app was not to cross tenants (its section 7, questions 5 and 6). A Global Administrator's upload answers them for a custom app.
- RUN, question 5: once the app was installed for the person and the person had consented, the service got its app-only token for the second tenant, and Microsoft took all the activity notifications that it sent there, with `TeamsActivity.Send.User`, the permission of the installation. No administrator did anything in Microsoft Entra. INFERENCE: the person's consent made the app's service principal in that tenant. Not known: whether an app installed by an administrator for somebody who has never opened it has one; nobody is notified before a first sign-in anyway, since a notification needs a pairing.
- RUN, question 6: the person sees Teams' dialog, then Microsoft's page, once (section 3).
- The condition that the study's recommendation put on a second tenant is met for a custom app.

## 11. For the Teams Store

- The ten images of the listing, five in each language, and the recording, a minute and forty seconds, exist, made in the clients of section 1. They show the state of the client and the address of the development platform's trial: "The screenshots and the recording show the version submitted" ([teams-store-listing.md](../teams-store-listing.md#before-each-submission)), so that they are to be made again, by the same scripts, once production runs.
- [The listing's document](../teams-store-listing.md) and [the deployment guide](../deploy.md#one-service-for-every-home-tenant) said that the testers upload the package themselves. A Global Administrator of their tenant adds it to the org catalog, and the registry takes the id it has there.
- Not run: the app's page in the Teams admin center; an administrator's consent; a homeserver that lists the callback page; a pop-up of Windows itself; Teams on the web in Microsoft Edge (section 12); Teams for Mac and Teams for iOS in a second tenant.

## 12. The corrected client in Teams for Windows, the same day

From 12:44 to 13:27, with the same person, whose Teams is in French and whose Twake Chat is in English. The notification service was main's build `49b23a6`, whose tenant registry holds the app's id of each home tenant's catalog, and the client the draft's build `4c737beb`. The agent signed the test account in to Twake Chat, wrote as Paul Girard and read the log. Teams was open since the morning.

- RUN, 12:44:26: the sign-in screen was in French, the language of Teams. The pairing came at 12:45:01.
- RUN: a message that the service stored at 12:45:27.0 went to Microsoft a second later. Its line of the activity feed opened the chat in the tab, by the app's id in this tenant's own catalog, and the client read it without a click in the tab: its read receipt came at 12:45:44.
- The third correction, the place of a name in the header, lasts an instant. Nobody saw it in Teams, and it rests on its end-to-end test.
- RUN, with the computer overloaded by other work: the chat did not start in the minute that the client gives it, and the tab said "Le chat n'a pas pu démarrer. Rechargez la page." Clicks on the notification, from 13:17 to 13:22, did not start it again. Teams' own reload, in the tab's "…" menu, did at 13:23:27: the chat was open and read seven seconds later, without a new sign-in. Since the build `2eea4bec`, the draft has a button that reloads the tab on that screen.
- RUN, 13:27, with the client deployed as production is to have it, its `/config.json` mounted over the image's own ([deploy.md](../deploy.md#one-service-for-every-home-tenant), step 2): stored at 13:27:00.7, taken by Microsoft half a second later, opened from the feed at 13:27:06 and read at 13:27:14.9.
- Teams on the web in Microsoft Edge: Microsoft asked for a sign-in, which this run did not make. RUN, in Microsoft Edge 159.0.4402.78 on Windows 11, in guest mode, with a page that plays Teams and a local homeserver: three of the tab's eight end-to-end tests passed: the whole chat with its pairing, and the chat that a notification opens, with the build `b4797d95`, which differs from `2eea4bec` by a test id and two diagnostic messages; and the language before the sign-in, with `2eea4bec`. The computer then ran out of memory, and the five others did not run there. In Chromium, the eight pass with `2eea4bec`.

## 13. What the review of the client changed, in Teams for Windows, on 2026-12-30

From 13:50 to 14:01, with the same person and the same notification service. The client was the draft's build `968addc3`, which holds the two changes that the review of its pull requests asked for: with a list of Teams apps set, as here, the sign-in window refuses an app that Teams does not name ([twake-space-chat#1832](https://github.com/linagora/twake-space-chat/pull/1832)); and whatever ends a session first sends what still waits for an undo ([twake-space-chat#1834](https://github.com/linagora/twake-space-chat/pull/1834)). The agent signed the test account in to Twake Chat, wrote as Paul Girard and read the log.

- RUN: Teams for Windows names the app to the sign-in window. The person signed in twice, and the pairings came at 13:52:14 and 14:00:07. Teams on the web names it too (run of [2026-12-27](2026-12-27-teams-tab-client-run.md)). Not run: Teams for Mac, Android and iOS, where people signed in with a list set, to a client that let an unnamed app through.
- RUN: a deletion that could still be undone leaves with the sign-out. The person confirmed the deletion of a message at 13:58:53.7 and signed out from Settings, Accounts, at 13:58:58.4; the homeserver has the deletion at 13:58:58.8, three seconds before the undo would have ended.
- RUN: each sign-out ended its pairing, at 13:58:59.9 and 14:00:56.6 (log `pairing ended`, cause `signed_out`).
- RUN: a message that the service stored at 14:00:20.1 went to Microsoft 1.3 seconds later, and its line of the activity feed opened the chat.
