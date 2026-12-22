# What the onboarding of a tenant can automate

The maintainer wants a tenant's onboarding to be as simple as possible: the platform does every Microsoft step that Microsoft lets it do, and the tenant admin does the rest. This note holds the Microsoft facts that decide which step can be automated, with which Graph call, which permission and which Entra role. It decides nothing and changes nothing in any tenant. Read on 2026-12-22 on learn.microsoft.com, with `curl` and the page's own metadata (`updated_at`), and in this repository at `origin/main` (46f37ca). Mode: read-only. No tenant was signed in to, no Graph call was made, no script was run, and no `az` or PowerShell command ran against Microsoft.

In this note, onboarding means every step in a Microsoft tenant, the tenant connection (consent, then sign-in through the connection URL) being the first. Case 1 is the internal users' chats with partners and Teams users through their guest accounts. Case 2 is the Teams colleagues' chats through the Twake Chat tab of the Teams app.

## In short

- A guest account's redemption has no API: the person goes through the browser steps themselves, with a passcode when the address belongs to no Entra tenant [S1, S2, S3]. With `sendInvitationMessage` false, the platform gets the redemption link and can deliver it itself [S4]. Whether the bridge's own sign-in redeems the invitation on the spot is not documented.
- Four calls do not run with application permissions: adding a guest to a team on `/teams/{id}/members`, publishing or updating an app in the organization's catalog, and reading or writing `teamsAppSettings` [S5, S6, S7, S8, S9]; an application invitation also fails where B2B invitations are disabled [S4]. So even with an onboarding app, a few steps need an admin's delegated token.
- Delegated consent alone, as the bridge's six permissions, takes a Cloud Application Administrator or an Application Administrator; consent to Graph application permissions takes a Privileged Role Administrator [S10]. The `/.default` of the bridge's own app asks for everything registered on it [S11], so application permissions belong in a separate onboarding app (INFERENCE). `AppRoleAssignment.ReadWrite.All` lets an app grant rights to itself and others [S12], and `Application.ReadWrite.OwnedBy` reaches only what the app owns, with no documented way for an onboarding app to come to own the bridge's service principal [S12, S13].
- Case 2: a custom app's `webApplicationInfo.id` must be registered in the tenant that installs it, so each tenant keeps its own Entra app and package, as today [S14]. One LINAGORA multi-tenant app means the Teams Store, with Partner Center, publisher verification and a validation of at least one business day [S15]. The install for users runs with application permissions [S16]; an app setup policy has no documented Graph route.
- Delays: a guest waits up to 12 hours after being added to a team [S17]; Teams guest settings take up to 24 hours [S18]; organization-wide app settings, app setup policies and an uploaded custom app take a few hours [S19, S20, S21].
- Defaults help: Teams guest access and guest chat are On, everyone may invite guests, and the one-time passcode is On [S22, S3]. Graph reads and changes who may invite, the passcode and cross-tenant access [S23, S3, S24]; for Teams guest settings, the domain allow and block list and the groups' guest setting, no generally available Graph route is documented.

## 0. How to read this file

- A page's date is its `updated_at` meta, as in the other notes of this folder. Sources are numbered and listed in section 6, and a fact cites its source by its number in square brackets. A quotation is a short sentence of the page, between quotation marks.
- `repo` marks a fact read in this repository at 46f37ca: `docs/setup-m365.md`, `scripts/setup-partner-tenant.ps1`, `scripts/setup-linagora-app.ps1` and `docs/feasibility.md`.
- INFERENCE marks a conclusion that no source states. It is kept on its own line or in its own sentence.
- "Not found" says where I looked. When two pages disagree, the text says so.
- A few web searches were also run, for how an app becomes owner of a service principal, the allow and block list of invitations through Graph, and app setup policies through Graph. Their answers were summaries and Microsoft Q&A threads, which are not documentation. None of them is used as a fact.
- Delegated permissions and application permissions are Microsoft's two permission types: a delegated call acts for a signed-in user, an application call acts as the app alone [S25].

## 1. The steps, and what can automate each

### 1.1 The four routes

Route 1 is a delegated token of the tenant admin, got in the same browser session as the connection URL's consent, used at once and never kept. Route 2 is application permissions of a LINAGORA app, granted once by the tenant admin. Route 3 is the script that exists (`scripts/setup-partner-tenant.ps1`). Route 4 is no automation, and why.

Facts that hold for route 1:

- A delegated call is worth what the admin's Entra roles are worth: "However, the application can't access anything the signed-in user couldn't access." [S25]. Each call in the tables below has its roles.
- Every write permission of the case 1 tables is marked admin consent required "Yes" in its delegated form in the permissions reference [S12]. They need a tenant-wide grant or the admin's own grant: "Administrators can grant consent for themselves or for the entire organization." [S26]. A grant for one person only goes through Graph, with `consentType` `Principal` [S27].
- At an interactive consent prompt, the checkbox that consents for the whole tenant "only shows for at least the Privileged Role Administrator role, so Cloud Admin and App Admin don't see this checkbox." [S28]. That sentence sits under the case of a permission the user has the right to grant. Whether an Application Administrator gives a tenant-wide consent to scopes that need an admin by an interactive prompt: Not found (section 5).
- "Clients can't combine static (.default) consent and dynamic consent in a single request." [S29]. The consent leg of the connection URL uses `/.default`, and the sign-in leg names its scopes, so they are two requests, as they are today.
- Incremental consent "only applies to delegated permissions and not to application permissions." [S30].
- Two pages disagree in part. The admin consent endpoint's page says the scope can be static or dynamic [S11], and the consent types page says "Admin consent done on behalf of an organization requires the static permissions registered for the app." [S30]. The run of 2026-12-14 sides with the second: the dynamic admin consent URL for `User.ReadBasic.All` alone ended on an error page, and registering the permission on the app, then granting consent in the admin center, worked. The run does not tell what the URL granted (repo: `docs/setup-m365.md`).

Facts that hold for route 2:

