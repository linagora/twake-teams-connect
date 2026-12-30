# The Teams Store's listing of Twake Chat

What Partner Center asks for beside the package of the app that LINAGORA publishes in the Teams Store: the answers to its pages, the texts and images of the listing, and what Microsoft's testers receive ([ADR 0014](adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md), spec [#495](https://github.com/linagora/twake-teams-connect/issues/495), [#504](https://github.com/linagora/twake-teams-connect/issues/504)). [setup-m365.md](setup-m365.md#the-package-of-the-teams-stores-app) makes the package. The person who signs for LINAGORA fills in the pages and submits.

Microsoft's pages below were read on 2026-12-27: the [submission guide](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/add-in-submission-guide) (updated 2026-10-01), the [submission checklist](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/submission-checklist) (updated 2026-08-14), the [validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines) (updated 2026-10-23), the [advice on listings](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/create-effective-office-store-listings) (updated 2025-09-25) and the [common reasons for a failure](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/common-reasons-for-app-validation-failure) (updated 2026-08-05). The [submission FAQ](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/appsource-submission-faq) (updated 2026-10-01) and the [certification policies](https://learn.microsoft.com/en-us/legal/marketplace/certification-policies) (updated 2026-11-11) were read on 2026-12-29. Nobody has filled in these pages yet: where one differs from what follows, the page is right.

## The offer, page by page

| Page | Field | Answer |
| --- | --- | --- |
| New offer | Name | `Twake Chat`, the package's name: "This should be identical or very similar to the app name in the app manifest." |
| New offer | Publisher | LINAGORA, enrolled in the Microsoft 365 and Copilot program. It "can't be modified after the offer is created" |
| Product setup | Listed in the Apple Store | Yes, with LINAGORA's Apple developer id in the account's settings first, or "your app won't be available for acquisition on iOS mobile devices" |
| Product setup | Microsoft Entra ID or single sign-on | Yes |
| Product setup | Additional purchases | Yes: an organization pays LINAGORA for the Twake Chat that the app needs. The app itself sells nothing, and the description names the subscription among what it needs |
| Product setup | Customer management system | None |
| Packages | Package | The zip that the command wrote, unchanged |
| Properties | Categories | Communication, then Productivity |
| Properties | Industries | None: "If your product isn't specific to an industry, don't select one." |
| Properties | End user license agreement | The link to Twake's terms of use, never the Standard Contract: that choice "can't be reversed once your app is published" |
| Properties | Privacy policy, support document | `TEAMS_APP_PRIVACY_URL` and `TEAMS_APP_SUPPORT_URL` of the package |
| Marketplace listings | Languages | English and French, those of the package |
| Marketplace listings | Texts and images | The two parts below, in each language |
| Availability | Date | As soon as it passes: a date "cannot be changed/updated after the first publish" |
| Availability | Countries or regions | All of them: Teams shows an app by the country that a person's account names, and an organization that LINAGORA connects may have people in any |
| Review and publish | Notes for certification | The test notes below, with the accounts' passwords, which nobody writes anywhere else |

The pages that the package and the listing link to are pages of Twake Academy, LINAGORA's public documentation of Twake, in English and in French, which the maintainer publishes. They open without a sign-in. The privacy policy and the terms of use show no price nor subscription and link to none, in their text or in the site's menus: the guidelines refuse that of an app on iOS and Android. The privacy page covers the app itself, by its name, and not a website: "Refer to the app or your service overall and NOT your website." What it has to say of the notification service:

- It keeps the id of the person's Teams account and of their tenant, beside their Twake Chat id, for as long as a session of the tab lasts: a sign-out erases them, and so does a year without a push for that session. Uninstalling the app does not: Microsoft then refuses the notifications, and the service keeps the ids.
- For each activity notification, it keeps the name of who wrote or invited, and the id of the chat, until it has sent the notification or given it up, ten minutes at most, then the ids of the event and of the person for three days. The text of a message is never kept, nor sent to Microsoft. Microsoft receives that name, and the id of the chat in the link that opens the tab on it.

Once published, the English pages, which are the ones to give Microsoft, open at `https://twake-academy.twake.app/en/modules/bridge-microsoft-teams/onglet/`: that page for `TEAMS_APP_ADMIN_GUIDE_URL`, then `assistance/` for `TEAMS_APP_SUPPORT_URL`, `confidentialite/` for `TEAMS_APP_PRIVACY_URL`, and `conditions/` for `TEAMS_APP_TERMS_URL` and the end user license agreement.

