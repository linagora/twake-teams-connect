# Microsoft events and calls

What Microsoft posts to the bridge and the calls the bridge makes to it, as ADR 068 asks of every event consumed and every API call. The TeamsAdapter makes every call: the Graph adapter's are below, and the simulator plays them in memory. A change that alters one of them updates this page in the same pull request.

## Events consumed

Graph posts to two URLs under `PUBLIC_URL`, over public HTTPS. A post carries a `value` array, whose items the bridge checks one by one: an item whose subscription is unknown, or whose `clientState` differs from its subscription's, is dropped.

| Request | When | Effect |
| --- | --- | --- |
| `POST /graph/notifications` or `POST /graph/lifecycle`, with a `validationToken` query parameter | Graph creates or renews a subscription | Answers `200` with the decoded token, as plain text |
| `POST /graph/notifications`, with change notifications | A chat message of a linked account is created, edited or deleted | Stores each notification in the inbox, then answers `202`; the inbox worker relays a new message to its portal room |
| `POST /graph/lifecycle`, with `reauthorizationRequired` | Graph asks for a renewal before the subscription expires | Stores it in the inbox; the subscription manager renews the subscription at once |
| `POST /graph/lifecycle`, with `subscriptionRemoved` | Graph has removed the subscription | Stores it in the inbox; the subscription manager creates a new one |

A notification names its chat and its message, never the message's content: the bridge subscribes without resource data. The inbox keeps its resource as Graph sent it; one that names no chat message is marked failed by the inbox worker.

## Events published

None: the bridge publishes no event on a message broker.

## Calls to Microsoft

The token endpoint is `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token`, at the link's tenant, and the bridge calls it as a confidential client, with its client secret and the sign-in's scopes. Graph's requests go to `https://graph.microsoft.com/v1.0`, with the link's access token; the permission column names the least privileged of the sign-in's delegated permissions that allows each, from each request's page.