- "Application permissions always require admin consent." [S30]. The role that gives it: "Privileged Role Administrator, for granting consent for apps requesting any permission, for any API." The Cloud Application Administrator, AI Administrator and Application Administrator roles give consent for any permission "except Microsoft Graph app roles (application permissions)." [S10]. A consent to delegated permissions alone, as the bridge's today, needs the second list.
- "In order to request app permissions, you must use the /.default value." [S11]. A static `/.default` "will function like the v1.0 admin consent endpoint and request consent for all scopes found in the required permissions (both user and app)." [S11].
- INFERENCE: application permissions added to the bridge's own app registration would be requested by every tenant connection's `/.default`, would need a Privileged Role Administrator in every tenant, and would stay granted to the app that also holds each internal user's chat tokens. A separate LINAGORA onboarding app keeps the bridge's consent as it is, six delegated permissions that a Cloud Application Administrator or an Application Administrator can give, and asks the tenant admin one more consent. The platform creates apps with `scripts/setup-linagora-app.ps1` (repo), and a second app would be created the same way.
- What an onboarding app would hold, standing, in each tenant: `AppRoleAssignment.ReadWrite.All` carries the caution "allow an application to grant additional privileges to itself, other applications, or any user." [S12]. `DelegatedPermissionGrant.ReadWrite.All` is described as managing "permission grants for delegated permissions exposed by any API" [S12]. INFERENCE: a leaked credential of such an app would be an escalation path in every connected tenant.
- `Application.ReadWrite.OwnedBy` is the narrow option: it "allows the same operations as Application.ReadWrite.All but only on applications and service principals that the calling app is an owner of." [S12]. It reaches the bridge's service principal in a customer's tenant only if the onboarding app owns it. Adding an owner is a call that itself needs `Application.ReadWrite.OwnedBy` and `Directory.Read.All` [S13]. Not found: how ownership of a service principal that a consent created is set (pages read: S31, S32, S13, S33). INFERENCE: the first owner cannot come from `OwnedBy` itself, so it would take a person or `Application.ReadWrite.All`.

Facts that hold for route 3: the script signs in to Microsoft's own app "Microsoft Graph Command Line Tools" with PowerShell 7 and `Microsoft.Graph.Authentication` 2, asks for five write scopes (`User.Invite.All`, `TeamMember.ReadWriteNonOwnerRole.All`, `Application.ReadWrite.All`, `DelegatedPermissionGrant.ReadWrite.All`, `AppRoleAssignment.ReadWrite.All`) and two read scopes (`Directory.Read.All`, `TeamMember.Read.All`), reads the tenant first, and makes only the changes still to make (repo). It needs the team's id, a CSV of the internal users and the bridge's app id, and an admin who runs PowerShell 7 or Azure Cloud Shell (`-UseDeviceCode`) (repo). It does not create the team. Each write scope is "Yes" for admin consent in its delegated form [S12]. Against the least privileged permissions of the calls (table 1.3): `Application.ReadWrite.All` is the least privileged delegated permission for creating and updating a service principal [S31, S32]; the app role assignment lists `AppRoleAssignment.ReadWrite.All` with `Application.Read.All` as its least privileged pair [S34]; the other three write scopes are the least privileged ones of their calls [S4, S5, S35].

### 1.2 Case 1: who does each step today, and the routes

| Step | Who does it today | Route 1: admin's delegated token | Route 2: application permission | Route 3: script | Route 4: not at all |
| ---- | ----------------- | -------------------------------- | ------------------------------- | --------------- | ------------------- |
| 1.1 Consent and sign-in through the connection URL | The platform's page; the tenant admin clicks, consents and signs in. A home tenant's connection ran against Microsoft on 2026-12-21; no partner tenant's has (repo) | This is the session itself | The same consent, by a Privileged Role Administrator, if the permissions are application permissions [S10] | Does the consent by `POST /oauth2PermissionGrants` (repo) | The consent itself: it takes an admin with a role [S10] |
| 1.2 Require assignment | The tenant admin, by hand in the Entra admin center, or the script (repo) | Yes: `PATCH` of the service principal, `Application.ReadWrite.All` delegated [S32] | `Application.ReadWrite.OwnedBy` only on an owned object, else `Application.ReadWrite.All` [S32, S12] | Done (repo) | No |
| 1.3 Assign accounts | The tenant admin by hand, or the script for guest accounts (repo) | Yes: `AppRoleAssignment.ReadWrite.All` with `Application.Read.All` [S34] | The same permissions, as application permissions [S34] | Done for the guest accounts it invites (repo) | Group assignment needs Entra ID P1 or P2 [S36] |
| 1.4 Invite the guest account | The partner tenant's tenant admin, by hand or by the script (repo) | Yes: `User.Invite.All` [S4] | Yes, but "Application permissions (app-only) don't work if B2B invitations are disabled on the tenant." [S4] | Done, with the invitation email (repo) | The redemption: "no API is available" [S1] |
| 1.5 Add the guest account to a team | The tenant admin or a team owner, or the script (repo) | Yes: `TeamMember.ReadWriteNonOwnerRole.All` [S5] | No: "Using application permissions to add guest members to a team is not supported." [S5]. The group's members call takes `GroupMember.ReadWrite.All` [S37] | Done (repo) | A delay of up to 12 hours [S17] |
| 1.6 Assign the guest account | As 1.3, once the guest account exists | As 1.3 | As 1.3 | Done, after a wait for Graph to find the guest (repo) | As 1.3 |
| 1.7 Optional consent: `Files.Read.All`, `User.ReadBasic.All` | The tenant admin; dynamic consent failed on 2026-12-14, registration then consent worked (repo) | A second `/.default` consent after the permissions are registered on the app [S11, S30], or `POST` or `PATCH` of `/oauth2PermissionGrants` [S35, S38] | `DelegatedPermissionGrant.ReadWrite.All`, which an app may hold [S35, S38] | `-Files` and `-Photos` (repo) | The two permissions do not need admin consent in their delegated form [S12], but an application that requires assignment cannot be consented by its users [S39] |
| 1.8 A person joins the allowlist for a partner tenant | The bridge admin changes the allowlist on the platform; then steps 1.4 to 1.6 repeat for the person (repo) | The tenant admin must sign in again each time. INFERENCE: a token used at once and never kept cannot serve a later change | The only route that runs with no admin present. 1.4 and 1.6 work; 1.5 needs the group call | A second run does the new person only (repo) | The person's redemption in a browser [S1] |