## The texts

The summary is the package's short description, and the description is its full one, word for word: "The descriptions in your app configuration and Partner Center must be the same." To read them from the package:

```sh
unzip -p twake-chat.zip manifest.json | jq -r '.description.short, .description.full'
unzip -p twake-chat.zip fr.json | jq -r '."description.short", ."description.full"'
```

| Field | English | French |
| --- | --- | --- |
| Summary, 100 characters at most | Chat with colleagues who work outside Microsoft Teams, without leaving it. | Écrivez aux collègues qui travaillent hors de Microsoft Teams, sans le quitter. |
| Search keywords, optional | messaging, open source, Matrix | messagerie, open source, Matrix |

## The screenshots

Five at most for each language, in the order below, in the language of the listing. Each is a PNG of 1366 by 768 pixels and 1,024 KB at most. The rules that block a submission: the text is legible, Teams' own frame shows around the tab, a caption is written on the image, and the image shows the app as it is. The five cover Teams on the web, on a computer and on a phone: among the [common reasons for a refusal](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/common-reasons-for-app-validation-failure) (updated 2026-08-05), "Screenshots of the app's functionality in Teams web, desktop, and mobile clients, if supported, are absent.". The people, their organization and what they write are made up. No image shows a notice about the account's security, such as the client's banner that asks to verify the device: the person verifies it, or dismisses the notice, before the capture.

| # | Where | What it shows | English caption | French caption |
| --- | --- | --- | --- | --- |
| 1 | Computer | The tab in Teams: the list of chats, a group chat open | Your Twake Chat chats, right in Teams | Vos discussions Twake Chat, directement dans Teams |
| 2 | Computer | Teams' activity feed with a notification of the app, and the chat it opened | A notification when someone writes to you, and one click to the chat | Une notification quand on vous écrit, et un clic vers la discussion |
| 3 | Web | A group chat with an image, a file and reactions | Group chats, files and reactions | Discussions de groupe, fichiers et réactions |
| 4 | Phone | The tab in Teams | On your phone too, in the Teams app | Sur votre téléphone aussi, dans l'application Teams |
| 5 | Web | The first opening: the sign-in screen | One sign-in, with the account your organization gives you | Une seule connexion, avec le compte que votre organisation vous donne |

The ten of 2026-12-29 were made by scripts, with the six test people, in Teams for Windows, Teams on the web and Teams for Android ([run](research/2026-12-29-teams-tab-second-tenant-run.md)). They show the development platform: the same scripts make them again with the version submitted.

## The test environment