| Operation | Request | Permission | When |
| --- | --- | --- | --- |
| Connect | The token endpoint, with the authorization code grant and the PKCE verifier; then `GET /me?$select=id,userType,mail,userPrincipalName` and `GET /organization?$select=id` | `User.Read` | A sign-in completes |
| Refresh access | The token endpoint, with the refresh token grant | `offline_access` | Before each subscription call, and once per link in each pass of the inbox worker, of the send queue and of the chat request worker |
| List capabilities | None: Graph offers send message, receive events, resolve identity, create chat and list members to every link | | Before a subscription is created: a link that cannot list members keeps none |
| Resolve identity | None: the address is taken as a user principal name in the link's tenant | | The chat request worker opens a 1:1 by an address |
| Create a chat | `POST /chats`, with `chatType` `oneOnOne` and two `aadUserConversationMember`: the link's account and the person, each with the role `owner`, or `guest` for a guest account, bound as `users('{id or user principal name}')` | `Chat.Create` | Right after, for the 1:1 a `chat` command asks for; Graph gives back the one that exists |
| Read a message | `GET /chats/{chat-id}/messages/{message-id}` | `Chat.Read` | The inbox worker handles a notification of a new message it has not mapped yet, or of an update of a message it carried either way, whose reactions it reads |
| List members | `GET /chats/{chat-id}` for the chat's type, then `GET /chats/{chat-id}/members`, following `@odata.nextLink` | `Chat.Read` | Right after, for a message that is not a system event; and before each send, with the sender's links, until one is among the chat's members |
| Send a message | `POST /chats/{chat-id}/messages`, with a body whose `contentType` is `text` and whose `content` is the message's text | `ChatMessage.Send` | The send queue sends an internal user's message, 1.2 seconds at least after the last send in the chat or by the link's account, and 60 milliseconds after the last of the app in the tenant |
| Send an image | `POST /chats/{chat-id}/messages`, with a body whose `contentType` is `html`, holding the caption, when there is one, then `<img src="../hostedContents/1/$value">`, and a `hostedContents` entry of `@microsoft.graph.temporaryId` `1`, the image's base64 `contentBytes` and its `contentType`, 3,000,000 bytes at most | `ChatMessage.Send` | The send queue sends an internal user's image, paced as a message |
| Send a reply | `POST /chats/{chat-id}/messages/replyWithQuote`, with `messageIds` the quoted message's id and `replyMessage` a body whose `contentType` is `html`, holding the text as written | `ChatMessage.Send` | The send queue sends an internal user's text that replies to an event the message map holds, paced as a message |
| List chats since | `GET /me/chats?$expand=lastMessagePreview&$orderby=lastMessagePreview/createdDateTime desc&$top=50`, following `@odata.nextLink` 1.25 seconds apart, up to the first page that holds a chat whose last message came by the date | `Chat.Read` | Nothing calls it yet: the catch-up of #8, and #38 for a new link |
| List messages modified | `GET /chats/{chat-id}/messages?$top=50&$orderby=lastModifiedDateTime desc&$filter=lastModifiedDateTime gt {after} and lastModifiedDateTime lt {before}`, following `@odata.nextLink` 1.25 seconds apart | `Chat.Read` | Nothing calls it yet: the catch-up of #8 |
| Create a subscription | `POST /subscriptions`, to `/users/{id}/chats/getAllMessages`, for `created,updated,deleted`, without resource data, with both URLs and a `clientState` | `Chat.Read` | A link is made, or Graph has lost its subscription |
| Renew a subscription | `PATCH /subscriptions/{id}`, with a new `expirationDateTime` | `Chat.Read` | Every `SUBSCRIPTION_RENEWAL_SECONDS`, and at once on `reauthorizationRequired` |
| Delete a subscription | `DELETE /subscriptions/{id}` | `Chat.Read` | Once an `unlink` commits, or when a renewal finds its link ended |
| Health check | `GET https://login.microsoftonline.com/organizations/v2.0/.well-known/openid-configuration`, without a token | | Each readiness check |

The pages, read on 2026-12-05: [Get chatMessage](https://learn.microsoft.com/en-us/graph/api/chatmessage-get) and [List messages in a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-messages) (both updated 2025-07-23) and [Create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions) (updated 2026-04-07) give `Chat.Read`; [Get chat](https://learn.microsoft.com/en-us/graph/api/chat-get) and [List members of a chat](https://learn.microsoft.com/en-us/graph/api/chat-list-members) (both updated 2026-06-19) and [List chats](https://learn.microsoft.com/en-us/graph/api/chat-list) (updated 2026-04-13) give `Chat.ReadBasic`, which the sign-in does not ask for, and `Chat.Read` above it. `GET /me` and `GET /organization` need `User.Read` ([Get user](https://learn.microsoft.com/en-us/graph/api/user-get), [Get organization](https://learn.microsoft.com/en-us/graph/api/organization-get); feasibility study, §8.3). [Send message in a chat](https://learn.microsoft.com/en-us/graph/api/chat-post-messages), read on 2026-12-06, gives `ChatMessage.Send` as the least privileged delegated permission, and answers `201 Created` with the new message. [chatMessage: replyWithQuote](https://learn.microsoft.com/en-us/graph/api/chatmessage-replywithquote) (updated 2026-05-12), read on 2026-12-07, gives `ChatMessage.Send` as the least privileged delegated permission and none higher, quotes 10 messages at most, and answers `201 Created` with the new message. [Create chat](https://learn.microsoft.com/en-us/graph/api/chat-post) (updated 2025-12-03) gives `Chat.Create` and answers `201 Created` (feasibility study, §4.2); read on 2026-12-06, it has each member take the role owner or guest, an in-tenant guest the role guest, and gives back a 1:1 that exists rather than open another, which the Lot 0 run saw answer `201` again, with the same chat (feasibility study, §8.4, E3).