### 1.3 Case 1: the calls

| Step | Call | Least privileged permission and type | Entra role of the account running it | Limits |
| ---- | ---- | ------------------------------------ | ------------------------------------ | ------ |
| 1.1 | `GET https://login.microsoftonline.com/organizations/v2.0/adminconsent` with `scope=https://graph.microsoft.com/.default` (repo) | Delegated scopes registered on the app; `ChatMember.ReadWrite` needs admin consent in its delegated form, and `Chat.Read`, `ChatMessage.Send`, `Chat.Create`, `User.Read` and `offline_access` do not [S12] | Cloud Application Administrator, AI Administrator or Application Administrator for delegated permissions; Privileged Role Administrator for any permission [S10] | "Granting tenant-wide admin consent may revoke permissions that have already been granted tenant-wide for that application." [S10]. Users cannot consent to most multi-tenant apps of an unverified publisher when risk-based step-up consent is on [S40] |
| 1.2 | `PATCH /servicePrincipals/{id}` with `appRoleAssignmentRequired: true`; `POST /servicePrincipals` with `appId` when the service principal is absent [S32, S31] | Delegated `Application.ReadWrite.All`; application `Application.ReadWrite.OwnedBy` [S31, S32] | Application Administrator or Cloud Application Administrator, for multi-tenant apps [S31, S32] | The default is false [S41]. "Users with a Global Administrator role can sign in to applications, regardless of the assignment required settings." [S42] |
| 1.3, 1.6 | `POST /servicePrincipals/{id}/appRoleAssignedTo` with `principalId`, `resourceId`, `appRoleId` [S34] | `AppRoleAssignment.ReadWrite.All` and `Application.Read.All`, delegated and application [S34] | Application Administrator, Cloud Application Administrator, User Administrator, Directory Writer, Hybrid Identity Administrator or Identity Governance Administrator; the page names Privileged Role Administrator as the least privileged role for Microsoft Graph app roles [S34]. INFERENCE: the app role here is the bridge's, so the first six suffice | A group needs Entra ID P1 or P2; "Nested group memberships aren't currently supported" [S36]. The bridge's app declares no app role, so the default access `00000000-0000-0000-0000-000000000000` is named (repo) |
| 1.4 | `POST /invitations` with `invitedUserEmailAddress`, `inviteRedirectUrl`, `sendInvitationMessage` [S4] | `User.Invite.All`, delegated and application [S4] | Guest Inviter, Directory Writers or User Administrator [S4] | "An invitation of a user doesn't expire." [S43]. `inviteRedeemUrl` comes back in the response [S4] |
| 1.5 | `POST /teams/{id}/members` with an `aadUserConversationMember` by the user's id [S5] | `TeamMember.ReadWriteNonOwnerRole.All`, delegated and application [S5] | The page names no Entra role (Not found) | "You can't use the user principal name (UPN) to add a guest user to a team." [S5]. The addition is not at once [S5] |
| 1.5, by the group | `POST /groups/{id}/members/$ref` [S37] | `GroupMember.ReadWrite.All`, delegated and application [S37] | Group owners, Directory Writers, Groups Administrator, User Administrator, Teams Administrator for a Microsoft 365 group, among others [S37] | INFERENCE: this is the application route for a guest, because "If you add a guest directly to the Microsoft 365 group associated with a team, the guest gets access to the team." [S17]. The page does not name guests |
| 1.7 | `POST /oauth2PermissionGrants` with `consentType` `AllPrincipals`, or `PATCH` to add scopes [S35, S38] | `DelegatedPermissionGrant.ReadWrite.All`, delegated and application [S35, S38] | Application Administrator, Application Developer, Cloud Application Administrator, Directory Writers, Privileged Role Administrator or User Administrator [S35] | "Be careful! Permissions granted programmatically aren't subject to review or confirmation." [S10] |
| 1.8 | The calls of 1.4 to 1.6 | As above | As above | The allowlist is the platform's own setting; no Microsoft call changes it |

### 1.4 Facts behind rows 1.2 and 1.3

What requiring assignment protects:

- With the property off, "This option also allows any external users that could be invited into your organization to sign in." With it on, "users and other applications or services must first be assigned this application before being able to access it." [S42].
- "When an application requires assignment, user consent for that application isn't allowed" and "Be sure to grant tenant-wide admin consent to apps that require assignment." [S39]. The consent settings page says the same: an application that requires assignment must have its permissions consented by an administrator [S44].
- "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted." [S10]. So without the assignment requirement, a tenant-wide consent lets every user of the tenant, guests included, sign in to the bridge's app.
- INFERENCE: the bridge itself links a person only through the allowlist and a link the person made, so the assignment requirement is the tenant's own protection against other people using the app, not a function of the bridge.
- Group-based assignment "requires Microsoft Entra ID P1 or P2 edition." [S36]. Assigning users one by one does not.
- A Global Administrator signs in whatever the property says [S42].

What a guest account needs before 1.6: the call refers to the guest's object id, and the script waits for Graph to find a guest it has just invited, a minute at most, because Graph answered `Request_BadRequest` ("Not a valid reference update.") during the run (repo). Microsoft's pages say nothing of this delay.

### 1.5 Case 2: who does each step today, and the routes

