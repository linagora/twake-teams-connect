# The way to the Teams Store: facts read on 2026-12-26

## 0. How to read this file

- What Microsoft's pages say about the steps the [study of 2026-12-22](2026-12-22-teams-store-study.md) left open, once the maintainer decided to take Twake Chat to the Teams Store ([decisions](../decisions.md), 2026-12-26). It completes the study and replaces nothing in it.
- Every page was read on 2026-12-26; the date after its name is the page's own. RUN marks what a test showed, INFERENCE what the pages suggest without saying it, and NOT FOUND what they do not say.
- The design these facts lead to is [ADR 0014](../adr/0014-one-address-and-one-notification-service-for-the-teams-stores-app.md).

## 1. The publisher

- A work account registers the apps. "The app that's to be publisher verified must be registered by using a Microsoft Entra work or school account. Apps that are registered by using a Microsoft account can't be publisher verified." ([Publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview), 2026-12-05). INFERENCE: an app registered by a personal Microsoft account that administers a directory has to be registered again, which gives it another client id and makes every tenant consent again. So the publisher is verified before a sponsor's tenant consents.
- The partner account is the "partner global account (PGA) for the developer's organization", its verification complete (same page). The Microsoft 365 and Copilot program, which publishes in the Store, is joined with the id of a location of that account instead: "Don't select the global Partner ID." ([Enroll in Partner Center](https://learn.microsoft.com/en-us/partner-center/account-settings/create-account), 2026-10-28).
- The publisher's domain is that of the email address used to verify the partner account, or a custom domain verified by DNS in the app's tenant (Publisher verification). NOT FOUND: whether a domain that another tenant already verified is accepted.
- Partner Center takes a work account that is a Global Administrator, and a primary contact whose address is "not a personal or free email account" ([The verification process](https://learn.microsoft.com/en-us/partner-center/enroll/understand-the-verification-process), 2026-07-28).

## 2. The submission

- "It typically takes four to six weeks to complete an app submission and get it approved, and often require multiple submissions." ([Submission guide](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/add-in-submission-guide), 2026-10-01).
- A name is reserved before the app exists: "you have three months to submit your solution" ([Reserve a name](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/reserve-solution-name), 2025-09-25).
- Two answers cannot be taken back after the first publication: Microsoft's standard end user agreement, "this can't be reversed once your app is published", and the date of the publication (Submission guide).
- Teams for iOS offers the app only if LINAGORA's Apple Developer ID is in Partner Center first: "If you don't enter this information, your app won't be available for acquisition on iOS mobile devices" (Submission guide).
- Microsoft's testers get accounts of a tenant where the app is set up: "You must ensure the provided test accounts or test environment is valid in perpetuity, that is till the app is live on the commercial marketplace." ([Validation guidelines](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines), 2026-10-23).

## 3. Two languages

- The manifest names a default language, and a file for each other one, by language rather than by region: "you must provide top level, language only translations in your manifest. For example, en instead of en-us." ([App localization](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/apps-localization), 2026-07-23). The default language is what a person of any other language reads.
- "App metadata content must be the same in en-us and other localization languages." and "Supported languages must be displayed in the AppSource app description." (Validation guidelines, both must fix).
- "Notifications must be localized per the supported languages configured for your app." (Validation guidelines, must fix). A notification of the reserved type `systemDefault` carries a text that the service writes, in the one language that it knows. A type declared in the manifest carries a `templateText`, which Teams takes in the reader's language from the language files, with the values that the service gives for its parameters ([Send activity feed notifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications), 2026-11-26; [the manifest's activity types](https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/root-activities-activity-types), 2026-11-25).
- `actor` is a parameter that Teams fills: "In application-only calls, it takes the name of the Teams app." (Send activity feed notifications). INFERENCE: the sender's name therefore needs a parameter of another name.
- NOT FOUND: whether Teams translates the preview, the topic or a parameter's value. INFERENCE: they hold no sentence, only names.
- "All the notification triggers specified in your app configuration must work." and each declared type must be seen by the testers (Validation guidelines, must fix): one type per kind of activity notification that the service sends, and no other.

## 4. Activity notifications in the Store

- "Apps mustn't send more than 10 notifications per minute to a user." and none twice (Validation guidelines, must fix). The service bounds its sending for a tenant and not for a person.
- The content names the app (must fix). "Notifications triggered by a user must include the user's avatar." (must fix), while a notification sent by the app shows the app's icon: "For app-generated notifications, the user logo is replaced with the app logo." (Send activity feed notifications). NOT FOUND: whether the validation takes a chat's notification as triggered by a user when the app alone can send it. The test notes explain it.
- "Notifications must display within five seconds of user action." in one section, two seconds in another (Validation guidelines, must fix). RUN: on 2026-12-26 a trial notification reached Teams for Android four seconds after its sending.
- The allow list of Teams for iOS and Android stays as the study found it: "Only third-party apps are supported." (Send activity feed notifications); NOT FOUND: how an app joins it.

## 5. A token of any tenant

- The signing keys do not depend on the tenant: the application checks that the issuer is `https://login.microsoftonline.com/{tenantid}/v2.0` for the token's own tenant, "should ensure that the tenant-id claim is a guid and that the issuer and tenant id match", and uses "the immutable claim values tid and oid as a combined key" ([Access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens), 2026-12-17; [Validating claims](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation), 2026-12-05).
- RUN: the key set of `https://login.microsoftonline.com/organizations/discovery/v2.0/keys` holds the keys of work and school accounts alone, each with that issuer; the set of `common` adds the keys of personal accounts.
- In a tenant other than the app's, Teams asks each person for their consent once, unless an administrator gave it for all; "Microsoft Entra tenant consent policies can block user consent and require administrator approval" ([SSO in Tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview), 2026-07-22).

## 6. The tab as it is today, against the rules of a tab

The Validation guidelines, and what the tab of the trial of 2026-12-19 shows in Teams for Mac on 2026-12-26.

- "Bottom rail used for navigation in tabs mustn't conflict with Teams native mobile app navigation." (must fix). Twake Chat's four sections are a bar of icons with their name below, at the bottom of the list. On a phone, that bar stands above Teams' own.
- "Tabs mustn't have a duplicate header." (good to fix). Teams shows the app's icon and name, and Twake Chat shows its own below.
- "Tabs must respond within two seconds or display a loading message or warning." (must fix). RUN: the first start in Teams for Mac took about 1 min 40 s on 2026-12-16 ([the client's changes](../twake-chat-client-changes.md)).
- "Tabs mustn't allow users to navigate outside Teams for the core app experience.", and what opens elsewhere says so in its text and with a pop-out icon (must fix).
- "The sign in screen area mustn't use large logos." and an app that depends on accounts of its own "must provide a way forward for new users to sign up or contact the app publisher", in the manifest, the listing and the first screen (must fix).
- On iOS and Android, "If your app requires an account, users can sign up for an account at no charge. The use of the term free or free account is prohibited." (must fix).

These belong to the Twake Chat client, whose team decides how it meets them.

## 7. What stays for a submission to settle

As the study's section 7 lists: whether the Store takes a tab that shows Twake Chat, under the rule on a tab's value and the one on similar chat platforms; whether the installation of a Store app creates the app's service principal in the tenant and grants its permission to send; the allow list of iOS and Android; and the avatar of section 4.
