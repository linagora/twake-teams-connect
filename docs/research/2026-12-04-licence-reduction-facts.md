# Facts for the licence reduction paths

On 2026-12-04 the user set the maximal reduction of Teams licences as the objective of the project, for two cases: the sponsor's internal users who chat with partners, and a group whose field staff moves to Twake Chat while its managers stay on Teams. This note holds the facts read that day for the decisions that followed, ADR 0006 and ADR 0007. Read date for every source: 2026-12-04. Mode: read-only.

## 0. How to read this file

- Microsoft pages: the page date is the `updated_at` meta, as in `docs/feasibility.md`. Link texts are the page slugs. The quotations come from the page text read through a fetch tool; unlike the note of 2026-11-14, they were not checked by script against saved pages.
- Twake code: read in local checkouts, at the branch and commit given. The remotes could not be fetched that day, so a later commit of the default branch may differ.
- INFERENCE marks a conclusion that no source states. "Not found" says where I looked, and is not a proof of absence.

## 1. A guest account and a partner of another tenant in one chat

Question: can an internal user's guest account in partner tenant A share a 1:1 or group chat with a partner of tenant B, who comes through Teams external access?

Not found, in the seven pages of section 5. What they say nearby:

- communicate-with-users-from-other-organizations (2026-08-07), table "Things people outside your organization can do", row "Be added to a group chat": Yes for "External access users" and Yes for "Guests". The page does not say that both can be in the same chat.
- Same page: guests "need to switch organizations in Teams to interact with your organization."
- guest-experience (2026-02-04), calling table: "Can be the target of a federated call" and "Can make a federated call" are "No" for a guest. This is about calls, not chats.
- external-guest-access (2026-11-30): "Guest accounts aren't used as part of external chat and meetings."

The guest account run tests it as a secondary point (ADR 0006).

## 2. People of one organization, in Teams and in Twake Chat

- guest-access (2026-08-07): "Only people from outside your organization can be invited as guests." A Teams colleague cannot meet an internal user of the same organization through a guest account.
- what-are-tabs (2026-09-08): "Tabs are client-aware webpages embedded in Microsoft Teams, Outlook, and Microsoft 365." "They're simple HTML `<iframe/>` tags that point to domains declared in the app manifest and can be added as part of a channel inside a team, group chat, or personal app for an individual user." One scenario reads "Bring an existing web-based resource inside Teams."
- tab-requirements (2026-05-29):
  - "Enable discovery of your tab pages in an iFrame by utilizing X-Frame-Options and Content-Security-Policy HTTP response headers."
  - "Set Content Security Policy headers to allow Teams and any other host applications of your app:", with `teams.microsoft.com` and `*.teams.microsoft.com` as frame ancestors for Teams, and a warning to add `https://*.cloud.microsoft` to `frame-ancestors`.
  - "After your page loads, make a call to `app.initialize()`, or else your page isn't displayed."
  - "Sign-in pages don't render in iFrames as a safeguard against clickjacking. Your authentication logic needs to use a method other than redirect. For example, use token-based or cookie-based authentication."
- teams-send-activityfeednotifications (2026-11-26): "You can use the activity feed notification APIs in Microsoft Graph to extend this functionality to your apps." "You can use delegated or application permissions to send activity notifications." "The Teams app must be installed for the recipient, either personally or in a team or chat they're part of."
- manage-apps (2026-08-18): "As an admin, you control access to all types of agents and apps that are used across your organization." "You can also upload and approve custom agents and apps." The page says that app permission policies give way to app-centric management.
- Not read: how a Teams admin installs an app for many users at once.

## 3. Twake Chat web in a Teams tab

- twake-space-chat, branch `chore/verify-front-287-288`, commit `58dad9f` (2026-10-09), `docker/40-twake-env.sh`:
  - line 73: the Content-Security-Policy of the app ends with `frame-ancestors 'none'`;
  - line 87: the `/embed/` routes have `frame-ancestors 'self' $space_origin`;
  - lines 75-80, comment: these routes are "framed by Twake Space (TWAKE_SPACE_URL) and by Chat itself, which signs in in a hidden frame through the homeserver and the identity provider".