| Step | Who does it today | Route 1: admin's delegated token | Route 2: application permission | Route 3: script | Route 4: not at all |
| ---- | ----------------- | -------------------------------- | ------------------------------- | --------------- | ------------------- |
| 2.1 Create the single-tenant Entra app: Application ID URI, scope `access_as_user`, pre-authorized Teams clients, client secret, `requestedAccessTokenVersion` 2 | The organization admin or tenant admin, by hand in App registrations (repo) | Yes: `POST /applications`, `PATCH /applications/{id}`, `POST /applications/{id}/addPassword`, `POST /servicePrincipals` with `AppRegistration.Create` and `Application.ReadWrite.All` [S33, S45, S46, S31] | `AppRegistration.Create` for the creation, `Application.ReadWrite.OwnedBy` for the rest, which reach only what the app owns [S33, S45, S46] | None (repo) | The Application ID URI's domain is the tab's: "Multiple domains per app aren't supported." [S47] |
| 2.2 Build the Teams app package, with the app id and the tab's domain | LINAGORA's tooling, `teams-app-package-cli` (repo) | Not a Microsoft step | Not a Microsoft step | Not a Microsoft step | A custom app's `webApplicationInfo.id` must be registered in the tenant that installs it [S14], so the package is made per tenant |
| 2.3 Upload to the organization's catalog | A Teams Administrator, in the Teams admin center (repo) | Yes: `POST /appCatalogs/teamsApps` with `AppCatalog.ReadWrite.All`, delegated [S6] | "Not supported." [S6, S7] | None | A new version: "Only Teams Service admins or a higher privileged role can call this API." [S7] |
| 2.4 Read the catalog id, for the setting | The Teams admin center, copied by hand (repo) | Yes: the response of 2.3 holds `id` and `externalId` [S6]; or `GET /appCatalogs/teamsApps?$filter=externalId eq '{manifest id}'` [S48, S16] | Yes: `AppCatalog.Read.All` [S48] | None | No |
| 2.5 Install for each Teams colleague | App-centric management or an app setup policy in the Teams admin center, "a few hours" (repo) | Only for the admin's own account: the delegated permissions of the call are described "for the signed-in user" [S12, S49] | `TeamsAppInstallation.ReadWriteForUser.All`, or `ReadWriteSelfForUser.All` for the app itself [S49, S16] | None | A setup policy: no Graph call found (section 3) |
| 2.6 Consent to the app's permissions | A Global Administrator, in the Teams admin center, if the page asks (repo) | Not found whether the page asks for an app with only RSC and SSO | An install with consent: `TeamsAppInstallation.ReadWriteAndConsentForUser.All` and a `consentedPermissionSet` [S16, S49] | None | "only Global Administrators can grant consent to apps permissions on behalf of all users in your organization." [S50] |
| 2.7 Tenant settings that can block 2.3 to 2.5 | The Teams administrator, in the Teams admin center (repo) | `teamsAppSettings` read and write, delegated [S8, S9] | "Not supported." [S8, S9] | None | Org-wide app settings "take effect after a few hours." [S19] |

### 1.6 Case 2: the calls

| Step | Call | Least privileged permission and type | Entra role of the account running it | Limits |
| ---- | ---- | ------------------------------------ | ------------------------------------ | ------ |
| 2.1 | `POST /applications`, `PATCH /applications/{id}`, `POST /applications/{id}/addPassword`, `POST /servicePrincipals` [S33, S45, S46, S31] | Create: delegated `AppRegistration.Create`, application `AppRegistration.Create`; update and `addPassword`: delegated `Application.ReadWrite.All`, application `Application.ReadWrite.OwnedBy` [S33, S45, S46] | Application Developer, Cloud Application Administrator, Application Administrator, and a member with default permissions "unless the tenant admin restricted access" [S33] | `AppRegistration.Create` is named by the page; its row is Not found in the permissions reference read [S12]. Who owns an app that an app creates: Not found |
| 2.3 | `POST /appCatalogs/teamsApps`, Content-Type `application/zip` [S6] | Delegated `AppCatalog.Submit`, which submits "for review only, not to publish them to the catalog"; `AppCatalog.ReadWrite.All` publishes. Application: "Not supported." [S6, S12] | The page names none; the update page names Teams Service admins [S7] | Without `requiresReview`, an admin's upload "is approved and immediately published". "Each app in the app catalog must have a unique manifest ID." [S6]. An app awaiting review is approved by `PATCH` of its definition's `publishingState` [S6] |
| 2.3, a new version | `POST /appCatalogs/teamsApps/{id}/appDefinitions` [S7] | Delegated `AppCatalog.Submit`; `AppCatalog.ReadWrite.All` higher; application "Not supported." [S7] | "Teams Service admins or a higher privileged role" [S7] | |
| 2.4 | `GET /appCatalogs/teamsApps?$filter=externalId eq '{IdFromManifest}'` [S16] | Application `AppCatalog.Read.All`; delegated `AppCatalog.Submit` [S48] | The page names none | The catalog id "is not the same as the id specified in a Teams app manifest, unless its distributionMethod is store." [S48] |
| 2.5 | `POST /users/{id}/teamwork/installedApps` [S49] | Delegated `TeamsAppInstallation.ReadWriteSelfForUser`, which does not need admin consent; application `TeamsAppInstallation.ReadWriteSelfForUser.All` [S49, S12]. `TeamsAppInstallation.ReadWriteForUser` (delegated, "for the signed-in user") and `ReadWriteForUser.All` (application, "for any user") are the broader pair [S12] | The page names none | "Microsoft Graph can't install an app that isn't published to either store." [S16]. Self-install needs `webApplicationInfo.id` to be the app that got the token [S16]. "A user might need to restart Teams to see the app." [S16] |
| 2.6 | The same call with `consentedPermissionSet` holding `TeamsActivity.Send.User` of type `Application` [S49] | Application `TeamsAppInstallation.ReadWriteAndConsentForUser.All` [S16, S49] | The page names none | `TeamsActivity.Send.User` is "always consented to upon installation" [S51] |
| 2.7 | `GET` and `PATCH /teamwork/teamsAppSettings` [S8, S9] | Delegated `TeamworkAppSettings.Read.All`, `TeamworkAppSettings.ReadWrite.All`; application "Not supported." [S8, S9] | The pages name none | The permissions reference lists an application permission of the same name [S12]; the two calls' pages say "Not supported." for application [S8, S9] |

### 1.7 Facts behind the case 2 rows

