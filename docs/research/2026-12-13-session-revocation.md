# What a revocation of a guest account's sessions does to its refresh tokens

In the run of T05 on 2026-12-13, the test tenant's admin revoked the sign-in sessions of the internal user's guest account in Microsoft Entra, and the link's refreshes still succeeded about three and six minutes later; disabling the account broke the link at its next refresh (#146, #148). This note holds what Microsoft's documentation says of such a revocation, read on 2026-12-13 for #148. `docs/test-report.md` holds the run that checks it.

## How to read this note

- The page date is the page's `updated_at` meta, as in `docs/feasibility.md`. The quotations come from the page text read through a fetch tool on 2026-12-13; they were not checked by script against saved pages.
- INFERENCE marks a conclusion no source states. "Not found" says which pages were read, and is no proof of absence.
- The guest account of the runs signs in with an email one-time passcode (`docs/feasibility.md`, §8.5). The bridge redeems a link's refresh token as a confidential client, with its client secret (`src/product/graph/client.ts`); the script of run I8 redeemed its own as a public client, signed in through the device code flow (§8.5).

## 1. A revocation invalidates refresh tokens, perhaps after a few minutes

- Graph's `revokeSignInSessions` "Invalidates all the refresh tokens issued to applications for a user"; an application that redeems one "will get an error", and "there might be a small delay of a few minutes before tokens are revoked" [S1].
- The refresh tokens page's table of what revokes a token gives "Admin revokes all refresh tokens for a user" as revoking every kind of token, the confidential client's and the public client's, with a password or without; of the admin center's button it says "This action revokes all refresh tokens, including tokens issued through non-password authentication" [S3].
- A revoked grant is told by its time: `AADSTS50173` reads "The provided grant has expired due to it being revoked" and "The grant was issued on '{authTime}' and the TokensValidFrom date (before which tokens are not valid) for this user is '{validDate}'" [S6]. INFERENCE: a refresh token that replaced one issued before the revocation would be refused too, if it carries the first sign-in's time; no page read says that it does.
- An access token issued before stays valid: "For applications using access tokens, the user loses access when the access token expires", and "By default, access tokens issued by Microsoft Entra ID last for 1 hour" [S2].
- Continuous access evaluation counts "Administrator explicitly revokes all refresh tokens for a user" among its critical events, with a "latency of up to 15 minutes" [S4]; the page names Exchange Online, Teams and SharePoint Online as the services that act on these events, Graph's change notifications not among them, and "CAE doesn't support Guest user accounts" [S4]. The bridge declares no client capability for claims challenges (`docs/decisions.md`, 2026-12-13, "Graph's 401 on a call is SIGN_IN_REQUIRED, a claims challenge included").

## 2. Not for a guest's tokens in the tenant that invited it

- "Refresh tokens are not revoked for B2B users in their resource tenant. The token needs to be revoked in the home tenant." [S3]
- "This API doesn't revoke sign-in sessions for external users, because external users sign in through their home tenant." [S1]
- [S2] says nothing of guests: not found.
- The one-time passcode page calls it "a way to authenticate B2B collaboration users when they can't be authenticated through other means" [S5]: the guest of the runs is a B2B user in Microsoft's words. Which tenant is the home tenant of such a guest, who has no account in a Microsoft Entra tenant of its own, is not found in the six pages, and [S3]'s table of lifetimes lists the one-time passcode apart from the Microsoft Entra B2B guest.
- INFERENCE: the runs of T05 and of 15:23 on 2026-12-13 fit these sentences. In the second, the first refresh after the revocation, 25 minutes after it, longer than the delays the pages state, redeemed the refresh token issued before it, and the refreshes went on for 115 minutes, each with the token the previous one issued (#148).

## 3. What else ends a refresh token

- The table [S3] lists password changes, password resets, the user's own revocation, the admin's revocation and single sign-out. A disabled account is not in it. The access revocation page pairs disabling the account with revoking its sessions: "After admins take the above steps, the user can't gain new tokens for any application tied to Microsoft Entra ID" [S2].
- `AADSTS50057` reads "UserDisabled - The user account is disabled." [S6]. The code the bridge met when the guest account was disabled, `500571`, is not listed in [S6].
- Lifetimes [S3]: 90 days for a member and for a Microsoft Entra B2B guest with a public client, but "Email one-time passcode authentication | 24 hours | 24 hours | 24 hours" for every client type. "Refresh tokens replace themselves with a fresh token upon every use"; whether the new token's lifetime starts again is not found, except for a single-page application, whose "Additional refresh tokens acquired using the initial refresh token carry over that expiration time". The one-time passcode page says "User sessions expire after 24 hours" and nothing of refresh tokens [S5].
- INFERENCE: in run I8, the test application's refresh token for the guest account, a public client's renewed every 45 minutes, held for 190 hours (`docs/feasibility.md`, §8.5), which a lifetime of 24 hours counted from the first sign-in would have ended; so either each new token's 24 hours start again, or the row does not apply to this sign-in. No page read says which, nor whether the bridge's confidential client meets the same.

## 4. What follows

- For a tenant admin who must cut a link, the gesture a run saw work is to disable the guest account, as the run of T05 did: Entra refused the bridge's next refresh with `invalid_grant`, and the link broke. No page read here says that disabling an account ends its refresh tokens; [S2] pairs it with a revocation. The bridge refreshes a link's access at the latest when it renews the link's subscription, every 45 minutes, so a disabled account's link breaks within that time.
- A revocation of a guest account's sessions in the inviting tenant is documented as not reaching a B2B user's tokens; whether that covers a guest who signs in with an email one-time passcode is not found (§2), and the run of 15:23 on 2026-12-13 saw such a guest's link go on refreshing for 115 minutes after the revocation (`docs/test-report.md`).
- The bridge needs no change for this: a refresh Entra refuses with `invalid_grant` or `interaction_required` breaks the link (#10, `docs/decisions.md`).

## 5. Sources

All read on 2026-12-13 by HTTP GET through a fetch tool.

| Id | Title | URL | Page date |
|---|---|---|---|
| S1 | user: revokeSignInSessions | https://learn.microsoft.com/en-us/graph/api/user-revokesigninsessions | 2025-07-23 |
| S2 | Revoke user access in an emergency in Microsoft Entra ID | https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access | 2026-06-19 |
| S3 | Refresh tokens in the Microsoft identity platform | https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens | 2026-12-10 |
| S4 | Continuous access evaluation in Microsoft Entra | https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-continuous-access-evaluation | 2026-09-22 |
| S5 | Email one-time passcode authentication | https://learn.microsoft.com/en-us/entra/external-id/one-time-passcode | 2026-03-27 |
| S6 | Microsoft Entra authentication & authorization error codes | https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes | 2026-12-05 |
