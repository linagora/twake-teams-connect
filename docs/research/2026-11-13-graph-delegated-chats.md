# Microsoft Graph for delegated Teams chats: send, receive, consent, federation

Read on 2026-11-13. Each fact names its page and the page's last update. "Inference" marks a reading no page states; "not found" marks a fact searched for and missing. This file feeds `docs/feasibility.md` in Lot 0.

## Sending, creating chats, Teams apps

- [Send chatMessage in a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-messages) (2026-05-19): delegated ChatMessage.Send (least privileged), Chat.ReadWrite, Group.ReadWrite.All; the only application permission is Teamwork.Migrate.All, for migration. The page warns: "It's a violation of the terms of use to use Microsoft Teams as a log file."
- [Create chat](https://learn.microsoft.com/en-us/graph/api/chat-post) (2025-12-03): Chat.Create, delegated and application. Example 7, "Create a one-on-one chat with a federated user (outside of own organization)", passes the user's id and tenantId. The only group example (Example 6) uses a guest of the tenant. "Out-of-tenant external users must be assigned with owner role".
- [Teams apps for external users](https://learn.microsoft.com/en-us/microsoftteams/apps-external-users) (2026-06-25): "Apps in one-on-one chat with external users aren't supported." "Native users can add and use apps in group chats with external users." "All users in a group chat or meeting chat can tag installed bots and the bot can communicate with all users."

## Change notifications

- [Chat message notifications](https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage) (2026-04-03): `/users/{id}/chats/getAllMessages` takes delegated Chat.Read or Chat.ReadWrite, with resource data "in both delegated and application-only modes"; `/chats/{id}/messages` takes delegated Chat.Read; `/chats/getAllMessages` is "Not supported" in delegated mode. Without resource data, no certificate is needed.
- Conflict: [Update subscription](https://learn.microsoft.com/en-us/graph/api/subscription-update) (2026-08-04), Get and Delete list `/chats/{id}/messages` in delegated mode as "Not supported", while [Create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions) (2026-04-07) lists Chat.Read. The user-level example posts to `/beta/subscriptions`. Inference: prefer the user-level resource, and test it.
- [Subscription resource](https://learn.microsoft.com/en-us/graph/api/resources/subscription) (2026-09-17): "Teams chatMessage | 4,320 minutes (three days)"; apps "need to renew their subscriptions"; latency "Less than 10 seconds".
- [Overview](https://learn.microsoft.com/en-us/graph/change-notifications-overview) (2026-04-07): "10 subscriptions" per user and "10,000 total subscriptions" per organization, then "403 Forbidden". Event Hubs and Event Grid are listed as channels; their support for chatMessage: not found.
- [Resource data](https://learn.microsoft.com/en-us/graph/change-notifications-with-resource-data) (2026-04-17): encryptionCertificate is "required when includeResourceData is true"; an RSA key "between 2,048 bits and 4,096 bits", public key only, self-signed accepted; set appRoleAssignmentRequired to false (recommended) or give the Microsoft Graph Change Tracking service principal an app role.
- [Webhook delivery](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks) (2026-04-22): a "publicly accessible, HTTPS-secured endpoint"; the validation reply is "HTTP 200 OK", "text/plain", with the decoded validationToken "within 10 seconds"; each delivery needs a 2xx "within 3 seconds"; retries last "up to 4 hours"; an expired access token stops delivery.
- [Lifecycle events](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events) (2026-04-07): lifecycleNotificationUrl is required when expiration is "greater than 1 hour"; reauthorizationRequired fires "When the access token is about to expire"; subscriptionRemoved covers "Teams chatMessage"; missed exists for Outlook only.

## Licensing

- [Metered APIs](https://learn.microsoft.com/en-us/graph/metered-api-list) (2026-04-03): "Starting August 25, 2025, the Teams APIs are no longer metered, and no billing configuration is required to use these APIs."
- Not found: a current approval process for protected APIs. `graph/teams-licenses` redirects (301) to the Graph hub and `graph/teams-protected-apis` returns 404. The only surviving text: "Teams APIs in Microsoft Graph that access sensitive data are considered protected APIs. You can call these APIs as long as the requirements for accessing without a user are met." ([Export Teams content](https://learn.microsoft.com/en-us/microsoftteams/export-teams-content), 2026-08-18). Inference: that sentence is about access without a user; whether delegated subscriptions fall under it: not found.

## Polling and throttling

- Delta and getAllMessages are "Not supported" in delegated mode ([chatMessage delta](https://learn.microsoft.com/en-us/graph/api/chatmessage-delta), 2025-11-01; [getAllMessages](https://learn.microsoft.com/en-us/graph/api/chats-getallmessages), 2026-11-07).
- Delegated polling: `GET /me/chats/{chat-id}/messages` (Chat.Read), where the "lastModifiedDateTime property supports the gt and lt operators" ([List messages in a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-messages), 2025-07-23); `GET /chats?$orderby=lastMessagePreview/createdDateTime desc` with `$expand` ([List chats](https://learn.microsoft.com/en-us/graph/api/chat-list), 2026-04-13).
- [Throttling limits](https://learn.microsoft.com/en-us/graph/throttling-limits) (2026-09-17): posting a chat message, 20 rps per app per tenant, "1 rps per chat", 1 rps per user; `GET /me/chats`, 1 rps per user; adding a member, "4 requests per minute per chat"; "a sustained limit of approximately 83 percent of the listed value is also evaluated".
- [Throttling](https://learn.microsoft.com/en-us/graph/throttling) (2025-08-06): "The failed response includes the Retry-After response header"; without it, exponential backoff.

## Federated chats

- "This method supports federation." appears on [Get chat](https://learn.microsoft.com/en-us/graph/api/chat-get) ("at least one chat member must belong to the tenant the request initiated from") and [List members](https://learn.microsoft.com/en-us/graph/api/chat-list-members) (both 2026-06-19), and on List chats (2026-04-13). On List messages, the sentence concerns application context.
- [Add member](https://learn.microsoft.com/en-us/graph/api/chat-post-members) (2025-07-23): Example 6 adds an out-of-tenant user, with delegated ChatMember.ReadWrite.
- [External access](https://learn.microsoft.com/en-us/microsoftteams/communicate-with-users-from-other-organizations) (2026-08-07): external access users can "Be added to a group chat | Yes".
- Not found: any statement that delegated send or delegated subscriptions work in a chat with members of another tenant; Send chatMessage is silent. Only a run across two tenants settles it.

## Consent and token lifetime

- [Permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference) (2026-11-07), delegated AdminConsentRequired: "No" for ChatMessage.Send, Chat.ReadWrite, Chat.Read and Chat.Create; "Yes" for ChatMember.ReadWrite and CrossTenantInformation.ReadBasic.All.
- [User consent settings](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/configure-user-consent) (2026-08-04): a tenant can allow user consent "only for permissions that you classify as low impact".
- [Refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) and [configurable token lifetimes](https://learn.microsoft.com/en-us/entra/identity-platform/configurable-token-lifetimes) (2026-06-15): "90 days for all other scenarios", replaced "upon every use"; Max Inactive Time is 90 days; revocation by the user or an admin ends it; an admin password reset in the Entra or Microsoft 365 admin center revokes the tokens of confidential clients, a user's own password change does not.
- [Session lifetime](https://learn.microsoft.com/en-us/entra/identity/conditional-access/concept-session-lifetime) (2026-11-02): "On confidential clients, the system defers sign-in frequency enforcement on non-interactive sign-ins until the next interactive sign-in."
- [Continuous access evaluation](https://learn.microsoft.com/en-us/entra/identity-platform/app-resilience-continuous-access-evaluation) (2026-06-15): tokens last "up to 28 hours"; a revoked token gets "a 401 status and a WWW-Authenticate header". Not found: how it behaves for Teams chat calls or existing subscriptions. Inference: the bridge needs a relink flow.

## From an email to a partner's id and tenant

- Not found: a documented Graph lookup from an email to a federated user's id and tenantId. Example 7 of Create chat uses GUIDs and tenantId only.
- Domain to tenant only: [findTenantInformationByDomainName](https://learn.microsoft.com/en-us/graph/api/tenantrelationship-findtenantinformationbydomainname) (2025-11-13), "Primary domain name of a Microsoft Entra tenant", delegated CrossTenantInformation.ReadBasic.All with admin consent, returns the tenantId.
- Existing chats: [members](https://learn.microsoft.com/en-us/graph/api/resources/aaduserconversationmember) expose userId, email and tenantId (2025-11-04); a message sender is a [teamworkUserIdentity](https://learn.microsoft.com/en-us/graph/api/resources/teamworkuseridentity) with an optional tenantId and the type federatedUser (2025-12-03). Inference: a partner becomes reachable through Graph only once a chat with them exists.
- The Teams client searches external users "Only by email or Session Initiation Protocol (SIP) address" (External access page); no Graph equivalent is documented.
- Unofficial: a Microsoft Q&A moderator wrote on 2025-07-08, "Microsoft does not currently provide official documentation on this issue" ([question 2285616](https://learn.microsoft.com/en-us/answers/questions/2285616/how-to-create-a-one-on-one-chat-with-an-external-u)).