- A custom app has to match its tenant: "Custom apps must come from the same organization where they are installed, and the app registration referenced by webApplicationInfo.id must belong to that organization." [S14]. The error id is `WebApplicationInfoIdOfSideloadedAppMustBeInTheSameTenantAsUser` [S14]. The Application ID URI is "api://fully-qualified-domain-name.com/{AppID}." [S52], and the domain "must be the same" as the tab's [S52].
- The upload by an admin is available to the organization's users "after a few hours" [S21]. In the prototype run, the app showed after 18 minutes (repo).
- `TeamsActivity.Send.User` is among the low-risk permissions "always consented to upon installation", and "App users don't need administrator consent to use it." [S51]. A single-tenant tab asks its user for no consent: "An app user needs to consent only in a multitenant environment." [S47].
- `isUserPersonalScopeResourceSpecificConsentEnabled` is a property of `teamsAppSettings`: "False blocks the installation of any Teams app that requires resource-specific permissions in the personal scope." [S53]. Its default is Not found in the pages read ([S8, S9, S53]); the example response of the read call shows `true` [S8]. The Teams RSC page says the application permission `TeamsActivity.Send` "is always enabled at the tenant level." [S51].
- Pre-approval of RSC permissions, a tenant policy that an admin can set, is in "public developer preview" and is set with Microsoft Graph PowerShell beta cmdlets [S54].

## 2. Guest accounts and Teams guest access

### 2.1 Redemption

- A guest account exists from the invitation, with its status `PendingAcceptance` [S2]. "Currently, no API is available to perform the redemption process. The invited user has to select the inviteRedeemUrl link" in a browser [S1].
- Address of no Entra tenant: Microsoft looks for an Entra account, then a configured federation, then the federation of one social provider for its own addresses, then a Microsoft account, and last, "If no home directory is found and the email one-time passcode feature is enabled for guests, a passcode is sent to the user through the invited email" [S2]. The passcode feature is "turned on by default for all new tenants and for any existing tenants where you haven't explicitly turned it off" [S3]. "One-time passcodes are valid for 30 minutes." and "User sessions expire after 24 hours." [S3]. A guest that accepts by one-time passcode and joins the team is recorded as done on 2026-11-15 (repo: `docs/feasibility.md`, §8.5, row I1). Microsoft says that a person with a business or consumer email account can be a guest in Teams [S17]. What the acceptance does when the address belongs to a managed tenant where the person has no account: Not found, and the repo records the same gap (`docs/feasibility.md`, §8.5, prerequisite 1).
- `sendInvitationMessage` false: the response holds `inviteRedeemUrl`, "or your app can use the inviteRedeemUrl returned in the response to craft your own invitation (through your communication mechanism of choice)" [S4]. INFERENCE: the bridge can hand that link to the person in Twake Chat. The person still goes through the browser steps: "the link still guides them through the first-time consent experience." [S2].
- Just-in-time redemption by the bridge's own sign-in: Not found (pages read: S4, S1, S2, S3, S55). Microsoft documents a direct link as a way in: "A direct link is tenant-specific." [S2], and for passcode guests a link such as `https://myapps.microsoft.com/signin/X/<application ID>?tenantId=<your tenant ID>` [S3]. INFERENCE: an authorization request of the bridge's app to the tenant's own endpoint is a link of the same kind, but no page says it redeems an invitation. A run settles it.
- Automatic redemption is a cross-tenant access setting, "an inbound and outbound organizational trust setting" [S56], and it "suppresses the consent prompt and invitation email only if you select this setting for both the home/source tenant (outbound) and resource/target tenant (inbound)" [S56]. Its Graph resource is keyed by the partner's tenant id [S24]. INFERENCE: it does not apply to an address that belongs to no Entra tenant. Trust settings need an Entra ID P1 licence in the tenant that configures them [S56].
- "By default, all users and admins can invite guests." [S43]. Graph's `authorizationPolicy` has `allowInvitesFrom`, default `everyone` outside the US Government cloud [S57].
- Billing: the monthly active user model applies to all guests, and "External ID requires an Azure subscription for billing." [S58]. The pages say a tenant must link a subscription; whether an unlinked tenant can invite: Not found.

### 2.2 Teams guest access

- "All Guests must be added to at least one Team before guest access features and functionality will be available to the guest account." [S17]. The capability table of the guest experience lists "Participate in a private chat" for a guest [S59]. Whether a 1:1 chat fails before the first team: Not found beyond the first sentence; the repo's runs put the guest in a team first.
- Delay: "After a guest is added to a team, it can take up to 12 hours for them to have access." [S17]. The guest experience page says "it may take a few hours" [S59]. The two pages differ.
- "Teams Administrators can also add guests to a team in the Teams admin center." [S17]. Adding a guest to the team's Microsoft 365 group gives access with no invitation email [S17].
- Teams guest access is On by default, with guest chat On [S22]. "The Allow guest access in Teams setting must be On for guest access to work in Teams." and "It might take up to twenty-four hours for the Teams guest settings to become active after you turn it on." [S18]. Turning guest access off removes access without removing the guests from their teams [S60]. Admin role: Teams service administrator [S22].
- Microsoft 365 Groups settings that matter: "Let group owners add people outside your organization to groups" and "Let group members outside your organization access group content", both On by default [S22].

### 2.3 Which tenant setting an admin may need to change, and whether Graph can

| Setting | Default | Graph, read and change |
| ------- | ------- | ---------------------- |
| Who can invite guests, and what guests can see | Anyone in the organization can invite guest users, including guests and non-admins [S22] | Yes: `authorizationPolicy`, `Policy.ReadWrite.Authorization`, Privileged Role Administrator [S57, S23] |
| Collaboration restrictions: the allow list or the block list of domains | Invitations to any domain [S61] | Not found on the Graph reference pages read [S61, S57]. "You can create only one policy per organization." [S61]. The list is checked at invitation time [S61] |
| Cross-tenant access, including automatic redemption | All Entra tenants enabled for B2B collaboration [S56] | Yes: the partner's configuration resource, `Policy.ReadWrite.CrossTenantAccess` [S24, S12]; trust settings need Entra ID P1 [S56] |
| Email one-time passcode | On [S3] | Yes: `emailAuthenticationMethodConfiguration` [S3]; role Authentication Policy Administrator [S3] |
| Teams guest access, guest chat | On [S22] | Not found in the Graph reference pages read. The preview Tenant Configuration Management documents a Teams `clientConfiguration` resource with `AllowGuestUser`, and its Teams page says "Delegated scenarios aren't supported." [S62, S63]; its list of resources for remediation and applyOnce names no Teams resource [S64] |
| Microsoft 365 Groups: owners may add outside people | On [S22] | Not found. The page on groups' guest access says "To enable or disable guest access in groups, use the Groups settings." and names no Graph call [S65] |

