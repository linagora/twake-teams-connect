# Microsoft events and calls

What Microsoft posts to the bridge and the calls the bridge makes to it, as ADR 068 asks of every event consumed and every API call. The TeamsAdapter makes every call: the simulator's, until the Graph adapter comes (#19). A change that alters one of them updates this page in the same pull request.

## Events consumed

Graph posts to two URLs under `PUBLIC_URL`, over public HTTPS. A post carries a `value` array, whose items the bridge checks one by one: an item whose subscription is unknown, or whose `clientState` differs from its subscription's, is dropped.

| Request | When | Effect |
| --- | --- | --- |
| `POST /graph/notifications` or `POST /graph/lifecycle`, with a `validationToken` query parameter | Graph creates or renews a subscription | Answers `200` with the decoded token, as plain text |
| `POST /graph/notifications`, with change notifications | A chat message of a linked account is created, edited or deleted | Stores each notification in the inbox, then answers `202` |
| `POST /graph/lifecycle`, with `reauthorizationRequired` | Graph asks for a renewal before the subscription expires | Stores it in the inbox; the subscription manager renews the subscription at once |
| `POST /graph/lifecycle`, with `subscriptionRemoved` | Graph has removed the subscription | Stores it in the inbox; the subscription manager creates a new one |

A notification names its chat and its message, never the message's content: the bridge subscribes without resource data.

## Events published

None: the bridge publishes no event on a message broker.

## Calls to Microsoft

| Operation | Request | When |
| --- | --- | --- |
| Connect | The token endpoint, `{tenant}/oauth2/v2.0/token`, with the authorization code grant | A sign-in completes |
| Refresh access | The token endpoint, with the refresh token grant | Before each subscription call |
| Create a subscription | `POST /subscriptions`, to `/users/{id}/chats/getAllMessages`, for `created,updated,deleted`, without resource data, with both URLs and a `clientState` | A link is made, or Graph has lost its subscription |
| Renew a subscription | `PATCH /subscriptions/{id}`, with a new `expirationDateTime` | Every `SUBSCRIPTION_RENEWAL_SECONDS`, and at once on `reauthorizationRequired` |
| Delete a subscription | `DELETE /subscriptions/{id}` | Once an `unlink` commits, or when a renewal finds its link ended |
| Health check | Defined with the Graph adapter (#19) | Each readiness check |
