# Facts for the Twake Chat tab prototype

On 2026-12-15 the maintainer framed the throwaway prototype of the Twake Chat tab, which comes before Lot 6 ([PRD](../prd.md), Lot 0, action 7; [feasibility](../feasibility.md), §11, action 18). This note holds the facts read that day: the sources of [ADR 0007](../adr/0007-teams-colleagues-chat-in-a-twake-chat-tab.md) read again, and what the framing needed on sign-in in a tab, activity notifications, installing the Teams app and the Twake Chat web client. Read date for every source: 2026-12-15. Mode: read-only.

## 0. How to read this file

- Microsoft pages: the page date is the `updated_at` meta, as in `docs/feasibility.md`. Link texts are the page slugs. Each page was saved, then turned into text by a script; the quotations come from that text.
- Twake Chat web client: the private repository twake-space-chat, read at `a6df548` (2026-12-15), the head of its default branch that day.
- INFERENCE marks a conclusion that no source states. HYPOTHESIS marks what the prototype tests.

## 1. ADR 0007's sources, read again

The five Microsoft pages ADR 0007 cites still say what the [facts of 2026-12-04](2026-12-04-licence-reduction-facts.md), §2, quote. Four keep their date. guest-access now dates from 2026-12-09 and still reads: "Only people from outside your organization can be invited as guests."

## 2. Sign-in in a tab

- create-personal-tab (2026-11-03): "Teams loads the contentUrl specified in your manifest, embeds it in an <iframe>, and renders it in your tab."
- tab-requirements (2026-05-29):
  - the hosts to allow in `frame-ancestors` are now a table: "All hosts (New)", `*.cloud.microsoft`; Teams, `teams.microsoft.com, *.teams.microsoft.com`;
  - "Update TeamsJS library to v.2.19.0 or later. You must call microsoftTeams.app.initialize() to avoid seeing a warning in the new domain.";
  - "Sign-in pages don't render in iFrames as a safeguard against clickjacking. Your authentication logic needs to use a method other than redirect."
- samesite-cookie-update (2026-07-13):
  - "Any cookies used by embedded content are considered as third party when the site is displayed in an <iframe>.";
  - "Third-party cookies are in the process of being deprecated across all major browsers. All third party cookies set in the top-level domain are blocked when that domain is embedded in an iframe.";
  - "This deprecation affects a common scenario where the external app is rendered within Teams at various entry points, including personal apps, channel tabs, and conversational tabs, across web, desktop, and mobile Teams clients.";
  - "Pop-out authentication isn't affected by third-party cookie deprecation": "Chromium-based browsers like Google Chrome and Microsoft Edge allow access to cookies that are unpartitioned, secure, and SameSite=None. This is true when the cookies are set in a popped-out window from the iframe to be accessible in the iframe."
- auth-flow-tab (2026-07-20): "The tab then calls the authentication.authenticate() method." "Teams opens the start page in an iframe in a pop-up window." "the start page must be on a domain that is in its validDomains list, and on the same domain as the post sign in redirect page." Back from the identity provider, "The tab checks that the returned state value matches what was saved earlier, and calls authentication.notifySuccess()", then "Teams closes the pop-up window." Of the tab's context: "don't use this information to authenticate the user."
- tab-sso-overview (2026-07-22): "The tab app makes a JavaScript call to getAuthToken(), which tells Teams to obtain an access token": a Microsoft Entra ID token for the Teams user.
- teams-client-system-requirements (2026-12-09): the requirements of Teams for Windows and of Teams for macOS both list "Webview2". For Teams on the web: "The browser must be configured to allow third-party cookies for some third-party or line-of-business (LOB) apps to function properly." "Teams for Web isn't supported on mobile browsers."
- INFERENCE: Teams desktop shows a tab in WebView2, a Chromium engine, on Windows and on macOS.

## 3. Activity notifications

- teams-send-activityfeednotifications (2026-11-26):
  - "The Teams app manifest must have the Microsoft Entra app ID added to the webApplicationInfo section.";
  - "The systemDefault activity type is reserved, allowing you to provide free-form text in the Actor+Reason line of the activity feed notification.";
  - "The Teams app must be installed for the recipient, either personally or in a team or chat they're part of.";
  - "You can use delegated or application permissions to send activity notifications. When you use application permissions, we recommend that you use resource-specific consent (RSC) because the TeamsActivity.Send.User permission allows the user to consent to send activity notifications. You must declare RSC permissions in your Teams app manifest schema.";
  - "To show activity feed notifications on iOS and Android clients, the app must be included in the allow list. Only third-party apps are supported.";
  - "notifications can be sent in bulk to up to 100 users at a time.";
  - for a topic whose source is `text`: "webUrl is required when you use topic source as text." "The webUrl must start with the Microsoft Teams domain (teams.microsoft.com, for example)."
- userteamwork-sendactivitynotification (2025-11-08): delegated, work or school account, `TeamsActivity.Send`; application, `TeamsActivity.Send.User` as the least privileged, then `TeamsActivity.Send`. "The TeamsActivity.Send.User permission uses resource-specific consent."
- resource-specific-consent (2026-12-08): `TeamsActivity.Send.User` is among the low-risk permissions "always consented to upon installation". "Additionally, the TeamsActivity.Send RSC application permission is always enabled at the tenant level. App users don't need administrator consent to use it."
- deep-link-application (2026-07-29): a deep link to a personal tab has the form `https://teams.microsoft.com/l/entity/<appId>/<entityId>?tenantId=<tenantId>&webUrl=<entityWebUrl>&label=<entityLabel>&context=<context>&openInMeeting=false`; an item within the tab is named in `context`, as `{"subEntityId": "task456"}`.
- INFERENCE: a custom app that a tenant uploads is not a third-party app in this sense, so its activity notifications would not show in Teams on iOS and Android. To check before the Go / No-Go of case 2.
  - Run of 2026-12-18: Teams for Android showed the activity notifications of the dev platform's Teams app, a custom app the tenant uploaded, in its feed and as Android notifications ([run](2026-12-18-teams-mobile-and-mac-run.md)). Teams for iOS was not run.