### 2.4 Requiring assignment

What the property protects, what happens without it when the consent is tenant-wide, and the licence that group assignment needs are in section 1.4. In short: with the property off, every user of the tenant and every guest can sign in to the app [S42, S10]; with it on, user consent is not allowed and an admin consents [S39]; assigning a group needs Entra ID P1 or P2 [S36].

## 3. Case 2 at scale

- One LINAGORA multi-tenant app for the tab's sign-in. The Application ID URI "must be globally unique" for a multi-tenant app [S66]. It follows `api://<domain>/<client id>`, and the domain is the one the tab is served from [S52]. A string URI must use a verified custom domain or the initial domain of the app's own tenant, except for apps whose `requestedAccessTokenVersion` is 2, which are exempt by default [S67]. A known limitation of tab sign-in: "Multiple domains per app aren't supported." [S47]. INFERENCE: one app for every customer means one domain for every customer's Twake Chat tab, a LINAGORA domain, where the case 2 of today serves each tab from its customer's Twake Chat domain.
- A custom app cannot use that one app: its `webApplicationInfo.id` "must belong to that organization" [S14]. The multi-tenant path is the Teams Store. The Store route asks for a Partner Center developer account ("Create a Partner Center developer account."), a validated app and publisher verification ("Complete publisher verification before you submit your app") [S15]. The validation report comes "in 24 working hours post submission", and "Allow at least one business day for the app to be available in the Teams Store." [S15]. "Apps published to the Teams Store are automatically listed on the Microsoft commercial marketplace." [S15].
- The Store's rules that touch this app: "Tabs must provide value beyond hosting an existing website." [S68]. An app with an external account needs a sign-in way and must call out the admin's one-time setup [S68]. Publisher verification needs a verified Microsoft AI Cloud Partner Program account, the partner global account, whose verification email's domain matches the app's publisher domain or a DNS-verified custom domain of the tenant [S40]. The person who verifies needs the Application Administrator or Cloud Application Administrator role in Entra [S69], and a Partner Center role that the marking page names Microsoft AI Cloud Partner Program Admin or Accounts Admin [S69] and the overview names CPP Partner Admin or Account Admin [S40]. The repo's script comment says the publisher domain cannot be set by REST API or PowerShell (repo: `scripts/setup-linagora-app.ps1`).
- What a tenant admin still does for a Store app: allow it, because "Before an admin allows an agent or app, it shows as Blocked by publisher in the admin center." [S19]; install it for the users, by a policy or by Graph [S16]; and give the consents the app asks for, which for `TeamsActivity.Send.User` need no administrator [S51]. The Store changes the catalog id: "For an app published to the Teams Store, the catalog ID is the same as the app manifest ID" [S16], so nothing is copied.
- Graph to upload to the organization's catalog and to install for a user: section 1.6. With application permissions the install works (`TeamsAppInstallation.ReadWriteForUser.All`, `AppCatalog.Read.All`) [S16, S49, S12], and the upload does not [S6, S7].
- Setting an app setup policy through Graph: Not found. The Graph call that assigns a Teams policy to a user, `POST /admin/teams/policy/userAssignments/assign` with `TeamsPolicyUserAssign.ReadWrite.All` in both types, shows only `TeamsMeetingPolicy` as a `policyType` [S70]; whether `TeamsAppSetupPolicy` is accepted is not stated. The preview Tenant Configuration Management documents an `appSetupPolicy` resource [S62]. The Teams page for setup policies points to the admin center and, once app-centric management is on, to its Manage apps page [S20, S16].
- Reading the catalog id by Graph: `externalId` filter, section 1.6 [S48, S16].
- RSC settings an admin may have to change for `TeamsActivity.Send.User`: none documented for the permission itself [S51]; `isUserPersonalScopeResourceSpecificConsentEnabled` can block an install that needs RSC in the personal scope [S9], and its default is Not found.

## 4. What no API can do, and every delay Microsoft documents

What no documented API does:

- The redemption of a guest's invitation: "no API is available" [S1].
- The tenant admin's consent: the admin or a role holder gives it, whether by the consent page or by a call [S10].
- Adding a guest to a team with application permissions, on `/teams/{id}/members` [S5].
- Publishing an app to the organization's catalog or updating it with application permissions [S6, S7].
- Reading or changing `teamsAppSettings` with application permissions [S8, S9].
- Publisher verification and the publisher domain of the LINAGORA app, which are done once for the app and not per tenant (repo; [S69] says Microsoft Graph can mark apps verified in bulk).
- Teams guest access and guest chat settings through a generally available Graph call: Not found (preview only, section 2.3).
- App setup policy assignment through Graph: Not found.
- Anything a delegated call asks beyond the signed-in admin's own roles: it is limited to them [S25].

Delays Microsoft documents:

- Guest added to a team: up to 12 hours [S17], "a few hours" [S59], "it might take some time" [S5].
- Teams guest settings: up to 24 hours [S18, S22].
- Organization-wide app settings: "a few hours" [S19]. An app setup policy, "a few hours" [S20]. An uploaded custom app, "a few hours" [S21].
- Email one-time passcode: 30 minutes; session 24 hours [S3].
- Teams Store validation report: 24 working hours; at least one business day before the app shows [S15].
- Not on a page, but in the repo's run: Graph refused an assignment to a guest account invited 2 seconds before and accepted it 22 seconds later, and the team's member list did not show a guest 24 seconds after Graph accepted the addition (repo: `docs/setup-m365.md`).

## 5. Open questions only a run can settle

