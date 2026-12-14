# Microsoft 365 setup

What the sponsor and each tenant admin set up so that internal users can link their Teams accounts (T09), and how to run the TeamsAdapter's contract suite against Graph. Microsoft's pages below were read on 2026-12-05; a date in brackets is the page's own.

## The bridge's app registration

The sponsor registers one app, which every tenant consents to (spec [#1](https://github.com/linagora/twake-teams-connect/issues/1)). In the proof of concept, the test tenant hosts it. In the Microsoft Entra admin center, under App registrations:

1. **New registration**, with "Accounts in any organizational directory" as its supported account types: the app is multi-tenant ([Convert single-tenant app to multitenant](https://learn.microsoft.com/en-us/entra/identity-platform/howto-convert-app-to-be-multi-tenant) [2026-12-05]).
2. **Redirect URI**, platform Web: `${PUBLIC_URL}/signin/callback`, the bridge's sign-in callback, in HTTPS. A contract run against Graph adds `http://localhost/signin/callback`: "The HTTP scheme (http://) is supported only for localhost URIs", and the port of a localhost redirect URI is ignored when Entra matches it ([Redirect URI best practices](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) [2026-12-05]).
3. **Client secret**, under Certificates & secrets: it goes to `MICROSOFT_CLIENT_SECRET`, in the secret manager, and the application (client) ID to `MICROSOFT_CLIENT_ID`.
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

## In each tenant

The tenant admin of the home tenant and of each partner tenant where internal users have a guest account does the same three things.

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

## Run the contract suite against Graph

The contract suite, which CI runs against the simulator, runs against Graph by hand, with three accounts of the test tenant, each assigned to the app: a guest account, a licensed account, and a second licensed account, the writer. The writer plays the Teams user who writes: it opens a 1:1 chat with each of the two others and writes in it, and its chat with the licensed account is the one the guest account must be refused. It is also the partner the two others open a 1:1 with by address: its address, the `mail` Graph lists for it, must be its user principal name, which the two others take it for.

1. Add `http://localhost/signin/callback` to the app registration's redirect URIs.
2. Give the run a receiver at a public HTTPS URL, since Graph validates the URLs of each subscription the run creates. Either:
   - the run's own receiver: pick a free local port for `CONTRACT_RECEIVER_PORT`, and make a public HTTPS URL reach `http://127.0.0.1:<port>` on the machine that runs the suite, through a temporary HTTPS tunnel or a reverse proxy; that URL is `CONTRACT_RECEIVER_URL`;
   - or a receiver of your own at `CONTRACT_RECEIVER_URL`, without `CONTRACT_RECEIVER_PORT`. It answers each validation request posted to `/notifications` and `/lifecycle` with the decoded `validationToken`, as plain text, within 10 seconds (feasibility study, §4.4), and fails the ones posted to `/refusing`.
3. Write the settings in `.env.graph`, at the repository's root, which git ignores. An empty setting is unset:

```sh
# The app registration, as for the bridge.
MICROSOFT_CLIENT_ID=
MICROSOFT_CLIENT_SECRET=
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

4. Run `npm run test:graph`. A sign-in page opens for the writer first, then each time a test needs a sign-in, and the run prints the address to sign in as: sign in there, as that address. Without a browser command, the run prints the page's URL too.
5. Record what the run shows of a guest account: the email address it carries, whether the six permissions sufficed for it (#19), and Graph's answers to its sends (#39). For #39, record too whether creating an existing 1:1 gives it back, and Graph's status and error code for an address that names no one: the test that opens a chat with an unknown address fails if Graph answers anything but `404`, and the warning the run prints says what Graph answered. The roles of a 1:1 a guest account opens were seen in the guest account run: the member `owner`, the guest account `guest` (feasibility study, §8.5, I3 and I5); the run sees those of the 1:1 it gets back.

Each run writes a message in the writer's 1:1 chat with each of the two other accounts, Graph's existing one if there is one, and creates subscriptions that it deletes, or that expire within two hours.