## 4. Installing the Teams app

- apps-upload (2026-11-03): "If you want to test the app, you can assign users an app setup policy that allows uploading custom apps". "App upload and installation are supported in Teams for desktop and web".
- teams-custom-app-policies-and-settings (2026-10-15): "The setting named Upload custom apps in the app setup policy lets assigned users upload custom apps."
- teams-app-setup-policies (2026-08-18): "Setup policies let you add the allowed agents and apps on behalf of users when they use Teams". "After you edit or assign a policy, it can take a few hours for changes to take effect." "If your organization uses app centric management functionality, then use Manage apps page to install agents and apps for users."
- userteamwork-post-installedapps (2025-07-23): an app installs an app for a user through Graph; "If you want your app to install, get, upgrade, or remove an app for the user, you must use the TeamsAppInstallation.ReadWriteForUser permission", `TeamsAppInstallation.ReadWriteForUser.All` with application permissions.
- This answers what ADR 0007 had not read: the Teams app is installed for many users at once by a setup policy, by the Manage apps page of app-centric management, or through Graph.

## 5. The Twake Chat web client at `a6df548`

- `docker/40-twake-env.sh`:
  - line 91: the main page's Content-Security-Policy ends with `frame-ancestors 'none'`;
  - lines 93-99, comment: the `/embed/` routes are "framed by Twake Space (TWAKE_SPACE_URL) and by Chat itself, which signs in in a hidden frame through the homeserver and the identity provider";
  - lines 103-113: the framed pages' policy has `frame-ancestors 'self'` with Twake Space's origin, and Twake Mail's for `/intents`.
- `src/app/embedSignIn.ts`:
  - lines 4-15, comment: "the identity provider refuses to show its portal in a frame"; "The SSO of Synapse runs in a hidden frame, or in a popup when the identity provider has to show its page; both come back on EMBED_CALLBACK_PATH, which hands the URL to the page that asked over a BroadcastChannel";
  - line 25: the hidden frame gives up after 10 seconds;
  - lines 122-133: the popup opens by `window.open`, which "must run from a click, or the browser blocks it", and loses its `opener`.
- `DECISION.md`, D937 (line 4525), of 2026-12-15: a Cozy intent frame opens signed in by a session code of the Cozy stack, "so the frame never walks the SSO login chain, which cannot finish in a frame".
- `README.md`: line 76, "The Matrix session is kept in IndexedDB under a key the browser cannot export, and outlives the tabs"; line 147, Synapse's `sso.client_whitelist` takes the client's `/callback` and `/embed/callback`; line 167, an end-to-end stack with Synapse and Dex.
- No `teams-js` or `microsoftTeams` in `src/` or `package.json`.

## 6. Hypotheses the prototype tests

- HYPOTHESIS: in Teams, the client's popup is a window of the client's own site, while the tab is a frame under Teams' site; a browser that partitions BroadcastChannel by top-level site never hands the popup's callback to the tab.
- HYPOTHESIS: Teams desktop opens a `window.open` from a tab in the system browser rather than in a window of its own.
- HYPOTHESIS: the Matrix session the tab keeps in its storage survives a reload and a restart of Teams.
- The [run of 2026-12-15](2026-12-15-teams-tab-prototype-run.md) tested the first and the third in Teams on the web (§3 there); the second waits for a run in Teams for Mac.

## 7. Sources

Microsoft pages, read on 2026-12-15, with the page date:

- [what-are-tabs](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/what-are-tabs) (2026-09-08)
- [tab-requirements](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/tab-requirements) (2026-05-29)
- [teams-send-activityfeednotifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-26)
- [guest-access](https://learn.microsoft.com/en-us/microsoftteams/guest-access) (2026-12-09)
- [manage-apps](https://learn.microsoft.com/en-us/microsoftteams/manage-apps) (2026-08-18)
- [create-personal-tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/create-personal-tab) (2026-11-03)
- [samesite-cookie-update](https://learn.microsoft.com/en-us/microsoftteams/platform/resources/samesite-cookie-update) (2026-07-13)
- [auth-flow-tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/auth-flow-tab) (2026-07-20)
- [tab-sso-overview](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview) (2026-07-22)
- [teams-client-system-requirements](https://learn.microsoft.com/en-us/microsoftteams/teams-client-system-requirements) (2026-12-09)
- [userteamwork-sendactivitynotification](https://learn.microsoft.com/en-us/graph/api/userteamwork-sendactivitynotification) (2025-11-08)
- [resource-specific-consent](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent) (2026-12-08)
- [deep-link-application](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-application) (2026-07-29)
- [apps-upload](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload) (2026-11-03)
- [teams-custom-app-policies-and-settings](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings) (2026-10-15)
- [teams-app-setup-policies](https://learn.microsoft.com/en-us/microsoftteams/teams-app-setup-policies) (2026-08-18)
- [userteamwork-post-installedapps](https://learn.microsoft.com/en-us/graph/api/userteamwork-post-installedapps) (2025-07-23)

Twake repository, read in a local checkout on 2026-12-15: twake-space-chat, at the commit given above.
