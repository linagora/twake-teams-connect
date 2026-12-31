# Microsoft Teams in Twake Chat: connecting your home tenant

This page is for the administrator of an organization's own Microsoft 365 tenant, which the integration calls the home tenant. The administrator of the organization that uses Twake Chat sent it to you with a connection URL. It is complete on its own: you need no Twake account, and you install nothing, except the Teams app of the Twake Chat tab if the organization uses it. The whole process, which the organization's administrator follows, is in [the organization admin's guide](README.md). It is also available [in French](../fr/home-tenant.md).

## What this is for

The organization moves its people to Twake Chat. The people who moved, the internal users, keep their text chats with their colleagues who stay on Microsoft Teams, and with partners of other tenants. Two cases are covered, and the organization uses one or both:

- **Case 1, the bridge.** The integration, called the bridge, reads and writes in Microsoft Teams in the name of each internal user who agrees, through the account they already have in your tenant, under a licence that includes Microsoft Teams. Their Microsoft Teams chats show in Twake Chat as rooms. Your people who stay on Microsoft Teams change nothing.
- **Case 2, the Twake Chat tab.** Your people who stay on Microsoft Teams, the Teams colleagues, chat with the internal users from a tab called Twake Chat inside Microsoft Teams, and Microsoft Teams notifies them of new messages in its activity feed. This needs a Teams app that you upload and install, described [at the end of this page](#case-2-the-twake-chat-tabs-teams-app).

For case 1, this page asks you to do two things in your tenant: consent to the app, then limit it to the accounts concerned. Three more consents are optional.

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

Microsoft's sign-in, multifactor authentication and Conditional Access rules stay in force for these accounts. If Microsoft's consent page warns that the app's publisher is not verified, check with the organization's administrator before you go on.

## Before you start

You need:

- the connection URL, which works once and until the date the organization's administrator gave you;
- an account of your tenant with a role that can consent, and, for the next step, one that can manage the app's enterprise application, as the table says;
- the list of the accounts of your tenant that the organization wants to use the bridge: the people who moved to Twake Chat and keep an account in your tenant. The page of the connection URL lists those whom the organization chose with it, by email address; otherwise the organization's administrator gives you the list.

| What you do | The role Microsoft asks for |
| --- | --- |
| The session, and consent for the tenant ([step 1](#1-connect-the-tenant-with-the-connection-url)) | Cloud Application Administrator or Application Administrator for the session. For the consent to the app by hand: Privileged Role Administrator, or, for permissions that are all delegated as these are, Cloud Application Administrator, AI Administrator or Application Administrator. See [Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent). |
| Require assignment ([step 2](#2-limit-the-app-to-the-accounts-concerned)) | Cloud Application Administrator or Application Administrator, or the owner of the enterprise application. See [Configure enterprise application properties](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/add-application-portal-configure). |
| Assign the accounts (step 2) | Cloud Application Administrator, Application Administrator, User Administrator, or the owner of the enterprise application. See [Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal). |

If your tenant deletes Microsoft Teams messages after a time, read first [what becomes of them in Twake Chat](README.md#if-a-tenant-deletes-its-messages-after-a-time).

## 1. Connect the tenant with the connection URL

1. Open the connection URL. The page names the organization, says that your tenant connects as its home tenant, lists the people whom the organization chose for your tenant, by email address, if it chose some, lists the permissions above and tells what happens next. Where the platform sets tenants up, it also offers a box for each of the three optional permissions, unticked, as [step 3](#3-optional-permissions-if-the-organization-wants-them) says. It is in the language of your browser.
2. Select Continue to Microsoft and sign in as an administrator of your tenant who holds the Cloud Application Administrator or the Application Administrator role: no Teams licence is needed. Microsoft shows the onboarding app's consent page: accept it for your own account alone, and leave the box for your whole organization unticked if Microsoft shows it, since the session works either way. Where the platform does not set tenants up, which the page tells, you consent on Microsoft's page to the Twake Teams Connect app, for the whole tenant, instead.
3. The platform reads your tenant's name and email domains, adds the Twake Teams Connect app to your tenant, grants it the six permissions above for every account of your tenant, and the optional ones whose box you ticked, which Microsoft does not show you since the platform grants them itself, assigns the app to the account of each person whom the page listed, found by their email address, unless the organization took the person off its allowlist meanwhile, requires assignment on the app, so that only these accounts can sign in to it, and deletes the onboarding app from your tenant. It keeps no token. Where the platform does not set tenants up, you sign in once more, with the same account, and that sign-in only asks to read your profile.
4. The platform does this after your sign-in, in its own time, and the page that follows shows the steps as they run: it refreshes itself every few seconds, and you may refresh it too. Only your browser can read it, for an hour. Once the steps ended, the page says that the tenant is connected, that the organization's bridge is starting, which takes a few minutes, what the platform did, with the number of accounts it assigned, and the people whom it could not assign. Where the connection URL named no one, it says what comes next: nothing to do before the update URL that the organization sends you, as the next step tells.

If Microsoft's page is titled Need admin approval and lists no permission, the account that you signed in with holds none of the roles that the table names for the session. Select Return to the application without granting consent: nothing changed in your tenant. Then open the URL again, which still works, with an account that holds one of these roles; a role that was just given can take a few minutes to count. The page of an update URL works the same way.

If you decline the onboarding app, on Microsoft's page or with Connect without the setup, you connect the tenant as it was done before: the page sends you to Microsoft, where you consent to the app for the whole tenant, as an administrator who may, as the table says, and you sign in once more with the same account, so that the platform reads your tenant's name and email domains. You then do the next step by hand: where the organization chose people with the URL, the last page lists them again beside the steps. If a step of the session fails, the page says which: if the app or its permissions could not be given, consent to the app on Microsoft's page as above; if the accounts could not be assigned, or the page names people of the allowlist, fix the address in the allowlist or the account, then assign those people as step 2 says; if assignment could not be required, require it as step 2 says; if the onboarding app could not be deleted, delete the enterprise application named Twake Teams Connect onboarding yourself, in the Microsoft Entra admin center, under Enterprise apps. If the platform stopped while it was setting your tenant up, the page says so: do the steps it did not do, as step 2 says, and delete that enterprise application if it is still in your tenant.

If your tenant already uses the app for another organization and requires assignment, the second sign-in must be that of a Global Administrator or of an account assigned to the app: Microsoft lets a Global Administrator sign in to an app whatever its assignment setting. See [Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties).

Microsoft may ask you, when you sign in as an administrator, to install Microsoft Authenticator and register it. That is Microsoft's own multifactor authentication, which your security defaults or your Conditional Access rules decide ([Security defaults in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/fundamentals/security-defaults), updated 2026-10-16, read 2026-12-24): on 2026-12-24, in a Microsoft 365 trial tenant under security defaults, it asked two administrator accounts and a member of the tenant to. The people who link their accounts meet the same rules.

Open the connection URL and go through every page in one browser, from start to end: the platform ties each step to the browser that started it, so that an answer of Microsoft that reaches another browser is refused, with a page that says to open the URL again, in one browser. The URL stays valid.

If something goes wrong, the page says why, usually that you open the URL again. If it says that the URL was used, expired or revoked, ask the organization's administrator for a new one. The organization's administrator sees the reason of your last attempt in Twake Pro.

## 2. Limit the app to the accounts concerned

Where the platform set your tenant up, this step is done for the people whom the page of the connection URL listed: the session required assignment on the app and assigned their accounts. The people whom the organization adds later come with an update URL, whose session assigns their accounts, as [When the organization sends you an update URL](#when-the-organization-sends-you-an-update-url) tells.

Where that page listed no one, wait for the update URL. The session required assignment on the app and assigned it to no one, which its page shows as No one for now, with What comes next below: the organization's administrator now puts the people on the allowlist, then sends you the update URL. Until then, only an account already assigned to the app, or a Global Administrator, can sign in to it.

Do the two steps below yourself for a tenant that the platform did not set up, and assign yourself the accounts of the people whom the page of a session leaves.

Consent alone lets every account of your tenant use the app: "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted" ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)). Do the two steps below now. Both are in the [Microsoft Entra admin center](https://entra.microsoft.com), where you browse to Entra ID, then Enterprise apps, then All applications, and open Twake Teams Connect. If the list does not show it, select the Application Type filter, choose All applications and select Apply: as it opens, the list can leave out an app that a script added ([Quickstart: View enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/view-applications-portal)).

1. **Require assignment.** Open Properties, set Assignment required? to Yes, and save. Users and other applications must then be assigned to the app before they can use it ([Properties of an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/application-properties)).
2. **Assign the accounts concerned, and only them.** Open Users and groups, select Add user/group, pick each account of the list and confirm with Select, then select Assign. You can assign a group instead, which needs Microsoft Entra ID P1 or P2, and Microsoft notes that "The assignment doesn't cascade to nested groups" ([Manage users and groups assignment to an application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal)).

With assignment required, a person who is not assigned cannot sign in to the app, and Microsoft's sign-in refuses them.

The people whom the connection URL named are on the bridge's allowlist already, and the organization's administrator puts the others on it. Each receives, in Twake Chat, a message from the bridge bot with a sign-in URL, which they open once: Microsoft asks them to sign in with their account of your tenant.

## 3. Optional permissions, if the organization wants them

Three more permissions are optional, and without them everything else works:

- **Files.Read.All**, so that the files that people attach in Microsoft Teams chats cross into Twake Chat. Without it, the person in Twake Chat sees the file's name and that it did not cross. Microsoft describes this permission as allowing the app "to read all files the signed-in user can access", which is broader than chats ([Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference)): decide with that in mind.
- **User.ReadBasic.All**, so that the Microsoft Teams people show their profile photos in Twake Chat. Without it they show a letter. Microsoft describes it as allowing the app "to read a basic set of profile properties of other users in your organization on behalf of the signed-in user", which includes display name, first and last name, email address and photo (same page).
- **Chat.ReadWrite**, so that the edits and deletions that people make in Twake Chat reach the Microsoft Teams chat: the bridge edits or deletes in Microsoft Teams a message that its author edits or deletes in Twake Chat. Without it, the message stays as it is in Microsoft Teams, and the bridge bot tells its author in the room. Microsoft describes this permission as allowing the app "to read and write 1 on 1 or group chats threads, on behalf of the signed-in user" (same page): it covers reading and writing in every chat that the linked account can open, so decide with that in mind. The bridge edits and deletes only the messages of the person who makes the change.

Where the platform sets your tenant up, the page of the connection URL, and the page of each update URL, offers a box for each of the three permissions that your tenant has not given yet, under Optional permissions, unticked. Tick a box before you select Continue to Microsoft, and the session grants that permission for every account of your tenant, besides the six: it adds permissions to the app's grant and removes none. A box left unticked adds nothing: you can give the permission later, with an update URL that the organization sends you. A session that gives an optional permission also asks Microsoft for `DelegatedPermissionGrant.ReadWrite.All`, which the onboarding app's consent page lists, and which a first session asks anyway.

Each session reads what the grant holds in your tenant, whether you ticked a box or not, and the page that follows names the optional permissions that it holds and those that it does not. A permission that you gave by hand before is then known, and one that you took back in the Microsoft Entra admin center is offered again by the page of the next update URL.

- **Files** cross from then on: the bridge asks for the access each time a message attaches a file, and it needs no restart.
- **Photos** can take up to a day to appear. The bridge could not read a person's photo before the permission, so that it showed a letter, and it tries again for each person once a day.
- **Edits and deletions** cross from the next change that a person makes in Twake Chat: the bridge asks for the access each time, and it needs no restart. An edit replaces the whole text of the message in Microsoft Teams with what the person wrote, so that the mentions and the formatting of a message written in Microsoft Teams are lost, and the caption of a file cannot be edited. When a change does not cross, the bridge bot tells its author. A room that opened before the permission keeps saying, in its first message, that the edits and deletions made in Twake Chat do not cross; the first message of a room that opens after it no longer says so.

The app is the same for every organization that connects your tenant, so that its grant, and the permissions you give, serve the bridges of all of them. An organization's page learns what the grant holds at its own next session: until then it may offer a box that is already given, and ticking it changes nothing. The same holds after a session that stopped between writing the grant and noting it: the next session reads the grant again.

If Microsoft refuses the grant in a session where you ticked a box, because your account holds none of the roles that the page names, the step Grant the app its permissions is left, nothing is noted as given, and the update URL that the page gives finishes it and offers the box again.

Where the platform does not set your tenant up, or you declined the onboarding app, there is no box: tell the organization's administrator, and LINAGORA tells how to give the permissions for your tenant. Microsoft warns that granting tenant-wide admin consent by hand "may revoke permissions that have already been granted tenant-wide for that application": if you consent again that way later, through a new connection URL, give the optional ones again. A session never does: it adds permissions to the grant and removes none.

## When the organization sends you an update URL

Where the platform set your tenant up, the organization's administrator sends you an update URL each time people join or leave the organization's allowlist for your tenant, and a first one soon after the connection where the connection URL named no one. It lets you apply the changes waiting in your tenant: the accounts of the people added since your tenant was set up, and the accounts of the people who left it.

1. Open the update URL. Its page lists the people whose accounts the session assigns to the Twake Teams Connect app, and the accounts whose assignment it removes, by email address, says why Microsoft asks for your consent again, and lists the permissions that this session asks for, which are the ones its changes need and no more, and offers a box for each optional permission that your tenant has not given yet, as [step 3](#3-optional-permissions-if-the-organization-wants-them) says. It works once and until the date it shows, as a connection URL does, and you go through its pages in one browser, from start to end.
2. Select Continue to Microsoft and sign in with an account of your tenant that holds the Cloud Application Administrator or the Application Administrator role. Microsoft shows the onboarding app's consent page again, because each session deletes that app from your tenant when it ends, so that nothing of it stays there: accept it for your own account alone. An account of another tenant is refused, and nothing changes, in either tenant.
3. The session finds the account of each person at their email address, assigns the app to it, requires assignment where it is not required yet, grants the optional permissions whose box you ticked, deletes the onboarding app from your tenant and keeps no token. Once the people added are assigned, it removes the assignment of the accounts of the people who left, so that they no longer open the bridge, and leaves the accounts themselves as they are. It keeps an account assigned where the person's account at a new address is not assigned yet, or where it has another reason to, which the page that follows tells you, and the next session tries again. That page says what was done and what is left, as it did for your first session.

If a setup of your tenant is running already, the page says so: nothing changed, and the URL still works. Open it again once the other setup ended. If the page says that there is nothing to update, your tenant is no longer one that the platform sets up: ask the organization's administrator. Where your tenant was set up by hand, the organization sends you no update URL: assign the accounts of the people added later as the steps above say.

## If the session leaves a step: the roles, and the update URL that finishes it

A step that Microsoft refuses is left, and the page of the session names the roles that let an account make it: one is enough. Microsoft refuses a step this way when your account holds none of these roles, but a setting of your tenant can produce the same refusal, and the page does not tell the two apart. The session makes every other step that does not depend on it, so that what your roles allow is done at once. The tenant is then incomplete, and the organization's administrator sees the steps left in Twake Pro.

| The step left | Add one of these roles to your account |
| --- | --- |
| Add the app, require assignment, delete the onboarding app | Cloud Application Administrator or Application Administrator |
| Grant the app its permissions | Privileged Role Administrator, Cloud Application Administrator or Application Administrator |
| Assign the accounts | Cloud Application Administrator, Application Administrator or User Administrator |

The page also gives an update URL. To finish, do these three things in order: a session opened before Microsoft applies the role stops at the same step.

1. Add one of the roles to the account that you signed in with. A Privileged Role Administrator or a Global Administrator can: in the Microsoft Entra admin center, under Users, open the account, then Assigned roles ([Manage Microsoft Entra user roles](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-assign-roles-to-users), updated 2026-06-20, read 2026-12-26).
2. Wait a few minutes.
3. Open the update URL, and sign in with the same account. It works once, until the date the page shows, and its session makes the steps left and no other.

A Global Administrator holds every role, and any administrator of your tenant who holds one of the roles and the Cloud Application Administrator or the Application Administrator role may open the URL in your place. If you lost the URL, or it expired, ask the organization's administrator for another, or make the steps left by hand, as the steps above say. Where Microsoft did not answer, the update URL finishes the setup once it does.

## Case 2: the Twake Chat tab's Teams app

Do this part only if the organization uses the Twake Chat tab for its Teams colleagues. The tab needs the organization's Twake Chat to let Microsoft Teams show it, and a service that sends the activity notifications: LINAGORA does its part, so ask LINAGORA whether your organization is ready for the tab before you start. You do the Microsoft part, once, in four steps. The app you register in the first one is not Twake Teams Connect: it is the Teams app's own app, registered in your tenant for your tenant alone.

### 1. Register the app in Microsoft Entra

In the Microsoft Entra admin center, as an Application Developer at least ([Register an application in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)):

1. Browse to Entra ID, then App registrations, and select New registration. Name it, for example, Twake Chat tab. Under Supported account types, choose Single tenant only, which some Microsoft pages call Accounts in this organizational directory only. Leave Redirect URI empty: a tab's single sign-on needs none ([Configure your tab app in Microsoft Entra ID](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad)). Select Register, and note the Application (client) ID.
2. Under API permissions, remove the User.Read permission that a new registration gets: this app has no Microsoft Graph permission.
3. Under Manage, then Manifest, set requestedAccessTokenVersion to 2 and save. In the Microsoft Graph manifest that the admin center shows now, the property is under api. Do it before anyone uses the app: Microsoft Teams keeps giving a token it already holds until that token expires.
4. Under Manage, then Expose an API, set the Application ID URI to `api://<domain>/<client ID>`, where the domain is the one the Twake Chat tab is served from, which is your organization's Twake Chat address without `https://`, in lowercase (if in doubt, ask LINAGORA for the exact value), and the client ID is the one you noted. Then select Add a scope and name it `access_as_user`. Leave Who can consent on its default, Admins only, and fill in the admin consent display name and description, which Microsoft requires ([Configure your tab app in Microsoft Entra ID](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad)). Under Authorized client applications, select Add a client application twice, once for each of these applications, with that scope: `1fec8e78-bce4-4aaf-ab1b-5451cc387264`, which is Microsoft Teams on desktop and mobile, and `5e3ce6c0-2b1f-4285-8d4b-75ee78787346`, which is Microsoft Teams on the web.
5. Under Certificates & secrets, select New client secret, give it a description and an expiry. Copy its Value at once: Microsoft shows it once ([Add and manage application credentials in Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)). A secret lasts 24 months at most, and Microsoft recommends less than 12. The service that sends the activity notifications needs a secret that Microsoft accepts: note its expiry date, and create another secret and give it to LINAGORA before then.

### 2. Get the Teams app's package

The package is one zip file that holds the Teams app: an app named Twake Chat, with a personal tab named Chats that shows your organization's Twake Chat, published by LINAGORA, with its texts in English and in French: each person reads those of the language of their Teams, or the English ones when it is another. At installation it asks for one permission, to send activity notifications to the people it is installed for. A command of the integration writes it from a few settings: the client ID you noted, and the others, LINAGORA's. Ask LINAGORA for the package, or for the settings if you write it yourself, as [the integration's Microsoft 365 setup page](https://github.com/linagora/twake-teams-connect/blob/main/docs/setup-m365.md#its-package) describes.

### 3. Upload it to your organization's catalog

In the [Microsoft Teams admin center](https://admin.teams.microsoft.com), as a Teams Administrator: browse to Teams apps, then Manage apps, select Upload new app, then Upload, and choose the zip. Microsoft says that the uploaded app is available to your users after a few hours ([Manage custom apps in Microsoft Teams admin center](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings)).

Once it is uploaded, note the app's ID that the Teams admin center shows for it in your catalog. It is not the ID written in the package: Microsoft says "This catalog-generated ID differs from the app manifest ID" ([Preinstall apps for your users](https://learn.microsoft.com/en-us/microsoftteams/install-teams-apps)). The links in the activity notifications use it.

### 4. Install it for the Teams colleagues

In the Teams admin center, make sure that your org-wide app settings and your app permission policies allow the app for these people ([Preinstall apps for your users](https://learn.microsoft.com/en-us/microsoftteams/install-teams-apps)). Then install it for them, in one of two ways:

- **With app-centric management:** under Teams apps, then Manage apps, select the app and select Edit installs, or open the app and select Users and groups, then Installs, then Install app. Choose the Teams colleagues, as users or groups, and select Apply.
- **With a setup policy**, in a tenant without app-centric management: under Teams apps, then Setup policies, add the app to Installed apps in a policy assigned to the Teams colleagues. Changes can take a few hours to take effect ([Use setup policies to manage, install and pin agents and apps for users](https://learn.microsoft.com/en-us/microsoftteams/teams-app-setup-policies)).

A person may need to restart Microsoft Teams to see the app. If the app's page asks for consent, only a Global Administrator can give it: on the app's page, under Permissions, select Accept ([Grant and manage consent to Teams app permissions](https://learn.microsoft.com/en-us/microsoftteams/manage-consent-app-permissions)).

### Hand over to LINAGORA

LINAGORA needs three things from your tenant for the service that sends the notifications: the client ID of the Entra app, its client secret, and the app's ID in your catalog. The secret opens your app: LINAGORA tells you how to send it, never by plain email.

### Update the app later

To update, upload a package whose version is higher, from the app's details page with Upload file. The policies that applied to the previous version stay in effect ([Manage custom apps in Microsoft Teams admin center](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings)). The Entra app and its client ID stay the same.

## Ending access

- The organization's administrator can remove a person from the allowlist, untick your tenant in their entry, or disconnect your tenant in Twake Pro. Disconnecting the home tenant ends every link of the organization and stops its bridge.
- A disconnection leaves the app in your tenant, with the consent that you gave: the platform makes no account in a home tenant, and removes none. To remove the app, delete the enterprise application in the Microsoft Entra admin center, under Enterprise apps, as a Cloud Application Administrator, an Application Administrator or the owner of the app ([Delete an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/delete-application-portal), updated 2026-03-03, read 2026-12-25), and only where no other organization's bridge uses it: one LINAGORA app serves every organization of the platform, and the addresses assigned to it, under Users and groups, show who uses it. Look at that list before you delete the app: the assignments are the app's, and this guide expects them to go with it, which no page of Microsoft's says.
- You can end a person's link yourself by disabling their account in the Microsoft Entra admin center: under Users, open the account and turn off Account enabled ([How to create, invite, and delete users](https://learn.microsoft.com/en-us/entra/fundamentals/how-to-create-delete-users)). The next time the bridge refreshes the link, which it does for each message and at least every 45 minutes, Microsoft refuses it and the link breaks. Enabling the account again lets the person link again.
- You can take your consent back. Disconnecting the tenant in Twake Pro does not remove it. In the Microsoft Entra admin center, under Enterprise apps, open Twake Teams Connect, then Permissions, then the Admin consent tab. For each permission, select the three dots, then Revoke permission. You need to be a Cloud Application Administrator or an Application Administrator ([Review permissions granted to enterprise applications](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-application-permissions)).

## About this page

The Microsoft pages linked here were last read on 2026-12-22, but those that the text cites with a later date. Microsoft renames the menus of its admin centers from time to time: where a step does not match what you see, the linked page says where the setting is now. This page changes in the same change as the process it describes.
