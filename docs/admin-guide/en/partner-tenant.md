# Microsoft Teams in Twake Chat: connecting a partner tenant

This page is for the administrator of a Microsoft 365 tenant whose people chat in Microsoft Teams with an organization that uses Twake Chat, a partner of that organization. The organization's administrator sent it to you with a connection URL and a list of people. It is complete on its own: you need no Twake account, and your own people install nothing and change no setting: they only need to find a guest account by its email address, as [How your people find a guest account](#how-your-people-find-a-guest-account) tells. The whole process, which the organization's administrator follows, is in [the organization admin's guide](README.md). It is also available [in French](../fr/partner-tenant.md).

## What this is for

The organization's people moved to Twake Chat. They keep their chats with your people in Microsoft Teams, and for that your tenant creates a guest account for each of them, whom the organization's administrator lists for you. Your people chat with the guest account as with any guest: Microsoft Teams marks it Guest, and they find it by its email address, as [How your people find a guest account](#how-your-people-find-a-guest-account) tells. The integration, called the bridge, acts in Microsoft Teams in the name of each of these guest accounts, with its person's agreement, so that the person reads and writes the chat from Twake Chat.

- The messages of a chat that includes a guest account show in the organization's Twake Chat, where its person reads them, and what the person writes there is sent to the chat. A file, or an image larger than 3 MB, sent from Twake Chat reaches the chat as a file URL, an address that opens the file without signing in, for seven days unless LINAGORA set another time. The bridge's logs hold identifiers, never a message or a token.
- A guest account needs no extra Microsoft 365 licence. Microsoft bills guests per monthly active user under Microsoft Entra External ID, which has a free tier, and says that "External ID requires an Azure subscription for billing": see [Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access) and [External ID Pricing](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing), updated 2026-06-19, read 2026-12-24. Invitations went through, on 2026-12-22 and 2026-12-23, in a trial tenant whose Azure subscription was not linked to External ID; a tenant with no Azure subscription at all was not tried.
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
- the list of the people to invite: their names and the email addresses to invite, one per person. Each address must be the one the organization gave, outside your tenant's own domains, and able to receive mail, since Microsoft may send the person a code there. The session of step 1 invites the people whom the organization's allowlist names for your tenant, so you need the list for the script, for a tenant that you connect without the session, and for the people that the session leaves;
- an account of your tenant with the roles in the table below, and, to run the script, a computer with PowerShell 7.

| What you do | The role Microsoft asks for |
| --- | --- |
| The session, and consent for the tenant ([step 1](#1-connect-the-tenant-with-the-connection-url)) | Cloud Application Administrator or Application Administrator for the session, which also asks for the right to invite guest accounts. Where only users assigned to specific admin roles can invite guests, the same account also needs the Guest Inviter or the User Administrator role, which cannot consent to the onboarding app on their own: sign in as a Global Administrator, or with an account that holds both. For the consent to the app by hand: Privileged Role Administrator, or, for permissions that are all delegated as these are, Cloud Application Administrator, AI Administrator or Application Administrator. See [Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent). |
| Invite the guest accounts ([step 2](#2-create-the-guest-accounts-and-limit-the-app)) | Any user of your tenant, while Microsoft's default guest invite setting holds. If only users assigned to specific admin roles can invite guests, a User Administrator or a Guest Inviter. Microsoft's steps in the Microsoft Entra admin center ask for at least a User Administrator. See [Configure external collaboration settings for B2B in Microsoft Entra External ID](https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure), updated 2026-04-25, and [Add and manage B2B collaboration users in the Microsoft Entra admin center](https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator), updated 2026-12-08, both read 2026-12-24. |
| Require assignment | Cloud Application Administrator or Application Administrator, or the owner of the enterprise application. See [Configure enterprise application properties](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/add-application-portal-configure). |
| Assign the guest accounts | Cloud Application Administrator, Application Administrator, User Administrator, or the owner of the enterprise application. See [Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal). |
| Delete the guest accounts of the people who left, in an update session where you tick the box ([below](#deleting-the-guest-accounts-of-the-people-who-left)) | User Administrator or Privileged Authentication Administrator, besides the roles of the session. See [Delete a user](https://learn.microsoft.com/en-us/graph/api/user-delete), updated 2025-07-23, read 2026-12-25. |

Check that your tenant lets guests in. Microsoft asks for these:

- Guest access in Microsoft Teams is on, and Chat is allowed for guests: in the [Microsoft Teams admin center](https://admin.teams.microsoft.com), open Guest access, which Microsoft's page finds under Users and which may sit under External collaboration in your version. See [Turn guest access in Microsoft Teams on or off](https://learn.microsoft.com/en-us/microsoftteams/set-up-guests).
- Your guest invite settings let you invite guests, and your collaboration restrictions do not block the domain of the addresses: in the [Microsoft Entra admin center](https://entra.microsoft.com), under Entra ID, External Identities, External collaboration settings. See [Configure external collaboration settings for B2B in Microsoft Entra External ID](https://learn.microsoft.com/en-us/entra/external-id/external-collaboration-settings-configure).
- Email one-time passcode is on, which is Microsoft's default, so that a person without a Microsoft account redeems the invitation with a code sent to their address; otherwise Microsoft asks them to create an account. See [Email one-time passcode authentication for B2B guest users](https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode).
- If you changed your cross-tenant access settings, they do not block the guest accounts, and, if they allow only a designated set of applications to guests, they allow Twake Teams Connect, and My Sign-ins where guests register multifactor authentication in your tenant, an application that the admin center does not list and that Microsoft's page adds with Microsoft Graph. See [Cross-tenant access settings](https://learn.microsoft.com/en-us/entra/external-id/cross-tenant-access-settings-b2b-collaboration), updated 2026-12-08, read 2026-12-24.

## 1. Connect the tenant with the connection URL

1. Open the connection URL. The page names the organization, says that your tenant connects as a partner tenant, lists the permissions above and tells what happens next. It is in the language of your browser.
2. Select Continue to Microsoft and sign in as an administrator of your tenant who holds the Cloud Application Administrator or the Application Administrator role: no Teams licence is needed. Microsoft shows the onboarding app's consent page: accept it for your own account alone, and leave the box for your whole organization unticked if Microsoft shows it, since the session works either way. Where the platform does not set tenants up, which the page tells, you consent on Microsoft's page to the Twake Teams Connect app, for the whole tenant, instead.
3. The platform reads your tenant's name and email domains, adds the Twake Teams Connect app to your tenant, grants it the six permissions above for every account of your tenant, which Microsoft does not show you since the platform grants them itself, invites and assigns the guest accounts of the people whom the organization's allowlist names for your tenant, as [What the session does for the people](#what-the-session-does-for-the-people) tells, requires assignment on the app, and deletes the onboarding app from your tenant. It keeps no token. Where the platform does not set tenants up, you sign in once more, with the same account, and that sign-in only asks to read your profile.
4. The page then says that the tenant is connected and that the organization's bridge is restarting with it, which takes a few seconds, what the platform did, and what is left to do in your tenant: the next step, and the script's app id.

If you decline the onboarding app, on Microsoft's page or with Connect without the setup, you connect the tenant as it was done before: the page sends you to Microsoft, where you consent to the app for the whole tenant, as an administrator who may, as the table says, and you sign in once more with the same account, so that the platform reads your tenant's name and email domains. You then do the next step by hand, or with the script. If a step of the session fails, the page says which: if the app or its permissions could not be given, consent to the app on Microsoft's page as above; if the onboarding app could not be deleted, delete the enterprise application named Twake Teams Connect onboarding yourself, in the Microsoft Entra admin center, under Enterprise apps.

If your tenant already uses the app for another organization and requires assignment, the second sign-in must be that of a Global Administrator or of an account assigned to the app: Microsoft lets a Global Administrator sign in to an app whatever its assignment setting. See [Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties).

Open the connection URL and go through every page in one browser, from start to end: the platform ties each step to the browser that started it, so that an answer of Microsoft that reaches another browser is refused, with a page that says to open the URL again, in one browser. The URL stays valid.

If something goes wrong, the page says why, usually that you open the URL again. If it says that the URL was used, expired or revoked, ask the organization's administrator for a new one. The organization's administrator sees the reason of your last attempt in Twake Pro.

Consent alone lets every account of your tenant use the app: "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted" ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)). Do the next step now.

### What the session does for the people

For each person whom the organization's allowlist names for your tenant, the session looks for the accounts of your tenant that carry their address, as their mail or as their user principal name, and then:

- Where one account carries it, the session uses it as it is, whether it is a guest account or a member's, and records that it did not make it, so that the platform never offers to delete it.
- Where several accounts carry it, the session does not choose between them: the page names the person.
- Where none does and the address is in one of your tenant's own domains, the session invites nobody, since a guest account is for an address outside them: the page names the person, and you fix the address in the allowlist, or the account in your tenant, then assign the account yourself.
- Where none does and the address is one that Microsoft does not accept for a guest account, which a plus sign makes, the session invites nobody for it and invites the others: the page names the person, and you fix the address in the allowlist.
- Where none does and the address is outside your domains, the session invites a guest account at that address, under the person's name in the organization's directory, or under no name where the directory does not list the person or does not answer, which Microsoft then fills with the address. It sends no invitation email, and it adds the account to no team: it makes no team at all.

The session then assigns the app to each of these accounts, and requires assignment on the app. Microsoft may take a few seconds to see an account that was just invited: the session waits for it, up to a minute. The page counts the guest accounts invited and the accounts assigned.

If Microsoft refuses an invitation, the session stops inviting, since the next invitation would meet the same refusal, assigns the accounts it has, and the page names the setting of your tenant that Microsoft's answer points to:

- The guest invite settings decide who may invite guests: in the [Microsoft Entra admin center](https://entra.microsoft.com), under Entra ID, External Identities, External collaboration settings. They must allow the account that you signed in with, or this account must hold the Guest Inviter or the User Administrator role.
- The cross-tenant access settings must allow B2B collaboration with the organization of the person, and that organization's administrator must allow it too.
- Where Microsoft's answer names no setting, the page lists the three that usually refuse an invitation: those two, and the collaboration restrictions, which allow or deny invitations to domains.

A change of these settings can take 15 to 60 minutes to apply ([Troubleshoot B2B issues in Microsoft Entra External ID](https://learn.microsoft.com/en-us/entra/external-id/troubleshoot), updated 2026-12-08, read 2026-12-25). The page then keeps the invitations to you, with the people it left. A person added to the allowlist after your session is invited by an update session: see [When the organization sends you an update URL](#when-the-organization-sends-you-an-update-url). For a tenant that the platform did not set up, do the same for them, as step 2 tells.

## 2. Create the guest accounts and limit the app

The session of step 1 does this step for the people whom the allowlist names for your tenant. Do it yourself for the people that the page leaves, for each person added to the allowlist later where the organization sends you no update URL, and for a tenant that you connected without the session.

This step does three things: invite each person as a guest account, require assignment on the app, and assign the guest accounts to it. A script does all of them in one command, and you can also do them by hand.

### The script

[setup-partner-tenant.ps1](https://github.com/linagora/twake-teams-connect/blob/main/scripts/setup-partner-tenant.ps1) does them in this order: it requires assignment on the app, which it creates in your tenant if it is not there yet; it consents for the six permissions, the missing ones only; then, for each person of your list, it invites them as a guest account under their name unless an account carries their address already, and assigns it to the app. It reads your tenant first and makes only the changes still to make, so a second run changes nothing that is done, and it never removes a permission or an assignment.

What you need:

- PowerShell 7, and the Microsoft Graph module the script uses, installed for you alone: `Install-Module Microsoft.Graph.Authentication -Scope CurrentUser` ([Install the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/installation)). On Windows, unblock the file you downloaded with `Unblock-File` ([about_Execution_Policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies)).
- A CSV file in UTF-8 with the columns Name and Email, one person per line, with commas or semicolons between the columns: a spreadsheet set to French saves semicolons.

  ```csv
  Name,Email
  Alice Martin,alice.martin@example.com
  ```

- The app's ID, which the page of step 1 and the organization's administrator give you.

Run it first as a dry run, which signs in to read only, lists every change and makes none, then without `-WhatIf`:

```powershell
./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv -WhatIf
./setup-partner-tenant.ps1 -AppId <app id> -InternalUsers internal-users.csv
```

Four more options exist: `-TenantId`, when your account can sign in to several tenants; `-UseDeviceCode`, which signs in with a code to type in a browser elsewhere, for a shell that can open no browser, such as Azure Cloud Shell, and which a tenant under Microsoft's security defaults refuses, since "authentication requests that use device code flow are blocked" ([Security defaults in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults), updated 2026-10-16, read 2026-12-24); and `-Files` and `-Photos`, which add the optional permissions, [below](#optional-files-and-photos).

The script signs in with Microsoft's own sign-in, through the app Microsoft Graph Command Line Tools. The first time, it asks you to consent to the permissions it needs, which typically takes a Privileged Role Administrator ([Get started with the Microsoft Graph PowerShell SDK](https://learn.microsoft.com/en-us/powershell/microsoftgraph/get-started)). A dry run asks for one only, Directory.Read.All, which reads your tenant, the app, its consent and assignments and the accounts. A real run asks for four more:

- User.Invite.All, to invite the guest accounts;
- Application.ReadWrite.All, to create the app in your tenant and require assignment;
- DelegatedPermissionGrant.ReadWrite.All, to consent for the tenant;
- AppRoleAssignment.ReadWrite.All, to assign the guest accounts.

That consent stays after the run. You can review it in the Microsoft Entra admin center, under Enterprise apps, All applications, Microsoft Graph Command Line Tools, Permissions. The dry run is your review of what the script does: Microsoft warns that "Permissions granted programmatically aren't subject to review or confirmation. They take effect immediately" ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)).

Good to know:

- Microsoft Graph can take a little while to find an account that the script has just invited: the script tries again for up to a minute. If a change still fails, the script stops and prints Graph's answer, and you run it again: it makes only the changes still to make.
- It stops at an address in one of your tenant's own domains, since a guest account is for an address outside them. Microsoft Graph also refused to invite an address with a plus sign in it, with the answer "The Primary SMTP Address is an invalid value": use another address for the person.
- Its last lines, which are written for the person who runs the bridge, give your tenant's ID, name and email domains and the addresses it handled. Twake Pro already has your tenant's name and email domains once you have consented through the connection URL, so there is nothing to copy from them: keep them in case the organization's administrator asks.

### By hand

Do these three steps in this order, so that no other account of your tenant can use the app while you work.

1. **Require assignment.** In the [Microsoft Entra admin center](https://entra.microsoft.com), browse to Entra ID, Enterprise apps, All applications, and open Twake Teams Connect. Under Properties, set Assignment required? to Yes and save ([Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties)).
2. **Invite each person.** Under Entra ID, then Users, select New user, then Invite external user. Enter the address the organization gave and the person's name, then select Review + invite and Invite. Microsoft sends the invitation by email ([Add and manage B2B collaboration users in the Microsoft Entra admin center](https://learn.microsoft.com/en-us/entra/external-id/add-users-administrator)). Avoid an address with a plus sign in it: Microsoft Graph refused one when the script invited it.
3. **Assign each guest account to the app.** In Twake Teams Connect, under Users and groups, select Add user/group, pick the guest accounts and confirm with Select, then select Assign ([Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal)). You can assign a group instead, which needs Microsoft Entra ID P1 or P2. If Microsoft refuses an assignment right after an invitation, try again a minute later.

### Optional: files and photos

With the script, add `-Files` for Files.Read.All and `-Photos` for User.ReadBasic.All to a run: it adds the missing consent and changes nothing else. Without the script, ask the organization's administrator: LINAGORA tells how to give them for your tenant. Microsoft warns that granting tenant-wide admin consent "may revoke permissions that have already been granted tenant-wide for that application": if you consent again later, through a new connection URL, give the optional ones again.

## When the organization sends you an update URL

Where the platform set your tenant up, the organization's administrator may send you another URL later, an update URL, once they added people to the organization's allowlist, took people off it, or changed a person's address. It lets you apply the changes waiting in your tenant: the guest accounts of the people added since your tenant was set up, and the accounts of the people who left it.

1. Open the update URL. Its page lists the people whom the session sets up, and the accounts whose assignment it removes, by email address, says why Microsoft asks for your consent again, and lists the permissions that this session asks for, which are the ones its changes need and no more: the right to invite guest accounts only where a person waits, and the right to grant the app its permissions only where your tenant's last session did not make the grant. Where your tenant holds guest accounts that the platform made for people who left, it also lists them in a box that you tick or not, as [the section below](#deleting-the-guest-accounts-of-the-people-who-left) says, and asks for the right to delete them only if you tick it. It works once and until the date it shows, as a connection URL does, and you go through its pages in one browser, from start to end.
2. Select Continue to Microsoft and sign in with an account of your tenant that holds the Cloud Application Administrator or the Application Administrator role, and, where your tenant restricts who may invite guests, the Guest Inviter or the User Administrator role as well, as the table above says. Microsoft shows the onboarding app's consent page again, because each session deletes that app from your tenant when it ends, so that nothing of it stays there: accept it for your own account alone. An account of another tenant is refused, and nothing changes, in either tenant.
3. The session does for each person what [the first session did](#what-the-session-does-for-the-people): it uses the account that carries their address, invites a guest account where none does and the address allows it, assigns the app to the account, requires assignment where it is not required yet, deletes the onboarding app from your tenant and keeps no token. Once the people added are assigned, it removes the assignment of the accounts of the people who left, and of the earlier address of a person whose address changed where the account at the new address is assigned, so that they no longer open the bridge. It leaves the guest accounts themselves in your tenant unless you ticked the box that [deletes them](#deleting-the-guest-accounts-of-the-people-who-left), and you may delete them yourself. It keeps an account assigned where it has a reason to, which the page that follows tells you, and the next session tries again. That page says what was done and what is left, as it did for your first session.

If a setup of your tenant is running already, the page says so: nothing changed, and the URL still works. Open it again once the other setup ended. If the page says that there is nothing to update, your tenant is no longer one that the platform sets up: ask the organization's administrator. Where your tenant was set up by hand, or with the script, the organization sends you no update URL: invite and assign the people added later as step 2 says.

## Deleting the guest accounts of the people who left

An update session removes the assignment of the accounts of the people who left, and leaves the guest accounts themselves in your tenant. Where your tenant holds guest accounts that the platform made for people whom the organization's allowlist no longer names for your tenant at their addresses, the update URL's page lists them by email address, under Guest accounts of the people who left, with a box: Also delete these guest accounts in this session. The Continue to Microsoft button sends the box with it. The box is unticked.

- **Nothing is deleted unless you tick the box.** Left unticked, the session deletes nothing and does not ask Microsoft for the right to delete. The page of the next update URL offers the accounts again.
- **Only the accounts that the page listed, and only those still eligible.** The session deletes the accounts that the page listed when you ticked the box, and none that came after: the account of a person who left meanwhile only loses its assignment, and the page of the next update URL offers its deletion. Just before each deletion, the session reads the allowlist and its records again, and keeps the account where an entry names its address again, where the platform did not make the account (a guest account that your tenant had before the setup, or the account of a member: the box never lists these), where its assignment is not removed, or where another organization's bridge of the platform still names the account in your tenant. The page that follows the session counts the accounts deleted and the accounts kept, and names none of them. If the accounts that the platform finds when you tick the box are not those that the page listed, nothing starts: the page comes back with a sentence above the list, or, where no account is left to delete, a sentence that says so, and you read it again before you tick.
- **What a deletion costs the person.** Microsoft Teams then shows "Unknown User" instead of their name in past chats, for good. Microsoft's page [User appears as Unknown User in Teams](https://learn.microsoft.com/en-us/troubleshoot/microsoftteams/contacts/unknown-user-teams) (updated 2025-06-25, read 2026-12-24) says "If a user account is deleted from your organization, the display name will permanently appear as Unknown User" and does not name guest accounts, so that the case of a guest account is what the platform expects, not a sentence of Microsoft's. The person also loses any other access that your tenant gave the account, such as to teams and files. Microsoft keeps a deleted account for 30 days, during which your tenant can restore it: "After you delete a user, the account remains in a suspended state for 30 days" ([Restore a deleted user](https://learn.microsoft.com/en-us/entra/fundamentals/users-restore), updated 2026-06-18, read 2026-12-22). The platform forgets an account that it deleted: a person whom the allowlist names again is invited as a new person. What Microsoft answers to an invitation at the address of an account deleted less than 30 days ago has not been read: the platform expects a new account, as for an address it never saw.
- **The roles and the permission.** Deleting a user takes the User Administrator or the Privileged Authentication Administrator role, besides the roles of the session: "The calling user must be assigned at least one of the following Microsoft Entra roles: User Administrator, Privileged Authentication Administrator" ([Delete a user](https://learn.microsoft.com/en-us/graph/api/user-delete), updated 2025-07-23, read 2026-12-25). A Global Administrator holds every role. If you tick the box, the session also asks Microsoft for the `User.DeleteRestore.All` permission, which its consent page shows. The page of Delete a user names `User.ReadWrite.All` alone, and a test run showed on 2026-12-23 that `User.DeleteRestore.All` is enough to delete a guest account.
- **If Microsoft refuses.** The step Delete the guest accounts of the people who left is left, with those two roles, and the page gives an update URL that finishes it, as [the section below](#if-the-session-leaves-a-step-the-roles-and-the-update-url-that-finishes-it) says. The accounts deleted before the refusal stay deleted, and are counted. You may also delete the accounts yourself, in the Microsoft Entra admin center, under Users.
- **A guest account that became a member's.** A tenant admin may have turned a guest account that the setup made into a member's account since. The session cannot tell: Microsoft's permissions reference (updated 2026-12-24, read 2026-12-25) says that `User.ReadBasic.All` reads "display name, first and last name, email address and photo", and `userType` is not among them. Read the addresses on the page before you tick the box.

## If the session leaves a step: the roles, and the update URL that finishes it

A step that Microsoft refuses is left, and the page of the session names the roles that let an account make it: one is enough. Microsoft refuses a step this way when your account holds none of these roles, but a setting of your tenant can produce the same refusal, and the page does not tell the two apart. The session makes every other step that does not depend on it, so that what your roles allow is done at once. The tenant is then incomplete, and the organization's administrator sees the steps left in Twake Pro.

| The step left | Add one of these roles to your account |
| --- | --- |
| Add the app, require assignment, delete the onboarding app | Cloud Application Administrator or Application Administrator |
| Grant the app its permissions | Privileged Role Administrator, Cloud Application Administrator or Application Administrator |
| Assign the accounts | Cloud Application Administrator, Application Administrator or User Administrator |
| Delete the guest accounts of the people who left, where you ticked the box | User Administrator or Privileged Authentication Administrator ([Delete a user](https://learn.microsoft.com/en-us/graph/api/user-delete), updated 2025-07-23, read 2026-12-25) |
| Invite the guest accounts | Guest Inviter or User Administrator, where your tenant lets only users of specific admin roles invite guests |

The page also gives an update URL. To finish, make sure that your account holds one of the roles, then open it: it works once, until the date the page shows, and its session makes the steps left and no other. It needs an account that can consent to the onboarding app, as step 1 says, and the Guest Inviter and the User Administrator roles alone cannot: sign in with an account that holds one of them and the Cloud Application Administrator or the Application Administrator role. A Global Administrator holds every role, and any administrator of your tenant who holds one of the roles of the step and one of those two roles may open the URL in your place. If you lost the URL, or it expired, ask the organization's administrator for another, or make the steps left by hand, as step 2 says.

A step may name no role. Where Microsoft did not answer, the update URL finishes the setup once it does. Where your tenant's cross-tenant access settings refuse the invitations, or a person's address is one that no guest account can take, the page says so and names no role: fix the setting or the address, then open the URL.

## What each invited person receives and does

The session invites its guest accounts without Microsoft's email, so their people receive none and start at step 5. A guest account that you invite with the script or by hand gets Microsoft's email: tell its person to expect an invitation, since the email starts with a phishing warning, and Microsoft advises to let partners know in advance ([B2B invitation email layout and language settings](https://learn.microsoft.com/en-us/entra/external-id/invitation-email-elements)).

1. The person receives an email from Microsoft Invitations on behalf of your tenant's primary domain, with a subject that names the inviter and that domain, such as "Megan Bowen invited you to collaborate with Contoso". If it does not arrive, they look in their spam folder. If they lose it, you can resend it: under Users, open the guest account, and select Resend invitation while its invitation state is Pending acceptance. An invitation does not expire. The person need not accept it: the sign-in URL that the bridge bot sends them, in step 5, redeems the invitation too.
2. Whichever way they redeem the invitation, Microsoft asks them to sign in. If their address already has a Microsoft account, work, school or personal, they sign in with it. Otherwise, Microsoft sends a one-time passcode to the address, which they type on the page: the address must be able to receive mail ([B2B collaboration invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience), updated 2026-04-22, read 2026-12-24).
3. They review your organization's privacy statement, on a page called Review permissions, and accept it. On 2026-12-24 a trial tenant showed that page as "Permissions requested by" its organization, with "By accepting, you allow this organization to: Receive your profile data; Collect and log your activity; Use your profile data and activity data". Microsoft says that accepting shares "your name, photo, and email address, as well as directory identifiers" (the page above). That page appears at a first sign-in only. If your tenant gives no privacy statement, the page says that your organization has not provided links to its terms: you can add your statement's link under Entra ID, Overview, Properties, as at least a Billing Administrator ([Add your organization's privacy information to Microsoft Entra](https://learn.microsoft.com/en-us/entra/fundamentals/properties-area)).
4. If they redeemed the invitation from the email, they land on the My Apps page of your tenant, `https://myapps.microsoft.com/?tenantid=<your tenant ID>`, and there is nothing to do there.
5. In Twake Chat, the bridge bot sends them a sign-in URL for your tenant. They open it and sign in once, which links the guest account: if the invitation is still pending, this sign-in redeems it, with steps 2 and 3 on Microsoft's pages, and the person lands on the bridge's page that says the account is linked, not on My Apps. The organization's administrator tells them.

## How your people find a guest account

Once the guest accounts exist, tell your people so: whoever wants to chat with an internal user searches for their guest account in Microsoft Teams. The session invites each guest account under the person's name in the organization's directory, which Teams may not show for a guest whose address belongs to a Microsoft tenant, so the address is what finds it.

Your people who want to chat with an internal user search for their guest account in Microsoft Teams. Tell them to search by the guest account's email address, the one you invited, and to pick the entry marked Guest. They must not pick the entry Search the address externally, which Teams shows below it. Microsoft's pages do not describe that entry. It looks like Teams' search for external access, the other way to chat with people of other organizations, which does not use guest accounts: "Guest accounts aren't used as part of external chat and meetings" ([IT Admins - Overview of external collaboration options in Microsoft 365](https://learn.microsoft.com/en-us/microsoft-365/enterprise/external-guest-access), updated 2026-12-15, read 2026-12-24). The bridge reads the chats of the guest accounts only. A search by name may find nothing: on 2026-12-24, in a Microsoft 365 trial tenant, Teams showed a guest account whose address belongs to a Microsoft tenant under the name of the person's own account, and a search by the name given at the invitation found nothing for it, before any chat with that guest account.

## Multifactor authentication

Microsoft's sign-in, multifactor authentication and Conditional Access rules stay in force, and Microsoft decides who registers a method:

- **Administrators.** Microsoft may ask you to install Microsoft Authenticator and register it when you sign in, to consent or to run the script. On 2026-12-24, in a Microsoft 365 trial tenant under security defaults, it asked two administrator accounts and a member to, and no guest account.
- **Guest accounts under security defaults.** Microsoft says that B2B guest users "are treated the same as your organization's users" ([Security defaults in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults), updated 2026-10-16, read 2026-12-24): no guest account was asked in the trial tenant of 2026-12-24, and a guest account of your tenant may be.
- **Guest accounts under Conditional Access.** If a Conditional Access policy requires multifactor authentication for guests, each internal user registers a method at their first sign-in to your tenant: "Generally, a B2B collaboration user accessing a resource is then required to set up their Microsoft Entra multifactor authentication with the resource tenant" ([Authentication and Conditional Access for B2B users](https://learn.microsoft.com/en-us/entra/external-id/authentication-conditional-access), updated 2026-03-27, read 2026-12-24). You can spare them that, for an address that belongs to a Microsoft Entra tenant, by trusting the multifactor authentication of the organization's tenant: sign in to the [Microsoft Entra admin center](https://entra.microsoft.com) as at least a Security Administrator, browse to Entra ID, External Identities, Cross-tenant access settings, Organizational settings, add their organization if it is not listed, select its Inbound access link, then Trust settings, choose Customize settings, tick Trust multifactor authentication from Microsoft Entra tenants and select Save ([Cross-tenant access settings](https://learn.microsoft.com/en-us/entra/external-id/cross-tenant-access-settings-b2b-collaboration), updated 2026-12-08, read 2026-12-24). That trust does not seem to cover a guest who signs in with a one-time passcode: "For non-Microsoft Entra ID external users, the resource tenant is always responsible for MFA" (Authentication and Conditional Access, same date), which adds, for these users: "For email one-time passcode, SAML/WS-Fed, and Google federation users, use the MFA grant control to require MFA".

## If Microsoft Teams refuses a guest account

If Microsoft Teams ever refuses a guest account, add it to a team by hand: a team owner selects More team options, then Add member ([Add guests to a team in Microsoft Teams](https://support.microsoft.com/en-us/office/add-guests-to-a-team-in-microsoft-teams-fccb4fa6-f864-4508-bdde-256e7384a14f)). Use a team made for these guests, not one that holds your own channels and files, which a guest can open ([Guest access in Microsoft Teams](https://learn.microsoft.com/en-us/microsoftteams/guest-access)).

## Ending access

- To end one person's link, disable their guest account in the Microsoft Entra admin center: under Users, open the account and turn off Account enabled ([How to create, invite, and delete users](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-create-delete-users)). The next time the bridge refreshes the link, which it does for each message and at least every 45 minutes, Microsoft refuses it and the link breaks. Enabling the account again lets the person link again.
- Revoking a guest account's sign-in sessions does not end its link: Microsoft documents that "Refresh tokens are not revoked for B2B users in their resource tenant" ([Refresh tokens in the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens)). Disable the account instead.
- The organization's administrator can remove a person from the allowlist, untick your tenant in their entry, or disconnect your tenant in Twake Pro, which ends the links made in your tenant.
- You can take your consent back. Disconnecting the tenant in Twake Pro does not remove it. In the Microsoft Entra admin center, under Enterprise apps, open Twake Teams Connect, then Permissions, then the Admin consent tab. For each permission, select the three dots, then Revoke permission. You need to be a Cloud Application Administrator or an Application Administrator ([Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions)).

## About this page

The Microsoft pages linked here were last read on 2026-12-22, but those that the text cites with a later date. Microsoft renames the menus of its admin centers from time to time: where a step does not match what you see, the linked page says where the setting is now. This page changes in the same change as the process it describes.