1. Does an authorization request of the bridge's app to a partner tenant's endpoint redeem a pending guest invitation, with no email and no myapps link?
2. For a guest with an address that belongs to a managed Entra tenant where the person has no account, what does the redemption do, and does the invitation need another address?
3. Can a Cloud Application Administrator or an Application Administrator give a tenant-wide consent, through the admin consent endpoint and `/.default`, to an onboarding app whose delegated permissions all need an admin (the five write scopes of the script)? Does an interactive prompt differ?
4. When an admin consents for themselves alone, not for the tenant, to scopes that need an admin, does Entra accept it, and is the delegated token that results enough for steps 1.2 to 1.6?
5. Who owns a service principal that a consent creates, and who owns an app or a service principal that an app creates: can `Application.ReadWrite.OwnedBy` do anything in a tenant that no person has first made it owner of?
6. Does `POST /groups/{id}/members/$ref` with `GroupMember.ReadWrite.All` and application permissions add a guest to the group of a team, and does the guest then chat as if added by `/teams/{id}/members`?
7. Does a 1:1 chat with a guest account that is not yet in a team fail, and with which error?
8. For a Teams app with only `TeamsActivity.Send.User` and SSO, does the Teams admin center ask a Global Administrator for consent at upload or at install?
9. Does `TeamsPolicyUserAssign.ReadWrite.All` assign an app setup policy, and can one be created through Graph?
10. What is the default of `isUserPersonalScopeResourceSpecificConsentEnabled` in a new tenant?
11. Does Entra ID P1 matter in a tenant the platform onboards: for group assignment, for trust settings and for a redemption order?
12. Does a tenant that has linked no Azure subscription invite guests at all?

## 6. Sources

Microsoft pages, each read on 2026-12-22, with the page's own date (`updated_at`). The repository files cited as `repo` are at `origin/main` 46f37ca.

