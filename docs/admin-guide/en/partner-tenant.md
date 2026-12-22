# Microsoft Teams in Twake Chat: connecting a partner tenant

This page is for the administrator of a Microsoft 365 tenant whose people chat in Microsoft Teams with an organization that uses Twake Chat, a partner of that organization. The organization's administrator sent it to you with a connection URL and a list of people. It is complete on its own: you need no Twake account, and your own people install nothing and change nothing. The whole process, which the organization's administrator follows, is in [the organization admin's guide](README.md). It is also available [in French](../fr/partner-tenant.md).

## What this is for

The organization's people moved to Twake Chat. They keep their chats with your people in Microsoft Teams, and for that your tenant creates a guest account for each of them, whom the organization's administrator lists for you. Your people chat with the guest account as with any guest: Microsoft Teams follows its name with (Guest). The integration, called the bridge, acts in Microsoft Teams in the name of each of these guest accounts, with its person's agreement, so that the person reads and writes the chat from Twake Chat.

- The messages of a chat that includes a guest account show in the organization's Twake Chat, where its person reads them, and what the person writes there is sent to the chat. A file or a large image sent from Twake Chat reaches the chat as a link that opens the file without signing in, for seven days. The bridge's logs hold identifiers, never a message or a token.
- A guest account needs no extra Microsoft 365 licence. Microsoft bills guests per monthly active user under Microsoft Entra External ID, which has a free tier: see [Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access) and [Microsoft Entra External ID pricing and billing overview](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing).
- The app acts only in the name of the guest accounts that you assign to it, and sees what such an account sees: the chats it takes part in. Microsoft's sign-in, multifactor authentication and Conditional Access rules stay in force for these accounts.

## What the app may do in your tenant

The app is called Twake Teams Connect, and LINAGORA publishes it. You consent to these six permissions, all delegated: the app acts only in the name of an account that signs in to it, and it asks for no permission that works without one, such as reading every chat of your tenant.

| Permission | What it lets the app do |
| --- | --- |
| User.Read | Read the profile of the account that signs in: its id, its type, its email address and its organization. |
| offline_access | Stay signed in, so that an account's link outlives its first sign-in. |
| Chat.Read | Read the messages and the members of the Microsoft Teams chats of the accounts that link, and subscribe to their change notifications. |
| ChatMessage.Send | Send in Microsoft Teams the messages that the accounts that link write in Twake Chat. |
| Chat.Create | Open Microsoft Teams chats for the accounts that link. |
| ChatMember.ReadWrite | Add and remove the members of the group chats of the accounts that link. |

Two more permissions are optional, and the connection never asks for them. Files.Read.All lets the files that your people attach in a chat cross into Twake Chat: without it, the guest account's person sees the file's name and that it did not cross. User.ReadBasic.All lets your people's profile photos show in Twake Chat: without it, a letter shows. Microsoft describes Files.Read.All as allowing the app "to read all files the signed-in user can access", which is broader than chats ([Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference)): decide with that in mind. See [the optional permissions](#optional-files-and-photos).

If Microsoft's consent page warns that the app's publisher is not verified, check with the organization's administrator before you go on.

## Before you start

You need:

- the connection URL, which works once and until the date the organization's administrator gave you;
- the list of the people to invite: their names and the email addresses to invite, one per person. Each address must be the one the organization gave, and outside your tenant's own domains;
- an account of your tenant with the roles in the table below, and, to run the script, a computer with PowerShell 7.

| What you do | The role Microsoft asks for |
| --- | --- |
| Consent for the tenant ([step 1](#1-connect-the-tenant-with-the-connection-url)) | Privileged Role Administrator, or, for permissions that are all delegated as these are, Cloud Application Administrator, AI Administrator or Application Administrator. See [Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent). |
| Invite the guest accounts ([step 2](#2-create-the-guest-accounts-and-limit-the-app)) | At least User Administrator. See [Add and manage B2B collaboration users in the Microsoft Entra admin center](https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator). |
| Add them to a team | A team owner, or a Teams Administrator in the Teams admin center. See [Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access). |
| Require assignment | Cloud Application Administrator or Application Administrator, or the owner of the enterprise application. See [Configure enterprise application properties](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/add-application-portal-configure). |
| Assign the guest accounts | Cloud Application Administrator, Application Administrator, User Administrator, or the owner of the enterprise application. See [Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal). |

Check that your tenant lets guests in. Microsoft asks for these:

- Guest access in Microsoft Teams is on, and Chat is allowed for guests: in the [Microsoft Teams admin center](https://admin.teams.microsoft.com), open Guest access, which Microsoft's page finds under Users and which may sit under External collaboration in your version. See [Turn guest access in Microsoft Teams on or off](https://learn.microsoft.com/en-us/microsoftteams/set-up-guests).
- Your guest invite settings let you invite guests, and your collaboration restrictions do not block the domain of the addresses: in the [Microsoft Entra admin center](https://entra.microsoft.com), under Entra ID, External Identities, External collaboration settings. See [Configure external collaboration settings for B2B in Microsoft Entra External ID](https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure).
- Email one-time passcode is on, which is Microsoft's default, so that a person without a Microsoft account redeems the invitation with a code sent to their address; otherwise Microsoft asks them to create an account. See [Email one-time passcode authentication for B2B guest users](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode).

## 1. Connect the tenant with the connection URL

1. Open the connection URL. The page names the organization, says that your tenant connects as a partner tenant, lists the permissions above and tells what happens next. It is in the language of your browser.
2. Select Continue to Microsoft, sign in as an administrator of your tenant, and consent on Microsoft's page, for the whole tenant.
3. You sign in once more, with the same account, so that the platform reads your tenant's name and email domains. That sign-in only asks to read your profile, and nothing keeps its token.
4. The page then says that the tenant is connected and that the organization's bridge is restarting with it, which takes a few seconds, and lists what is left to do in your tenant: the next step, and the script's app id.

If your tenant already uses the app for another organization and requires assignment, the second sign-in must be that of a Global Administrator or of an account assigned to the app: Microsoft lets a Global Administrator sign in to an app whatever its assignment setting. See [Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties).

If something goes wrong, the page says why, usually that you open the URL again. If it says that the URL was used, expired or revoked, ask the organization's administrator for a new one. The organization's administrator sees the reason of your last attempt in Twake Pro.

Consent alone lets every account of your tenant use the app: "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted" ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)). Do the next step now.

## 2. Create the guest accounts and limit the app

This step does four things: invite each person as a guest account, add the guest accounts to a team, require assignment on the app, and assign the guest accounts to it. A script does all of them in one command, and you can also do them by hand.

### The script

[setup-partner-tenant.ps1](https://github.com/linagora/twake-teams-connect/blob/main/scripts/setup-partner-tenant.ps1) does the four things in this order: it requires assignment on the app, which it creates in your tenant if it is not there yet; it consents for the six permissions, the missing ones only; then, for each person of your list, it invites them as a guest account under their name unless an account carries their address already, adds the guest account to the team and assigns it to the app. It reads your tenant first and makes only the changes still to make, so a second run changes nothing that is done, and it never removes a permission, a member or an assignment.

What you need:

- PowerShell 7, and the Microsoft Graph module the script uses, installed for you alone: `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser` ([Install the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/installation)). On Windows, unblock the file you downloaded with `Unblock-File` ([about_Execution_Policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies)).
- A CSV file in UTF-8 with the columns Name and Email, one person per line, with commas or semicolons between the columns: a spreadsheet set to French saves semicolons.

  ```csv
  Name,Email
  Alice Martin,alice.martin@example.com
  ```

- The team's ID, which is its group's ID. Choose the team with care: Microsoft says that a guest can take part in the team's channels and open its files, so use a team made for these guests, not one that holds your own channels and files. The [Microsoft Teams admin center](https://admin.teams.microsoft.com) shows the ID under Teams, then Manage teams, in the column GroupID ([Manage teams in the Microsoft Teams admin center](https://learn.microsoft.com/en-us/microsoftteams/manage-teams-in-modern-portal)).
- The app's ID, which the page of step 1 and the organization's administrator give you.

Run it first as a dry run, which signs in to read only, lists every change and makes none, then without `-WhatIf`:

```powershell
./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv -TeamId <team id> -WhatIf
./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv -TeamId <team id>
```

Four more options exist: `-TenantId`, when your account can sign in to several tenants; `-UseDeviceCode`, which signs in with a code to type in a browser elsewhere, for a shell that can open no browser, such as Azure Cloud Shell; and `-Files` and `-Photos`, which add the optional permissions, [below](#optional-files-and-photos).

The script signs in with Microsoft's own sign-in, through the app Microsoft Graph Command Line Tools. The first time, it asks you to consent to the permissions it needs, which typically takes a Privileged Role Administrator ([Get started with the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/get-started)). A dry run asks for two only, Directory.Read.All and TeamMember.Read.All, which read your tenant, the app, its consent and assignments, the accounts and the team's members. A real run asks for five more:

- User.Invite.All, to invite the guest accounts;
- TeamMember.ReadWriteNonOwnerRole.All, to add them to the team;
- Application.ReadWrite.All, to create the app in your tenant and require assignment;
- DelegatedPermissionGrant.ReadWrite.All, to consent for the tenant;
- AppRoleAssignment.ReadWrite.All, to assign the guest accounts.

That consent stays after the run. You can review it in the Microsoft Entra admin center, under Enterprise apps, All applications, Microsoft Graph Command Line Tools, Permissions. The dry run is your review of what the script does: Microsoft warns that "Permissions granted programmatically aren't subject to review or confirmation. They take effect immediately" ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)).

Good to know:

- Microsoft Graph can take a little while to find an account that the script has just invited: the script tries again for up to a minute. If a change still fails, the script stops and prints Graph's answer, and you run it again: it makes only the changes still to make.
- It stops at an address in one of your tenant's own domains, since a guest account is for an address outside them. Microsoft Graph also refused to invite an address with a plus sign in it, with the answer "The Primary SMTP Address is an invalid value": use another address for the person.
- Its last lines, which are written for the person who runs the bridge, give your tenant's ID, name and email domains and the addresses it handled. Twake Pro already has your tenant's name and email domains once you have consented through the connection URL, so there is nothing to copy from them: keep them in case the organization's administrator asks.

### By hand

Do these four steps in this order, so that no other account of your tenant can use the app while you work.

1. **Require assignment.** In the [Microsoft Entra admin center](https://entra.microsoft.com), browse to Entra ID, Enterprise apps, All applications, and open Twake Teams Connect. Under Properties, set Assignment required? to Yes and save ([Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties)).
2. **Invite each person.** Under Entra ID, then Users, select New user, then Invite external user. Enter the address the organization gave and the person's name, then select Review + invite and Invite. Microsoft sends the invitation by email ([Add and manage B2B collaboration users in the Microsoft Entra admin center](https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator)). Avoid an address with a plus sign in it: Microsoft Graph refused one when the script invited it.
3. **Add each guest account to a team.** A guest must be in at least one team before Microsoft Teams features work for it, and it can take up to 12 hours to have access ([Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access)). A team owner adds it with More team options, then Add member: they type the address, select it again to confirm, and select Add (name) as a guest. If Teams answers that it found no match, your tenant does not allow guests ([Add guests to a team in Microsoft Teams](https://support.microsoft.com/en-us/office/add-guests-to-a-team-in-microsoft-teams-fccb4fa6-f864-4508-bdde-256e7384a14f)). Use a team made for these guests, as above.
4. **Assign each guest account to the app.** In Twake Teams Connect, under Users and groups, select Add user/group, pick the guest accounts and confirm with Select, then select Assign ([Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal)). You can assign a group instead, which needs Microsoft Entra ID P1 or P2. If Microsoft refuses an assignment right after an invitation, try again a minute later.

### Optional: files and photos

With the script, add `-Files` for Files.Read.All and `-Photos` for User.ReadBasic.All to a run: it adds the missing consent and changes nothing else. Without the script, ask the organization's administrator: LINAGORA tells how to give them for your tenant. Microsoft warns that granting tenant-wide admin consent "may revoke permissions that have already been granted tenant-wide for that application": if you consent again later, through a new connection URL, give the optional ones again.

## What each invited person receives and does

Tell the people to expect an invitation: Microsoft's email starts with a phishing warning, and Microsoft advises to let partners know in advance ([B2B invitation email layout and language settings](https://learn.microsoft.com/en-us/entra/external-id/invitation-email-elements)).

1. The person receives an email from Microsoft Invitations on behalf of your tenant's primary domain, with a subject that names the inviter and that domain, such as "Megan Bowen invited you to collaborate with Contoso". If it does not arrive, they look in their spam folder. If they lose it, you can resend it: under Users, open the guest account, and select Resend invitation while its invitation state is Pending acceptance. An invitation does not expire.
2. They select Accept invitation and sign in. If their address already has a Microsoft account, work, school or personal, they sign in with it. Otherwise, Microsoft sends a one-time passcode to the address, which they type on the page ([B2B collaboration invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience)).
3. They review your organization's privacy statement, on a page called Review permissions, and accept it. If your tenant gives none, that page says that your organization has not provided links to its terms: you can add your statement's link under Entra ID, Overview, Properties, as at least a Billing Administrator ([Add your organization's privacy information to Microsoft Entra](https://learn.microsoft.com/en-us/entra/fundamentals/properties-area)).
4. They land on the My Apps page of your tenant, `https://myapps.microsoft.com/?tenantid=<your tenant ID>`, and there is nothing to do there.
5. In Twake Chat, the bridge bot sends them a sign-in URL for your tenant. They open it and sign in with the guest account once. The organization's administrator tells them.

A guest account can take up to 12 hours to reach Microsoft Teams after it was added to a team, as Microsoft says. Plan for it before the invited people link.

## Ending access

- To end one person's link, disable their guest account in the Microsoft Entra admin center: under Users, open the account and turn off Account enabled ([How to create, invite, and delete users](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-create-delete-users)). The next time the bridge refreshes the link, which it does for each message and at least every 45 minutes, Microsoft refuses it and the link breaks. Enabling the account again lets the person link again.
- Revoking a guest account's sign-in sessions does not end its link: Microsoft documents that "Refresh tokens are not revoked for B2B users in their resource tenant" ([Refresh tokens in the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens)). Disable the account instead.
- The organization's administrator can remove a person from the allowlist, untick your tenant in their entry, or disconnect your tenant in Twake Pro, which ends the links made in your tenant.
- You can take your consent back. Disconnecting the tenant in Twake Pro does not remove it. In the Microsoft Entra admin center, under Enterprise apps, open Twake Teams Connect, then Permissions, then the Admin consent tab. For each permission, select the three dots, then Revoke permission. You need to be a Cloud Application Administrator or an Application Administrator ([Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions)).

## About this page

The Microsoft pages linked here were last read on 2026-12-22. Microsoft renames the menus of its admin centers from time to time: where a step does not match what you see, the linked page says where the setting is now. This page changes in the same change as the process it describes.
