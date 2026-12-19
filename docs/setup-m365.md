# Microsoft 365 setup

What the sponsor and each tenant admin set up so that internal users can link their Teams accounts (T09), what LINAGORA sets up for the platform's bridges, what the home tenant's tenant admin sets up for the Twake Chat tab, and how to run the TeamsAdapter's contract suite against Graph. Microsoft's pages below were read on 2026-12-05; a date in brackets is the page's own.

## The bridge's app registration

The sponsor registers one app, which every tenant consents to (spec [#1](https://github.com/linagora/twake-teams-connect/issues/1)). In the proof of concept, the test tenant hosts it. In the Microsoft Entra admin center, under App registrations:

1. **New registration**, with "Accounts in any organizational directory" as its supported account types: the app is multi-tenant ([Convert single-tenant app to multitenant](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant) [2026-12-05]).
2. **Redirect URI**, platform Web: `${PUBLIC_URL}/signin/callback`, the bridge's sign-in callback, in HTTPS, or `SIGN_IN_REDIRECT_URI` when it is set; the platform's app registration lists `${PLATFORM_PUBLIC_URL}/signin/callback` alone, for every bridge. A contract run against Graph adds `http://localhost/signin/callback`: "The HTTP scheme (http://) is supported only for localhost URIs", and the port of a localhost redirect URI is ignored when Entra matches it ([Redirect URI best practices](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) [2026-12-05]).
3. **Client secret**, under Certificates & secrets: it goes to `MICROSOFT_CLIENT_SECRET`, in the secret manager, and the application (client) ID to `MICROSOFT_CLIENT_ID`. Or a certificate, uploaded there instead, whose PEM goes to `MICROSOFT_CLIENT_CERTIFICATE` and whose private key, kept in the secret manager alone, to `MICROSOFT_CLIENT_PRIVATE_KEY`: Microsoft recommends a certificate over a client secret, which lasts 24 months at most ([Add credentials](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials), updated 2026-11-17, read 2026-12-17).
4. **API permissions**: Microsoft Graph, delegated, these six and no other, which the sign-in asks for (`SIGN_IN_SCOPES` in `src/product/port.ts`).

| Permission | Why the bridge needs it |
| --- | --- |
| `User.Read` | Read, at sign-in, the account's id, type and email address, and its organization's id |
| `offline_access` | Receive a refresh token, so that the link outlives its first access token |
| `Chat.Read` | Read the messages and members of the account's chats, and subscribe to their change notifications |
| `ChatMessage.Send` | Send in Teams what the internal user writes in a portal room (#6) |
| `Chat.Create` | Open a Teams chat from Twake Chat, by email (#13, #18) |
| `ChatMember.ReadWrite` | Add and remove the members of a group chat from Twake Chat (#15) |

[microsoft-events.md](microsoft-events.md) lists the calls they allow, so far those of linking, receiving and sending.

A seventh delegated permission is optional: `Files.Read.All`, to show in the portal room the files a Teams user attaches to a message (#81). The sign-in never asks for it: the bridge asks for it apart, with `offline_access`, when a message attaches a file (`FILE_SCOPES` in `src/product/port.ts`). In a tenant whose tenant admin consented to it, the files of its chats cross, each up to the homeserver's upload limit and 100 MiB. In any other, the refresh that asks for it is expected to fail alone, as a refresh for a scope the tenant never consented to did in run R11, which no run has checked with `Files.Read.All` yet: the internal user then sees each file's name and that it did not cross, and the link keeps working (decisions, 2026-12-12). It is broader than the chats' files: "Allows the app to read all files the signed-in user can access." ([Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) [2026-12-03], read 2026-12-06: `docs/research/2026-12-06-media-both-ways.md`, A.3).

An eighth delegated permission is optional too: `User.ReadBasic.All`, for each ghost to show its Teams user's profile photo (#168). The sign-in never asks for it either: the bridge asks for it apart, with `offline_access`, when a ghost's photo is to read (`PHOTO_SCOPES` in `src/product/port.ts`). In a tenant whose tenant admin consented to it, the ghosts of the Teams users of the link's tenant show their photos; in any other, they keep the letter placeholder, and the link keeps working (decisions, 2026-12-14). The guest account read a member's photo with it, and not with the six (run R12, 2026-12-13 and 2026-12-14, `docs/research/2026-12-07-beyond-plain-text.md`, section 10); the permissions reference describes it as "This includes display name, first and last name, email address and photo." (same reference, read 2026-12-07: A.1 of that note).

The bridge asks for no application permission, such as `Chat.Read.All`: it acts only in the name of an internal user who linked. It asks neither for `CrossTenantInformation.ReadBasic.All`, since it looks up no other tenant, nor for `openid`: it reads the account through Graph. Its sign-in never uses the device code flow.

## The platform's app registration

On the platform, every bridge acts through one app that LINAGORA registers in its tenant, with a verified publisher ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)). `scripts/setup-linagora-app.ps1` creates it, or finds it, then gives an environment its redirect URI and a certificate of its own, whose private key goes to that environment's OpenBao alone. A second run changes nothing that is already done. No run against Entra and OpenBao has checked it yet: CI runs it against a tenant and an OpenBao in memory.

1. **Sign in**, in a terminal of your own, to Azure's command line with an account that is an Application Administrator or a Cloud Application Administrator in LINAGORA's tenant, `az login --tenant <tenant id> --allow-no-subscriptions`, since the account needs no Azure subscription, and to OpenBao's, `bao login -method=oidc`, in the environment's namespace, with a token that may read and patch the environment's secret.
2. **Run the script with `-WhatIf`**, which reads only and lists every change, then without it, from the repository's root, with PowerShell 7.4 or later:

   ```powershell
   ./scripts/setup-linagora-app.ps1 -TenantId <LINAGORA's tenant id> -Environment dev `
     -PublicUrl https://<the platform's public name> -OpenBaoAddress <OpenBao's address> `
     -OpenBaoNamespace <the environment's namespace> -OpenBaoPath <its secret> -OpenBaoKeyPrefix <the release's prefix>
   ```

   It prints the app's client id, for `bridgeMicrosoftClientId` in the platform's values ([deploy.md](deploy.md#the-platform)), and writes `<prefix>BRIDGE_MICROSOFT_CLIENT_CERTIFICATE` and `<prefix>BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY` to the environment's secret in OpenBao, the private key through the standard input of OpenBao's command line, never in a file, an argument or the script's output, and before Entra receives the certificate. The app declares the six permissions of the sign-in and no other, so that a consent to the app grants no more: a tenant admin consents to `Files.Read.All` and `User.ReadBasic.All` apart. The certificate is valid one year. A run within thirty days of its end, or once OpenBao no longer holds the certificate Entra lists with its private key, makes another, which the environment takes at its next deployment, and leaves the old one in Entra until you remove it there. The environment `contract`, with `-PublicUrl http://localhost`, gives the contract suite's runs their redirect URI, `http://localhost/signin/callback`, and a certificate of their own.
3. **Its publisher**, by hand, by the LINAGORA person who is both an Application Administrator or a Cloud Application Administrator in Entra and a Microsoft AI Cloud Partner Program Admin or Accounts Admin in Partner Center, signed in with multifactor authentication ([Mark an app as publisher verified](https://learn.microsoft.com/en-us/entra/identity-platform/mark-app-as-publisher-verified), updated 2026-12-05, read 2026-12-19). No script can do it: "you can't use REST API or PowerShell to programmatically set a publisher domain" ([Configure an app's publisher domain](https://learn.microsoft.com/en-us/entra/identity-platform/howto-configure-publisher-domain), updated 2026-12-05, read 2026-12-19).
   1. In the Microsoft Entra admin center, under App registrations, the app, then Branding & properties: set its publisher domain, a domain verified in LINAGORA's tenant, or a new one, which a file at `https://<domain>/.well-known/microsoft-identity-association.json` verifies, holding the app's client id under `associatedApplications`, as `{"associatedApplications": [{"applicationId": "<client id>"}]}`. That domain, or a custom domain verified by DNS in the tenant, matches the domain of the email address of LINAGORA's Cloud Partner Program account.
   2. Select "Add Partner ID to verify publisher", enter LINAGORA's Partner One ID, that of a Cloud Partner Program account whose verification is complete, or of its partner global account, then select "Verify and save". The request may take a few minutes; once verified, the app shows a blue verified badge next to its publisher's name, and so do the consent prompts, once the change has spread.

   A partner account not yet vetted takes three to five business days ([Verification responses](https://learn.microsoft.com/en-us/partner-center/verification-responses), updated 2026-07-27, read 2026-12-17). If the publisher is not verified when the pilot starts, the pilot starts with the app unverified: a tenant admin can still consent to it, past a warning that the app may be risky ([Unexpected consent prompt](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-sign-in-unexpected-user-consent-error), updated 2026-04-06, read 2026-12-17).

## In each tenant

The tenant admin of the home tenant and of each partner tenant where internal users have a guest account does the same three things. In a partner tenant, one script does them all, the guest accounts included: see [The partner tenant's script](#the-partner-tenants-script); the steps below are what it does, by hand.

1. **Consent for the whole tenant**, at `https://login.microsoftonline.com/{tenant-id}/adminconsent?client_id={client-id}`, as a Privileged Role Administrator, a Cloud Application Administrator, an AI Administrator or an Application Administrator, since the six permissions are delegated ones ([Grant tenant-wide admin consent](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent) [2026-08-27]). Consenting creates the app's enterprise application, its service principal, in the tenant (Convert single-tenant app to multitenant). "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted" (Grant tenant-wide admin consent), hence the next step.
2. **Require assignment**: in the enterprise application's properties, Assignment required set to Yes, so that "users and other applications or services must first be assigned this application before being able to access it" ([Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties) [2026-10-21]), an OAuth 2.0 app such as the bridge's included. "Users with a Global Administrator role can sign in to applications, regardless of the assignment required settings" (same page). Such an app admits no user consent: "Applications that require users to be assigned to the application must have their permissions consented by an administrator" ([Assign users and groups to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal) [2026-10-06]).
3. **Assign the accounts concerned**, and them only: under Users and groups, Add user/group, each account of an internal user on the allowlist for this tenant, then Assign (same page). Assigning a group needs Microsoft Entra ID P1 or P2.

For the files of its chats to cross, the tenant admin consents to `Files.Read.All` for the tenant too, once the app registration lists it. The test tenant's consent, in place on 2026-12-07, is the only one run so far: how a tenant that consented to the six alone takes the seventh, through the admin consent URL or the enterprise application's permissions, was not run (run R11, `docs/research/2026-12-06-media-both-ways.md`, section 10).

For the ghosts to show photos, the tenant admin consents to `User.ReadBasic.All` the same way. In the test tenant on 2026-12-14, the admin consent URL of the v2.0 endpoint, with that scope alone, ended on an error page, its redirect never reaching the bridge, and the run does not tell what it granted; adding the permission to the app registration's API permissions, then granting admin consent for the tenant in the Microsoft Entra admin center, let a refresh that asked for the scope get it (run R12, `docs/research/2026-12-07-beyond-plain-text.md`, section 10).

In a partner tenant, the internal user's account is a guest account, which its tenant admin makes first.

1. **Invite it**: Users, New user, Invite external user, with the email address the allowlist names for the internal user ([Add B2B collaboration users](https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator) [2026-05-08]). "An email invitation is automatically sent to the user", who redeems it (same page).
2. **Add it to a team**: a guest "must be added to at least one Team before guest access features and functionality will be available", and "it can take up to 12 hours for them to have access" ([Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access) [2026-08-07]). A team owner adds it with More team options, Add member, its address, then Add as a guest ([Add guests to a team in Microsoft Teams](https://support.microsoft.com/en-us/office/add-guests-to-a-team-in-microsoft-teams-fccb4fa6-f864-4508-bdde-256e7384a14f) [undated]).
3. **Assign it** to the app, as above.

To cut an internal user's link, the tenant admin disables their account in Microsoft Entra: in the run of T05, on 2026-12-13, the bridge's next refresh of the guest account's link was refused (`invalid_grant`), and the link broke; enabling the account again let its user relink (`docs/test-report.md`). The bridge refreshes a link at the latest when it renews the link's subscription, every 45 minutes. Revoking the account's sessions did not cut a guest account's link: Microsoft documents that "Refresh tokens are not revoked for B2B users in their resource tenant" ([Refresh tokens in the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) [2026-12-10], read 2026-12-13), and calls the one-time passcode "a way to authenticate B2B collaboration users" ([Email one-time passcode authentication](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode) [2026-03-27], read 2026-12-13); in two runs of 2026-12-13 the link's refreshes went on after a revocation, for 115 minutes in the second (#148: `docs/test-report.md`, and Microsoft's documentation in `docs/research/2026-12-13-session-revocation.md`). No run deleted a guest account.

## The partner tenant's script

[`scripts/setup-partner-tenant.ps1`](../scripts/setup-partner-tenant.ps1) does in one command what the tenant admin of a partner tenant does above, in this order (#41):

1. It requires assignment on the bridge's enterprise application, which it creates when the tenant never consented to the bridge, before it consents: consent alone lets every account of the tenant use the bridge (step 1 above).
2. It consents for the whole tenant to the bridge's six permissions, those the consent lacks only, and keeps those it has, naming those beyond the six; `-Files` and `-Photos` add `Files.Read.All` and `User.ReadBasic.All`.
3. For each internal user on its list, it invites them as a guest account under their name, unless an account carries their address already, adds the guest account to the team, and assigns it to the bridge's enterprise application.

It reads the tenant first, and makes only the changes still to make: a second run changes nothing already done, and none removes a permission, a member or an assignment. While Graph does not find an account the script has just invited, it waits, a minute at most: in the test tenant, Graph refused the assignment of a guest account invited 2 s before (`400 Request_BadRequest`, "Not a valid reference update."), and accepted it 22 s later. The team's member list can lag too: it did not show a guest account 24 s after Graph accepted its addition, and the next run added it again, which Graph accepted. If a change fails, the script stops there and prints Microsoft Graph's answer, with the request's id: run it again. It prints, last, what the bridge admin declares for the tenant, and no secret: the tenant's entry in `TENANTS`, its id, its name and its verified domains as `emailDomains`, and the internal users whose entries in `ALLOWLIST` take the tenant's name. A guest account can take up to 12 hours to reach Teams (step 2 above).

### What it runs on

One file, which needs none of the bridge's code: PowerShell 7 and one module of the Microsoft Graph PowerShell SDK, `Microsoft.Graph.Authentication`. The bridge admin sends the file to the tenant admin, or the tenant admin downloads it from this repository. Microsoft recommends PowerShell 7 for the SDK on every platform ([Install the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/installation) [2025-07-23]), and the module installs for the tenant admin alone:

```powershell
Install-Module Microsoft.Graph.Authentication -Scope CurrentUser
```

On Windows, "PowerShell won't run unsigned scripts that are downloaded from the internet": "Use the Unblock-File cmdlet to unblock the scripts so that you can run them in PowerShell" ([about_Execution_Policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies) [2026-09-01]); "Enforcement of these policies only occurs on Windows platforms" (same page).

Azure Cloud Shell has PowerShell 7.4 and the module ([Features and tools for Azure Cloud Shell](https://learn.microsoft.com/en-us/azure/cloud-shell/features) [2025-12-04]), and "Ephemeral sessions don't require a storage account" ([Azure Cloud Shell ephemeral sessions](https://learn.microsoft.com/en-us/azure/cloud-shell/get-started/ephemeral) [2024-05-29]). No run used Cloud Shell, and whether a tenant without an Azure subscription can open it is not checked. Where the shell opens no browser, `-UseDeviceCode` signs in with a code to type in a browser elsewhere ([Connect-MgGraph](https://learn.microsoft.com/en-us/powershell/module/microsoft.graph.authentication/connect-mggraph) [2026-10-02]).

### Run it

1. Write the internal users in a CSV file in UTF-8, with the columns `Name` and `Email`: one line per internal user, with the email address the bridge admin gives for them, the one the allowlist names. Commas or semicolons separate the columns: Excel's CSV takes semicolons where the decimal separator is a comma, as in French, since that "forces Excel to use a semi-colon for the list separator" ([Import or export text (.txt or .csv) files](https://support.microsoft.com/en-us/office/import-or-export-text-txt-or-csv-files-5250ac4c-663c-47ce-937b-339e391393ba), undated, read 2026-12-17). The script stops on a file in another encoding. It refuses an address in one of the tenant's verified domains: its account would be a member, not a guest account, and "If the user already exists in your resource directory, they won't receive an invitation" ([Customize invitation API](https://learn.microsoft.com/en-us/entra/external-id/customize-invitation-api) [2026-06-15]). Graph refused to invite an address with a plus sign: `400 BadRequest`, "The Primary SMTP Address is an invalid value".

   ```csv
   Name,Email
   Alice Martin,alice.martin@example.com
   ```

2. Run it as a dry run, which signs in to read only, lists every change, and makes none:

   ```powershell
   ./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv -TeamId <team id> -WhatIf
   ```

   `-AppId` is the bridge's app id, which the bridge admin gives (`MICROSOFT_CLIENT_ID`). `-TeamId` is the team's id, which is its group's: "The group has the same ID as the team." ([team resource type](https://learn.microsoft.com/en-us/graph/api/resources/team) [2025-03-07]). The Microsoft Teams admin center shows it under Teams, Manage teams, in the column GroupID ([Manage teams in the Microsoft Teams admin center](https://learn.microsoft.com/en-us/microsoftteams/manage-teams-in-modern-portal) [2026-12-09]). `-TenantId` names the tenant when the account signs in to several.

3. Run it again without `-WhatIf`, which makes the changes listed.

4. Send the bridge admin the lines it prints last.

### Its sign-in and permissions

The script signs in with Microsoft's sign-in, MFA and Conditional Access in force, through Microsoft Graph PowerShell's own app, Microsoft Graph Command Line Tools, app id `14d82eec-204b-4c2f-b7e8-296a70dab67e` ([Verify first-party Microsoft applications in sign-in reports](https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/governance/verify-first-party-apps-sign-in) [2026-03-19]). It asks for these delegated permissions, a dry run for the first two only. Each is the least privileged permission its Microsoft Graph page lists for the calls, but for two: `Directory.Read.All`, the least privileged that lists a consent, reads the rest too; the assignment's page asks for `AppRoleAssignment.ReadWrite.All` with `Application.Read.All`, where the script has `Application.ReadWrite.All`. In the test tenant, a dry run read all it needs with the first two, and a run invited, added to the team and assigned with the seven. No run has yet created the enterprise application, required assignment or consented through the script: the test tenant had them already, and only the tests in memory cover those three. The tokens Microsoft gave the script carried `openid`, `profile` and `email` too, which the script does not ask for.

| Permission | What the script does with it | Page |
| --- | --- | --- |
| `Directory.Read.All` | Read the bridge's enterprise application, its consent and its assignments, and the internal users' accounts by address | [List oauth2PermissionGrants](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-list-oauth2permissiongrants) [2025-07-23] |
| `TeamMember.Read.All` | Read the team's members | [List members of team](https://learn.microsoft.com/en-us/graph/api/team-list-members) [2026-03-07] |
| `User.Invite.All` | Invite the guest accounts | [Create invitation](https://learn.microsoft.com/en-us/graph/api/invitation-post) [2025-07-30] |
| `TeamMember.ReadWriteNonOwnerRole.All` | Add them to the team, by their id: "You can't use the user principal name (UPN) to add a guest user to a team" | [Add member to team](https://learn.microsoft.com/en-us/graph/api/team-post-members) [2025-12-03] |
| `Application.ReadWrite.All` | Create the bridge's enterprise application, and require assignment on it | [Create servicePrincipal](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-serviceprincipals) [2026-03-14], [Update servicePrincipal](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-update) [2026-05-19] |
| `DelegatedPermissionGrant.ReadWrite.All` | Consent for the whole tenant | [Create oAuth2PermissionGrant](https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-post) [2025-07-23] |
| `AppRoleAssignment.ReadWrite.All` | Assign the guest accounts, with the default access, `00000000-0000-0000-0000-000000000000`, since the bridge's app declares no app role ([appRoleAssignment resource type](https://learn.microsoft.com/en-us/graph/api/resources/approleassignment) [2025-05-23]) | [Grant an appRoleAssignment for a service principal](https://learn.microsoft.com/en-us/graph/api/serviceprincipal-post-approleassignedto) [2025-07-23] |

"Granting consent for these permissions typically requires an account with the Privileged Role Administrator role" ([Get started with the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/get-started) [2025-07-29]): the first sign-in asks the tenant admin to consent to them for Microsoft Graph Command Line Tools, and that consent stays after the run. A tenant admin reviews it in the Microsoft Entra admin center, under Entra ID, Enterprise apps, All applications, Microsoft Graph Command Line Tools, Permissions; a consent for one account shows in the User consent tab, and "You can't revoke permissions in the User consent tab using the portal": Microsoft Graph or PowerShell revokes it ([Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions) [2026-12-07]).

Microsoft warns of a consent made through Graph: "Be careful! Permissions granted programmatically aren't subject to review or confirmation." ([Grant or revoke API permissions programmatically](https://learn.microsoft.com/en-us/graph/permissions-grant-via-msgraph) [2026-03-21]). The dry run is that review: it lists the permissions the run consents to, and the accounts it invites and assigns.

The invitation's email leads the internal user, once they redeem it, to the tenant's My Apps page, `https://myapps.microsoft.com/?tenantid=<tenant id>`, the example of [Invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience) [2026-04-22]. Microsoft's pages were read on 2026-12-17.

The test tenant's facts above come from the script's runs of 2026-12-17 ([test-report.md](test-report.md)). CI runs the script's tests, with Pester against a tenant in memory, and PSScriptAnalyzer.

## The Twake Chat tab's Teams app

The tenant admin of the home tenant sets up the Teams app of the Twake Chat tab once: its Microsoft Entra app, its package, which a command of this repository writes, its upload to the org catalog, and its installation for the Teams colleagues (spec [#188](https://github.com/linagora/twake-teams-connect/issues/188), [#198](https://github.com/linagora/twake-teams-connect/issues/198)). Microsoft's pages in this section were read on 2026-12-17 unless said otherwise; link texts are their slugs, and a date in brackets is the page's own. No run has set this Teams app up yet: the run of T14 and T15 ([#200](https://github.com/linagora/twake-teams-connect/issues/200)) takes these steps, after the tab prototype's runs ([run of 2026-12-15](research/2026-12-15-teams-tab-prototype-run.md)).

### Its Microsoft Entra app

In the Microsoft Entra admin center, under App registrations, as an Application Developer at least ([quickstart-register-app](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) [2026-12-05]):

1. **New registration**, with "Accounts in this organizational directory only" as its supported account types: the app is single-tenant, in the home tenant ([tab-sso-register-aad](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad) [2026-11-03]). It takes no redirect URI: "You don't need to enter Redirect URI for enabling SSO for a tab app." (same page). Its application (client) ID goes to `MICROSOFT_CLIENT_ID`, for the notification service and for the package.
2. **API permissions**: remove `User.Read`, which a new registration gets ("it gets assigned the User.Read permission", quickstart-register-app), since the app has no Graph permission (spec #188). The notification service gets its app-only token with the client secret, and sends activity notifications with the permission the Teams app gets at its installation.
3. **Manifest**: `requestedAccessTokenVersion` set to `2`: "Set the requestedAccessTokenVersion property to 2." (tab-sso-register-aad). The notification service accepts no other version of a Teams token ([decisions](decisions.md), 2026-12-16). In the Microsoft Graph manifest of the admin center, the property sits under `api`; there, the run's registration had it `null`, and Teams sent v1.0 tokens. That manifest refuses the older manifest's name for it, `accessTokenAcceptedVersion`. A Teams client that already holds a v1.0 token of the app keeps giving it until it expires ([run of 2026-12-19](research/2026-12-19-teams-tab-dev-run.md), section 2).
4. **Expose an API**:
   - the Application ID URI `api://<domain>/<client id>`, whose domain is that of `TEAMS_TAB_CONTENT_URL`, in lowercase: "The application ID URI format must be: api://fully-qualified-domain-name.com/{AppID}", the domain being the one "from which your tab app is served" (tab-sso-register-aad). The package's command writes the same URI in the manifest, and logs it;
   - a scope named `access_as_user`, which the notification service requires in a Teams token (decisions, 2026-12-16). Microsoft's page names no scope, and leaves who can consent to its default: "The default option is Admins only.";
   - Teams' two clients as authorized client applications, each with that scope: `1fec8e78-bce4-4aaf-ab1b-5451cc387264`, Teams for desktop and mobile, and `5e3ce6c0-2b1f-4285-8d4b-75ee78787346`, Teams on the web (same page). The page lists clients of Microsoft 365 and Outlook too, which a tab in Teams alone does without.
5. **Certificates & secrets**, New client secret: its value goes to `MICROSOFT_CLIENT_SECRET`, in the secret manager. "This secret value is never displayed again after you leave this page.", and its lifetime "is limited to two years (24 months) or less"; "Microsoft recommends that you set an expiration value of less than 12 months." ([how-to-add-credentials](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials) [2026-12-05]). When Microsoft rejects the secret, the notification service raises an alert (decisions, 2026-12-16). The notification service takes a client secret only (spec #188), where the same page warns: "Client secrets are less secure than certificate or federated credentials and therefore should not be used in production environments."

Where a user uploads a Teams app to try its single sign-on, Microsoft's page shows Microsoft Entra's consent dialog: "Select Accept to give consent for open-id scopes." ([tab-sso-manifest](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-manifest) [2026-04-01]). Whether a Teams colleague sees it, for a Teams app the tenant admin installed and an Entra app without Graph permission, is for the run of #200 to show.

### Its package

The bridge's image writes the package on its standard output, as it prints the bridge's registration ([deploy.md](deploy.md)), from settings in an env file, here `teams-app.env`:

```sh
docker run --rm --env-file teams-app.env ghcr.io/linagora/twake-teams-connect:sha-<X> \
  node dist/notification-service/teams-app-package-cli.js > twake-chat-teams-app.zip
```

From the repository's sources, `npm run --silent teams-app-package > twake-chat-teams-app.zip` reads them in `.env.notification-service`. [.env.notification-service.example](../.env.notification-service.example) describes them, under "The Teams app package": `MICROSOFT_CLIENT_ID`, `TWAKE_CHAT_URL`, `TEAMS_TAB_ENTITY_ID`, `TEAMS_TAB_CONTENT_URL`, `TEAMS_APP_VERSION`, `TEAMS_APP_PRIVACY_URL` and `TEAMS_APP_TERMS_URL`. The tab's content URL carries the marker that the Twake Chat team chooses ([twake-chat-client-changes.md](twake-chat-client-changes.md), change 2). The command stops on a missing or invalid setting, and lists them all; its log line, on its standard error, gives the package's version and the Application ID URI that the Entra app exposes.

The package holds, at its root, the manifest, at version 1.17, which the tab prototype's runs uploaded and installed, and the two icons of the Twake Chat logo. The manifest declares:

- one personal tab, whose content URL is `TEAMS_TAB_CONTENT_URL`;
- that URL's domain as its only valid domain. A sign-in's start page must be on a valid domain, the same as the page it comes back to ([auth-flow-tab](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/auth-flow-tab) [2026-07-20], read 2026-12-15), and the Twake Chat web client serves both ([twake-chat-client-changes.md](twake-chat-client-changes.md), change 3). The prototype's manifest listed the homeserver's and the identity provider's hosts too (its `teams-app/make-app.sh`, which the maintainer holds, read 2026-12-17): no run has tried the tab's host alone;
- `webApplicationInfo` with the Entra app's client id and its Application ID URI;
- `TeamsActivity.Send.User`, a resource-specific permission of the `Application` type, among those "always consented to upon installation" ([resource-specific-consent](https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent) [2026-12-08], read 2026-12-15).

The same settings write the same bytes. CI checks the package against Microsoft's JSON schema of manifest 1.17, kept in `test/teams-app/`, and against the settings it was written from.

### Its upload and installation

In the Microsoft Teams admin center, as a Teams Administrator: "To use Teams admin center, you must have a Teams Administrator role." ([manage-apps](https://learn.microsoft.com/en-us/microsoftteams/manage-apps) [2026-08-18]).

1. **Upload it** to the org catalog: Teams apps, Manage apps, Upload new app, Upload, then the zip ([teams-custom-app-policies-and-settings](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings) [2026-10-15]). "The uploaded app is available to the org users after a few hours." (same page). In the tab prototype's run, the app showed in Teams 18 minutes after its upload (run of 2026-12-15, section 2).
2. **Copy its org catalog app id** to the notification service's `TEAMS_APP_CATALOG_ID`, which the links of activity notifications name. For an app of the org catalog, Microsoft says to "use the APP_ID from Teams admin center or use the Graph API" ([deep-link-application](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-application) [2026-07-29]), and "This catalog-generated ID differs from the app manifest ID" ([install-teams-apps](https://learn.microsoft.com/en-us/microsoftteams/install-teams-apps) [2026-12-01]). In the prototype's run, the Teams admin center gave the app an id other than its manifest's, and the links that named it opened the tab (same section).
3. **Install it for the Teams colleagues**, by app-centric management or by a setup policy:
   - with app-centric management, on the app's page: Users and groups, Installs, Install app, then the Teams colleagues' users or groups, Apply. "The app is made available to the selected users and groups and there's no need to separately make the app available for the same users and groups", and "A user might need to restart Teams to see the app." (install-teams-apps);
   - with a setup policy, in a tenant without app-centric management: Teams apps, Setup policies, a policy assigned to the Teams colleagues, Installed apps, Add apps, where an app permission policy allows the app too; "it can take a few hours for changes to take effect" ([teams-app-setup-policies](https://learn.microsoft.com/en-us/microsoftteams/teams-app-setup-policies) [2026-08-18]). Once app-centric management is generally available, "any installs using app setup policy will be in read only mode" (install-teams-apps).

   If the app's page asks for consent, "only Global Administrators can grant consent to apps permissions on behalf of all users in your organization", in its Permissions tab, with Accept ([manage-consent-app-permissions](https://learn.microsoft.com/en-us/microsoftteams/manage-consent-app-permissions) [2026-11-30]). In the prototype's run, the app was available to one account, which added it itself: no run has installed it for users yet.
4. **Update it** with a package of a higher `TEAMS_APP_VERSION`: "To update, select Upload file from the app details page." (teams-custom-app-policies-and-settings), and "the existing policies that applied to the previous version of the app continue to be in effect for the updated version" (same page). The manifest's id, the Entra app's client id, stays the same from one package to the next.

## Run the contract suite against Graph

The contract suite, which CI runs against the simulator, runs against Graph by hand, with three accounts of the test tenant, each assigned to the app: a guest account, a licensed account, and a second licensed account, the writer. The writer plays the Teams user who writes: it opens a 1:1 chat with each of the two others and writes in it, and its chat with the licensed account is the one the guest account must be refused. It is also the partner the two others open a 1:1 with by address: its address, the `mail` Graph lists for it, must be its user principal name, which the two others take it for.

1. Add `http://localhost/signin/callback` to the app registration's redirect URIs. For the platform's LINAGORA app, the script's environment `contract` adds it, with that environment's certificate ([The platform's app registration](#the-platforms-app-registration)). The test tenant's tenant admin then:
   - consents to the app for the whole tenant, at the admin consent URL, and requires assignment on its enterprise application, as in any tenant ([In each tenant](#in-each-tenant));
   - consents to the two permissions the app does not declare, which the suite's file and photo tests need, at `https://login.microsoftonline.com/<test tenant id>/v2.0/adminconsent?client_id=<client id>&scope=https://graph.microsoft.com/Files.Read.All%20https://graph.microsoft.com/User.ReadBasic.All&redirect_uri=http://localhost/signin/callback`: "The administrator is asked to approve all the permissions that you have requested in the scope parameter" ([Admin consent on the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/v2-admin-consent), updated 2026-12-05, read 2026-12-19). The page Entra then opens on localhost may not load, which changes nothing;
   - assigns the three accounts to the app's enterprise application.
2. Give the run a receiver at a public HTTPS URL, since Graph validates the URLs of each subscription the run creates. Either:
   - the run's own receiver: pick a free local port for `CONTRACT_RECEIVER_PORT`, and make a public HTTPS URL reach `http://127.0.0.1:<port>` on the machine that runs the suite, through a temporary HTTPS tunnel or a reverse proxy; that URL is `CONTRACT_RECEIVER_URL`;
   - or a receiver of your own at `CONTRACT_RECEIVER_URL`, without `CONTRACT_RECEIVER_PORT`. It answers each validation request posted to `/notifications` and `/lifecycle` with the decoded `validationToken`, as plain text, within 10 seconds (feasibility study, §4.4), and fails the ones posted to `/refusing`.
3. Write the settings in `.env.graph`, at the repository's root, which git ignores. An empty setting is unset:

```sh
# The app registration, as for the bridge: its client secret, or its certificate with its private
# key, in PEM, as the bridge takes them.
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
MICROSOFT_CLIENT_CERTIFICATE=
MICROSOFT_CLIENT_PRIVATE_KEY=
# The test tenant's id, and the address each account carries: for the guest account, the one it
# was invited with.
CONTRACT_TENANT_ID=
CONTRACT_GUEST_EMAIL=
CONTRACT_LICENSED_EMAIL=
CONTRACT_WRITER_EMAIL=
# The receiver's public HTTPS URL, and the local port of the run's own receiver, when it runs one.
CONTRACT_RECEIVER_URL=
CONTRACT_RECEIVER_PORT=
# The local port of the sign-in callback (default 8765).
CONTRACT_CALLBACK_PORT=
# A command, as a JSON array, that opens a sign-in page, its URL added last, such as
# ["open", "-na", "Google Chrome", "--args", "--incognito"]. Without it, the run prints the URL.
CONTRACT_BROWSER_COMMAND=
```

   With the LINAGORA app, `MICROSOFT_CLIENT_ID` is the client id the script prints, and the three credential settings stay empty in the file. The certificate and its private key come from the `contract` environment's secret in OpenBao, in the shell that starts the run, signed in with `bao login -method=oidc`, with the values given to the script: `export MICROSOFT_CLIENT_CERTIFICATE="$(bao kv get -address=<address> -namespace=<namespace> -mount=<mount> -field=<prefix>BRIDGE_MICROSOFT_CLIENT_CERTIFICATE <path>)"`, and the same for `MICROSOFT_CLIENT_PRIVATE_KEY` from `<prefix>BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY`. The key then stays in that shell's environment and the run's, which gives none of the app's credentials to the browser it opens. The test of a refused credential signs with the certificate and another private key, which the run checks Entra refuses.
4. Run `npm run test:graph`. A sign-in page opens for the writer first, then each time a test needs a sign-in, and the run prints the address to sign in as: sign in there, as that address. Without a browser command, the run prints the page's URL too.
5. Record what the run shows of a guest account: the email address it carries, whether the six permissions sufficed for it (#19), and Graph's answers to its sends (#39). For #39, record too whether creating an existing 1:1 gives it back, and Graph's status and error code for an address that names no one: the test that opens a chat with an unknown address fails if Graph answers anything but `404`, and the warning the run prints says what Graph answered. The roles of a 1:1 a guest account opens were seen in the guest account run: the member `owner`, the guest account `guest` (feasibility study, §8.5, I3 and I5); the run sees those of the 1:1 it gets back.

Each run writes a message in the writer's 1:1 chat with each of the two other accounts, Graph's existing one if there is one, and creates subscriptions that it deletes, or that expire within two hours.