A Microsoft 365 tenant and a Twake organization that serve nothing else from the submission on, connected to each other in the tenant registry, for as long as the app is listed: "You must ensure the provided test accounts or test environment is valid in perpetuity". No account asks for a second factor, on either side, since accounts "that require multifactor authentication to sign in" are among the common reasons for a failure. Before the submission, a Global Administrator of the tenant adds the version submitted to its org catalog, installs it for the test accounts and consents to its permissions for everyone; the tenant registry holds the id that this catalog gave the app ([deploy.md](deploy.md#one-service-for-every-home-tenant), step 3). Nobody else can bring in an app whose Microsoft Entra app another tenant registers ([run of 2026-12-29](research/2026-12-29-teams-tab-second-tenant-run.md), section 2).

| Account | In Teams | In Twake Chat | What it is for |
| --- | --- | --- | --- |
| Administrator | Teams Administrator, with a Teams licence | None | "Admin account (required)": the app's page in the Teams admin center |
| Ready | Member, with a Teams licence | An account that has signed in to the tab, with a 1:1 chat, a group chat, a file, an image and reactions | Every scenario on "pre-populated data" |
| New | Member, with a Teams licence | An account that never opened the tab | "Provide at least one account that isn't pre-configured to test the first-run sign-in experience properly." |
| Correspondent | None | An account that uses Twake Chat in a browser, outside Teams | Writes to the two others, which triggers the activity notifications |

The Twake Chat accounts are in English: the tab takes the language of the account's settings before that of Teams ([run of 2026-12-28](research/2026-12-28-teams-tab-one-address-dev-run.md), section 3). The test organization's homeserver lists the web client's callback page in its `sso.client_whitelist` ([deploy.md](deploy.md#one-service-for-every-home-tenant), step 4), without which each sign-in shows one more page, "Continue to your account".

The tenant is one that LINAGORA has already. Its preparation, run on 2026-12-28 by scripts with its tenant admin's sign-ins, takes four things:

- **Test accounts without a second factor.** Security defaults ask every account for one, and a tenant that needs exceptions turns to Conditional Access, which takes Microsoft Entra ID P1 ([Security defaults](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults), updated 2026-10-16): they are off. The tenant's own administrators keep a second factor, imposed account by account with `perUserMfaState`, which Microsoft Graph has in its beta alone ([Update authentication method states](https://learn.microsoft.com/en-us/graph/api/authentication-update?view=graph-rest-beta), updated 2025-11-08). RUN: Graph takes it while the defaults are still on, so that no administrator is without a second factor in between. For a few minutes after the defaults go off, Graph still answers that they are on.
- **An Administrator who does not own the tenant.** Microsoft asks for a second factor from any account that signs in to the Microsoft 365 admin center, the Microsoft Entra admin center or the Azure portal ([Mandatory MFA](https://learn.microsoft.com/en-us/entra/identity/authentication/concept-mandatory-multifactor-authentication), updated 2026-10-06). The Teams admin center is not in its list, and it is all that a Teams Administrator needs here.
- **Teams' policies**, which let in third-party apps and custom apps. RUN: on a Mac, `Connect-MicrosoftTeams` (module MicrosoftTeams 8.0.0) stops on a library of Windows, unless it is given `-DisableWAM`.
- **Three licences**, paid for as long as the app is listed.

## The test notes

They name the app as one for organizations alone. Microsoft asks an app that needs an account for a sign-up, and policy 1100.5 spares one for larger organizations that manage these accounts themselves, as long as its screens link to its publisher. The FAQ wants it said there: "If you don't, your app or add-in will be treated as a general Microsoft Marketplace app." In exchange, a search finds the app, and the marketplace's home pages do not show it.

They also answer the two rules that Microsoft leaves to its validators, without a test for either: a tab gives "value beyond hosting an existing website", and an app shows the name of another chat platform only if it gives "specific interoperability" (policy 1140.1.3).

In English, for the notes for certification, and as a PDF with a capture for each step on the page "Additional certification info". What stands between angle brackets is filled in on the page itself. No address of an employee: "Our reviewers won't be able to contact you for sign-in information."

> **What the app does.** Twake Chat is LINAGORA's Open Source chat, built on Matrix. Some organizations use it beside Microsoft Teams. This app gives their Teams users their Twake Chat chats in a personal tab, and an activity notification for each new message or invitation. It has no bot, no message extension and no channel tab.
>
> **Why a chat app in Teams.** The app connects the two: people who work in Teams chat with their colleagues who work in Twake Chat, without a second app to watch. This is the interoperability that policy 1140.1.3 names, and Twake Chat's own name and icon tell these chats from those of Teams. The tab does more than show Twake Chat's website: it learns from Teams which organization the person belongs to, Teams' activity feed shows who wrote to them or invited them, and a click there opens that chat in the tab.
>
> **Who can use it.** People whose organization LINAGORA has connected, each with a Twake Chat account that their organization gives them. The test tenant is connected already. The app is in the test tenant's app catalog, has its admin consent and is installed for the test users: you have nothing to upload there. In a tenant whose administrator has not consented for everyone, Teams first asks each person for two permissions, their basic profile and access kept over time, which they accept themselves.
>
> **An app for organizations only.** An organization creates its members' Twake Chat accounts, outside the app. The app therefore offers no sign-up to a person alone: its description and its sign-in screen send them to their administrator or to LINAGORA. See policy 1100.5.
>
> **Purchases.** The app sells nothing. An organization pays LINAGORA for its Twake Chat service, outside the app. The test organization has it: you have nothing to buy or to activate.
>
> **Accounts.** None asks for a second factor. Use a browser profile of its own for each person: Twake's sign-in page remembers the last account.
>
> - Administrator, in Teams: `<user name>`, `<password>`.
> - Ready, in Teams: `<user name>`, `<password>`; in Twake Chat: `<user name>`, `<password>`. It has chats already.
> - New, in Teams: `<user name>`, `<password>`; in Twake Chat: `<user name>`, `<password>`. It has never opened the app.
> - Correspondent, in Twake Chat only, at `<the web client's address>`: `<user name>`, `<password>`.
>
> **1. First opening.** Sign in to Teams as New, open Twake Chat from the app bar, or from Apps. The tab shows "Sign in with Twake". Select it: a window opens on Twake's sign-in page, where New's Twake Chat account signs in. The window closes, and the tab shows the chats. The tab first asks Teams, by single sign-on, which organization the person belongs to. When Teams does not answer, or the person declined its request, the tab says "Teams did not say which organization you belong to": select "Check again" and accept the request.
>
> **2. Read and write.** Sign in to Teams as Ready and open the app. Open the group chat, write a message, add a reaction, send a file.
>
> **3. Activity notification of a message.** Keep Ready signed in to Teams, with another app open. In another browser, sign in to Twake Chat as Correspondent and write in the chat with Ready. Within a few seconds, Ready's Teams shows "`<the correspondent's name>` wrote to you in Twake Chat". Select it: the tab opens on that chat.
>
> **4. Activity notification of an invitation.** As Correspondent, create a group chat and invite Ready. Ready's Teams shows "`<the correspondent's name>` invites you in Twake Chat".
>
> **5. French.** In Teams on the web or on a computer, set Ready's language to French and start Teams again: the two notifications above are in French. On an Android phone, they follow the phone's language. The tab's sign-in screen goes by the language of Teams, and then the tab by that of the person's Twake Chat account, which they choose in Twake: Ready's is English.
>
> **6. Sign out.** In the tab, open the menu, then Settings, then "Sign out". The person leaves Twake Chat alone and stays signed in to Teams, and the activity notifications stop.
>
> **7. An organization that is not connected.** In a tenant of your own, have a Global Administrator add the package to the app catalog, since Teams takes it from nobody else there, then install the app and open the tab: it says that the organization is not connected yet, and links to the app's support page.
>
> **The activity notifications.** The app declares two types, `newMessage` and `newInvitation`, and sends one when somebody writes to the person or invites them in Twake Chat, never for the person's own messages. A chat that they muted sends one for a mention of them alone. A person gets ten a minute at most: past that, the latest one of each chat goes, once its turn comes within ten minutes. The app sends them with its own identity, with the resource-specific permission `TeamsActivity.Send.User`, so that Teams shows the app's icon and not the sender's picture: the text names the sender.
>
> **What the app needs from an administrator.** Allow it in the Teams admin center, grant its admin consent, and install it for the people who need it. The page is linked from the app's description.

## The recording

In the test environment, in English, in six parts under a caption each, without a cut inside a part: the first opening and the sign-in; a group chat, where Ready writes, reacts and sends a file; the activity notification that arrives when Correspondent writes, and the chat it opens; the tab in Teams for Windows; the same notification in Teams for Android, and the chat it opens; the sign-out. The one of 2026-12-29 lasts a hundred seconds, and is made again, by the same scripts, with the version submitted. What an administrator does is in the test notes. It goes to the testers alone. A public video in the listing is recommended, not required.

## Before each submission

1. The package passes Microsoft's [validation tool](https://dev.teams.microsoft.com/tools/store-validation), which "automatically checks your app's configurations against the same test cases used during Teams Store validation". The package of the development platform passed on 2026-12-30, with no error and no warning; the account that signed in had a Teams licence and no administrator's role. The package of production, which has another address and another Entra app, passes it again.
2. The publisher of the app's Microsoft Entra app is verified ([#510](https://github.com/linagora/twake-teams-connect/issues/510)).
3. Every link of the package and of the listing opens in a private window.
4. The test tenant has the version submitted in its org catalog, with its administrator's consent; the tenant registry and the web client's `TEAMS_APP_IDS` hold the id that the catalog gave it.
5. The test notes are played word for word, on the web in Microsoft Edge and in Google Chrome, on a computer and on a phone, since policy 1140.4.1 names these two browsers beside Windows, macOS, iOS and Android: "App validation is performed across desktop, web, and mobile clients." ([Publish your app](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/publish), updated 2026-08-22).
6. The screenshots and the recording show the version submitted.