| Id | Page | Link | Page date | Read |
| -- | ---- | ---- | --------- | ---- |
| S1 | invitation resource type - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/resources/invitation?view=graph-rest-1.0> | 2025-12-03 | 2026-12-22 |
| S2 | Microsoft Entra B2B collaboration invitation redemption - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/redemption-experience> | 2026-04-22 | 2026-12-22 |
| S3 | Email one-time passcode authentication - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode> | 2026-03-27 | 2026-12-22 |
| S4 | Create invitation - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/invitation-post?view=graph-rest-1.0> | 2025-07-30 | 2026-12-22 |
| S5 | Add member to team - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/team-post-members?view=graph-rest-1.0> | 2025-12-03 | 2026-12-22 |
| S6 | Publish teamsApp - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/teamsapp-publish?view=graph-rest-1.0> | 2026-06-19 | 2026-12-22 |
| S7 | Update teamsApp - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/teamsapp-update?view=graph-rest-1.0> | 2026-06-19 | 2026-12-22 |
| S8 | Get teamsAppSettings - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/teamsappsettings-get?view=graph-rest-1.0> | 2025-11-13 | 2026-12-22 |
| S9 | Update teamsAppSettings - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/teamsappsettings-update?view=graph-rest-1.0> | 2025-11-08 | 2026-12-22 |
| S10 | Grant tenant-wide admin consent to an application - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent> | 2026-12-07 | 2026-12-22 |
| S11 | Microsoft identity platform admin consent protocols - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent> | 2026-12-05 | 2026-12-22 |
| S12 | Microsoft Graph permissions reference - Microsoft Graph | <https://learn.microsoft.com/en-us/graph/permissions-reference> | 2026-12-03 | 2026-12-22 |
| S13 | servicePrincipal: Add owner - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-owners?view=graph-rest-1.0> | 2025-09-04 | 2026-12-22 |
| S14 | Declare RSC permission requirements for an agent or app - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/declare-resource-specific-consent-requirements> | 2026-11-02 | 2026-12-22 |
| S15 | Publish App on Teams Store - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/publish> | 2026-08-22 | 2026-12-22 |
| S16 | Preinstall Teams apps for your org users - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/install-teams-apps> | 2026-12-01 | 2026-12-22 |
| S17 | Guest access in Microsoft Teams - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/guest-access> | 2026-12-09 | 2026-12-22 |
| S18 | Collaborate with guests in a team (IT Admins) | <https://learn.microsoft.com/en-us/previous-versions/microsoft-365/solutions/collaborate-as-team> | 2026-03-13 | 2026-12-22 |
| S19 | Manage your apps in the Microsoft Teams admin center - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/manage-apps> | 2026-08-18 | 2026-12-22 |
| S20 | Manage agents and app setup policies in Microsoft Teams - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/teams-app-setup-policies> | 2026-08-18 | 2026-12-22 |
| S21 | Manage custom app policies and settings - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings> | 2026-10-15 | 2026-12-22 |
| S22 | Microsoft 365 guest sharing settings reference | <https://learn.microsoft.com/en-us/previous-versions/microsoft-365/solutions/microsoft-365-guest-settings> | 2026-03-13 | 2026-12-22 |
| S23 | Update authorizationPolicy - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/authorizationpolicy-update?view=graph-rest-1.0> | 2025-12-03 | 2026-12-22 |
| S24 | crossTenantAccessPolicyConfigurationPartner resource type - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/resources/crosstenantaccesspolicyconfigurationpartner?view=graph-rest-1.0> | 2026-08-21 | 2026-12-22 |
| S25 | Overview of Microsoft Graph permissions - Microsoft Graph | <https://learn.microsoft.com/en-us/graph/permissions-overview> | 2026-09-04 | 2026-12-22 |
| S26 | Overview of permissions and consent in the Microsoft identity platform - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/permissions-consent-overview> | 2026-12-05 | 2026-12-22 |
| S27 | Overview of user and admin consent - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/user-admin-consent-overview> | 2026-12-07 | 2026-12-22 |
| S28 | Consent experience for applications in Microsoft Entra ID - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/application-consent-experience> | 2026-12-05 | 2026-12-22 |
| S29 | Scopes and permissions in the Microsoft identity platform - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc> | 2026-12-05 | 2026-12-22 |
| S30 | Developer’s Guide to Requesting Permissions and Consent in Microsoft Identity Platform - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/consent-types-developer> | 2026-12-05 | 2026-12-22 |
| S31 | Create serviceprincipal - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-serviceprincipals?view=graph-rest-1.0> | 2026-03-14 | 2026-12-22 |
| S32 | Update serviceprincipal - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/serviceprincipal-update?view=graph-rest-1.0> | 2026-05-19 | 2026-12-22 |
| S33 | Create application - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/application-post-applications?view=graph-rest-1.0> | 2026-06-19 | 2026-12-22 |
| S34 | Grant an appRoleAssignment for a service principal - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-approleassignedto?view=graph-rest-1.0> | 2025-07-23 | 2026-12-22 |
| S35 | Create oAuth2PermissionGrant (a delegated permission grant) - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-post?view=graph-rest-1.0> | 2025-07-23 | 2026-12-22 |
| S36 | Manage users and groups assignment to an application - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal> | 2026-12-07 | 2026-12-22 |
| S37 | Add members - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/group-post-members?view=graph-rest-1.0> | 2026-06-19 | 2026-12-22 |
| S38 | Update an oAuth2PermissionGrant - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-update?view=graph-rest-1.0> | 2025-07-23 | 2026-12-22 |
| S39 | Manage access to apps - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/what-is-access-management> | 2026-12-07 | 2026-12-22 |
| S40 | Publisher verification overview - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview> | 2026-12-05 | 2026-12-22 |
| S41 | servicePrincipal resource type - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/resources/serviceprincipal?view=graph-rest-1.0> | 2026-11-17 | 2026-12-22 |
| S42 | Properties of an enterprise application - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties> | 2026-12-07 | 2026-12-22 |
| S43 | Add B2B collaboration users - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator> | 2026-12-08 | 2026-12-22 |
| S44 | Configure How Users Consent to Applications - Microsoft Entra ID | <https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent> | 2026-12-07 | 2026-12-22 |
| S45 | Update application - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/application-update?view=graph-rest-1.0> | 2026-06-19 | 2026-12-22 |
| S46 | application: addPassword - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/application-addpassword?view=graph-rest-1.0> | 2025-09-04 | 2026-12-22 |
| S47 | SSO in Tab with Microsoft Entra ID - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview> | 2026-07-22 | 2026-12-22 |
| S48 | List teamsApp - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/appcatalogs-list-teamsapps?view=graph-rest-1.0> | 2026-10-28 | 2026-12-22 |
| S49 | Install app for user - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/userteamwork-post-installedapps?view=graph-rest-1.0> | 2025-07-23 | 2026-12-22 |
| S50 | Grant and manage consent to Teams app permissions - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/manage-consent-app-permissions> | 2026-11-30 | 2026-12-22 |
| S51 | Resource-Specific Consent for Teams Agents and Apps - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent> | 2026-12-08 | 2026-12-22 |
| S52 | Register Tab with Microsoft Entra ID - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad> | 2026-11-03 | 2026-12-22 |
| S53 | teamsAppSettings resource type - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/resources/teamsappsettings?view=graph-rest-1.0> | 2024-11-27 | 2026-12-22 |
| S54 | Preapproval of RSC permissions - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/preapproval-rsc-permissions> | 2026-11-30 | 2026-12-22 |
| S55 | B2B collaboration API and customization - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/customize-invitation-api> | 2026-06-15 | 2026-12-22 |
| S56 | Cross-tenant access overview - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/cross-tenant-access-overview> | 2026-10-13 | 2026-12-22 |
| S57 | Configure external collaboration - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure> | 2026-04-25 | 2026-12-22 |
| S58 | External ID Pricing - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing> | 2026-06-19 | 2026-12-22 |
| S59 | Guest experience in Microsoft Teams - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/guest-experience> | 2026-12-09 | 2026-12-22 |
| S60 | Turn guest access in Microsoft Teams on or off - Microsoft Teams | <https://learn.microsoft.com/en-us/microsoftteams/set-up-guests> | 2026-12-09 | 2026-12-22 |
| S61 | Allow or block invitations - Microsoft Entra External ID | <https://learn.microsoft.com/en-us/entra/external-id/allow-deny-list> | 2026-08-14 | 2026-12-22 |
| S62 | Supported Microsoft Teams resources for Tenant Configuration Management - Microsoft Graph | <https://learn.microsoft.com/en-us/graph/utcm-teams-resources> | 2026-03-25 | 2026-12-22 |
| S63 | Overview of the Tenant Configuration Management APIs in Microsoft Graph - Microsoft Graph | <https://learn.microsoft.com/en-us/graph/unified-tenant-configuration-management-concept-overview> | 2026-11-17 | 2026-12-22 |
| S64 | Supported resources for remediation and applyOnce (preview) - Microsoft Graph | <https://learn.microsoft.com/en-us/graph/utcm-remediation-applyonce-resources> | 2026-11-17 | 2026-12-22 |
| S65 | Manage guest access in Microsoft 365 groups | <https://learn.microsoft.com/en-us/microsoft-365/identity/manage-guest-access-in-groups?view=o365-worldwide> | 2026-12-15 | 2026-12-22 |
| S66 | Convert single-tenant app to multitenant on Microsoft Entra ID - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant> | 2026-12-05 | 2026-12-22 |
| S67 | Restrictions on identifier URIs of Microsoft Entra applications - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/identifier-uri-restrictions> | 2026-12-05 | 2026-12-22 |
| S68 | Teams Store Validation Guidelines - Teams | <https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/appsource/prepare/teams-store-validation-guidelines> | 2026-10-23 | 2026-12-22 |
| S69 | Mark an app as publisher verified - Microsoft identity platform | <https://learn.microsoft.com/en-us/entra/identity-platform/mark-app-as-publisher-verified> | 2026-12-05 | 2026-12-22 |
| S70 | teamsPolicyUserAssignment: assign - Microsoft Graph v1.0 | <https://learn.microsoft.com/en-us/graph/api/teamsadministration-teamspolicyuserassignment-assign?view=graph-rest-1.0> | 2026-03-21 | 2026-12-22 |