- Same checkout: no `teams-js` or `microsoftTeams` in `src/` or `package.json`.
- INFERENCE: a Twake Chat tab needs Teams' hosts in `frame-ancestors` on the routes it shows, a call to `app.initialize()`, and a sign-in that works when Teams frames the page. Whether the hidden frame sign-in works there is a hypothesis for the prototype: inside Teams, the browser may treat Twake Chat's cookies as third-party.

## 4. A partner in Twake Chat by link

- ToM-server, branch `feat/bots-harness`, commit `d40eeb8` (2026-10-07):
  - `src/modules/legacy/tom-server/invitation-api/routes/index.ts`, lines 261-267: the route that accepts an invitation runs `cookieAuthMiddleware.authenticateWithCookie` and `authenticate` before `controller.acceptInvitation`, so only a signed-in user accepts.
  - `src/modules/legacy/tom-server/invitation-api/services/index.ts`, from line 466: `_processInvitation` checks the expiry, creates a private chat between the new user and the sender, marks it as a direct message and records the user's Matrix id. Lines 871-872: the invitation link is the `signup_url` with an `invitation_token` parameter.
  - `src/config/schema.ts`, line 511: `enable_invitations` defaults to `false`.
- twake-workplace-docker, branch `main`, commit `931a8d6` (2026-11-26), `chat_app/synapse/homeserver-postgres.yaml.template`: `enable_registration: false` (line 93), `allow_guest_access: False` (line 97).
- twake-workplace-private-cp-assistants, branch `feat/control-plane-assistants`, commit `eb034c7b` (2026-10-08), `twake-chat-control-plane/src/services/kubernetes/templates/twake-chat-values-template.yaml`, the Synapse of one customer:
  - lines 95-96: Synapse's own registration is off;
  - line 116: sign-in goes through the platform's shared OIDC provider, with `enable_registration: true`;
  - lines 117-131, comment: with no filter, "ANY authenticated platform user is auto-provisioned onto whatever tenant they visit"; requiring the `organizationId` claim "fences registration and login to this org", but this must not be deployed before the provider emits that claim (#1512);
  - lines 133-135: that requirement.
- INFERENCE: today a person joins a conversation on the sponsor's homeserver only with a Twake platform account, opened through sign-up. Whether the deployed homeservers already require the sponsor's `organizationId` was not checked. No path found lets a person without an account join by a link.

## 5. Sources

Microsoft pages, read on 2026-12-04, with the page date:

- [guest-experience](https://learn.microsoft.com/en-us/microsoftteams/guest-experience) (2026-02-04)
- [guest-access](https://learn.microsoft.com/en-us/microsoftteams/guest-access) (2026-08-07)
- [communicate-with-users-from-other-organizations](https://learn.microsoft.com/en-us/microsoftteams/communicate-with-users-from-other-organizations) (2026-08-07)
- [trusted-organizations-external-meetings-chat](https://learn.microsoft.com/en-us/microsoftteams/trusted-organizations-external-meetings-chat) (2026-08-07)
- [native-chat-for-external-users](https://learn.microsoft.com/en-us/microsoftteams/native-chat-for-external-users) (2026-04-14)
- [collaborate-guests-cross-cloud](https://learn.microsoft.com/en-us/microsoftteams/collaborate-guests-cross-cloud) (2026-08-07)
- [external-guest-access](https://learn.microsoft.com/en-us/microsoft-365/enterprise/external-guest-access) (2026-11-30)
- [what-are-tabs](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/what-are-tabs) (2026-09-08)
- [tab-requirements](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/tab-requirements) (2026-05-29)
- [teams-send-activityfeednotifications](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications) (2026-11-26)
- [manage-apps](https://learn.microsoft.com/en-us/microsoftteams/manage-apps) (2026-08-18)

Twake repositories, read in local checkouts on 2026-12-04: ToM-server, twake-workplace-docker, twake-workplace-private-cp-assistants and twake-space-chat, at the commits given above.
