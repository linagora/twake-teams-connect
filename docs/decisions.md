# Decisions

Decisions taken on twake-teams-connect, oldest first. Append only: a decision that changes gets a new entry that replaces the old one and cites it. Entry format: the `twake-decisions` skill of [linagora/twake-guidelines](https://github.com/linagora/twake-guidelines/blob/main/skills/twake-decisions/SKILL.md).

Categories: UX, UI, Product, Architecture, Infra, Tech.

## 2026-12-06, [Infra] A release names the image main built

- Decision: a tag `v<version>` that matches `package.json` gives the image main built and ran for the tagged commit the tag `<version>`, a copy with the same digest, without building it again; the release is that image tag, with no GitHub Release.
- Decided by: agent (session, [PR #61](https://github.com/linagora/twake-teams-connect/pull/61)), to be confirmed by the maintainer
- Why: a release then runs the very image the development stack ran, as ADR 068 asks of every image CI pushes.
- Scope: the image and release workflows.

## 2026-12-06, [Infra] The chart runs one bridge process at a time

- Decision: the chart runs one replica and replaces it on an upgrade (strategy `Recreate`), never two processes at once.
- Decided by: agent (session, [PR #62](https://github.com/linagora/twake-teams-connect/pull/62)), to be confirmed by the maintainer
- Why: the send queue paces its calls to Graph in its process's memory, so that two processes would each pace only their own.
- Scope: the chart.

## 2026-12-06, [Infra] The chart runs the Graph adapter only

- Decision: the chart sets `TEAMS_ADAPTER` to `graph` and offers no other value; the simulator runs on a developer's machine and in tests only.
- Decided by: agent (session, [PR #62](https://github.com/linagora/twake-teams-connect/pull/62)), to be confirmed by the maintainer
- Why: the simulator's control surface hands out tokens to whoever reaches its port, and every pod of a cluster reaches it.
- Scope: the chart.

## 2026-12-06, [Infra] Only the sign-in pages and Graph's notification URLs are public

- Decision: the chart's Ingress routes `/signin` and `/graph` and nothing else; the homeserver's transactions, the probes and the metrics stay inside the cluster.
- Decided by: agent (session, [PR #62](https://github.com/linagora/twake-teams-connect/pull/62)), to be confirmed by the maintainer
- Why: browsers and Microsoft need nothing else, and the homeserver reaches the bridge through its Service.
- Scope: the chart; a route made public is added to its Ingress on purpose.

## 2026-12-06, [Infra] Each build of main publishes the chart, a release none

- Decision: main publishes the chart as `0.1.0-sha-<7>`, with the image's `sha-<7>` as its appVersion, in the image's repository `ghcr.io/linagora/twake-teams-connect`, as twake-harness does, and only once it passed its check; a release tag publishes no chart.
- Decided by: agent (session, [PR #62](https://github.com/linagora/twake-teams-connect/pull/62)), to be confirmed by the maintainer
- Why: a chart `<version>` would take the release image's tag in the same repository, and the chart main published for the tagged commit already runs that image.
- Scope: the image workflow and the chart.

## 2026-12-06, [Infra] The double-puppeting registration comes with #7

- Decision: shipping the bridge (#21) gives the platform the main registration only; the double-puppeting registration, and the guide's step that loads it, come with #7, which uses it.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #63](https://github.com/linagora/twake-teams-connect/pull/63)
- Why: nothing posts under an internal user's own account before #7, and a first exchange on the development platform needs the main registration only.
- Scope: #21, #7 and `docs/deploy.md`.

## 2026-12-06, [Tech] The bridge registers its bot before it reports ready

- Decision: the readiness check registers the bridge bot until the homeserver has accepted it once, `M_USER_IN_USE` included, and the bridge is not ready before; the bot keeps its localpart as display name.
- Decided by: agent (session, [PR #65](https://github.com/linagora/twake-teams-connect/pull/65)), to be confirmed by the maintainer
- Why: the homeserver lets the bot act unregistered but serves no profile for it, and Twake Chat opens a direct chat only with a user whose profile it reads (development platform, 2026-12-06). matrix-bot-sdk's `Appservice.begin()`, which the bridge does not call, registers its bot the same way.
- Scope: the readiness check and the homeserver gateway.

## 2026-12-06, [UX] A portal room carries the Teams user's name

- Decision: the ghost names each 1:1 portal room it opens after itself, the Teams display name followed by "(Teams)", and a homeserver that refuses the ghost's display name no longer stops the message: the ghost keeps its localpart.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #66](https://github.com/linagora/twake-teams-connect/pull/66)
- Why: Twake's platform refuses every display name change, the ghosts' included, so the first Teams message on the development platform was dropped; the room's name still tells the internal user who writes.
- Scope: the portal rooms, and the disposable homeserver of development and of the black-box suite, which now refuses display names too.

## 2026-12-06, [UX] A ghost carries the Teams user's name in each portal room

- Decision: in each portal room, the ghost carries its display name, the Teams display name followed by "(Teams)", in its member event; the bridge sets it when the event shows another name, and a failure is logged without holding the message back.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #68](https://github.com/linagora/twake-teams-connect/pull/68)
- Why: Twake's platform refuses a ghost a display name of its own, so the first trial showed the Teams user's messages under `teams_<object id>`; Synapse accepts a display name in the member event there (development platform, 2026-12-06).
- Scope: the portal rooms; the room keeps its name, from the previous entry.

## 2026-12-06, [Product] An address names a partner by user principal name, unchecked

- Decision: resolve identity names a partner the bridge has not seen by the address the internal user gave, as an unchecked user principal name in the link's tenant, which create chat binds and answers `NOT_FOUND` to when Teams does not find the partner, the bridge bot then answering `UNSUPPORTED` with the advice to start the chat from Teams, with the sign-in's scopes unchanged and the simulator doing the same.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #70](https://github.com/linagora/twake-teams-connect/pull/70) for the port and the simulator, then in the bridge bot's `chat` command and in the Graph adapter (#39)
- Why: the guest account run created a 1:1 from a member's user principal name (feasibility study, §8.5, I3), and a partner Teams does not know is found out when the chat is created, without a permission more.
- Scope: resolve identity and create chat in both adapters, and the bridge bot's answer to `chat <email>` (#13).

## 2026-12-06, [UX] The bridge bot answers chat once, when the chat is open or cannot be

- Decision: the bridge bot answers `chat <email>` with one message, sent once the bridge opened the 1:1 and its portal room or found it could not, and answers at once only what it can tell without Teams: a user without a link hears they have none, rather than the advice to start the chat from Teams, which no link would bring to Twake Chat. The address's domain picks the partner tenant, among those where the user has a guest link, by the tenant's email domains. A request that Teams' token endpoint or the homeserver holds back is tried seven times, about a minute in all, then answered as failed. The answer names the address the user gave.
- Decided by: the agent, on the night of 2026-12-06, under the autonomy the maintainer gave it for #13; applied in [PR #72](https://github.com/linagora/twake-teams-connect/pull/72); the maintainer may revisit it in review.
- Why: opening the chat calls Teams and the homeserver, which the transaction that applies the command must not wait for, and an answer before the chat opens would tell the user nothing they can act on. The user waits for that answer, so a request gives up within a minute; and the partner's display name would have waited in the database with the notice, which holds ids and addresses only.
- Scope: the bridge bot's `chat` command (#13).

## 2026-12-06, [Tech] The bridge runs on postgres.js 4

- Decision: the bridge moves from postgres.js 3.4.10 to 4.2.0, whose queries on a connection the server closed reject instead of stopping the process.
- Decided by: agent (session, [PR #71](https://github.com/linagora/twake-teams-connect/pull/71)), to be confirmed by the maintainer
- Why: with 3.4.10, a bridge whose database ends its connections exits on an uncaught `TypeError: Cannot read properties of null (reading 'write')`: in one CI run, and in two runs out of three of the black-box test this change adds, the third having run out of time. The maintainer of postgres.js fixed it in 4.x only: "3.x won't get further fixes, so please upgrade" (porsager/postgres#1358, 2026-11-29; also #1208 and #1248).
- Scope: the database client. The changes 4.0 lists that reach the bridge leave it as it was: the server now decides each parameter's type, and every date the bridge writes goes to a `timestamptz` column. One more reaches its error reports: postgres.js 4 fails the queries one connection failure holds up with copies of the error the first got, own properties included, and with them the mark Sentry leaves on an error it reported; the bridge removes that mark before it reports one, or Sentry would drop the report of every copy (CI, sentry test, 2026-12-06).
- Consequence: an advisory lock whose connection Postgres ended was released with it; the unlock that fails then leaves the work's outcome to the caller.

## 2026-12-06, [Product] Chat finds the people each link saw, in its own tenant

- Decision: each listing of a chat's members records, for the link that listed them, the members of the link's own tenant who have an address, its own account aside: the address Teams lists for them, lowercased, their Teams user id, and whether the chat lists them as a guest; an address names the person the link last saw with it, and the record goes with the link. `chat <email>` goes through the oldest link of the user that saw a person with that address, and names them by their Teams user id, with the role guest when the chat listed them so; otherwise through the oldest guest link in a partner tenant the address's domain belongs to, and names them by the address. For an address a link saw, this replaces the domain's choice of "The bridge bot answers chat once, when the chat is open or cannot be". A licensed link thus opens a 1:1 with a colleague it saw, and with no one else. A record that fails is reported and holds back neither the message nor the send.
- Decided by: the agent, on the night of 2026-12-06, under the autonomy the maintainer gave it for #13; applied in [PR #74](https://github.com/linagora/twake-teams-connect/pull/74); the maintainer may revisit it in review.
- Why: #13 asks the bridge to find first a person the internal user already chatted with. Teams knows them by id, and only by id an in-tenant guest, whose user principal name holds `#EXT#`. Create chat names both members in the link's tenant, so a person of another tenant, whom a licensed link could reach by id and tenant as in the Lot 0 run (feasibility study, §8.4, E3), waits for #76.
- Scope: the people seen, the bridge bot's `chat` command and the chat request worker (#13). A person shows once a listing does: until #38 opens a new link's recent chats, one the user chatted with only before their link is found after a message of that chat crosses the bridge.

## 2026-12-06, [Product] A chat Teams forbids is unsupported

- Decision: create chat reads Graph's `403` as `UNSUPPORTED`, in both adapters, so that the bridge bot answers that it cannot open the chat from Twake Chat, with the advice to start it from Teams; a `404` stays not found, and any other refusal a failure.
- Decided by: the agent, on the night of 2026-12-06, under the autonomy the maintainer gave it for #39; applied in [PR #75](https://github.com/linagora/twake-teams-connect/pull/75); the maintainer may revisit it in review.
- Why: #39 asks that "a refusal returns `UNSUPPORTED`". A `403` says the account may not open that chat, by a tenant's policy or a consent, which no later attempt changes, where a failure tells the user to try again. No run has met one yet.
- Scope: create chat in both adapters (#39).

## 2026-12-06, [Product] Media cross both ways

- Decision: the proof of concept carries images, animated GIFs and documents, such as a PDF or a PowerPoint, both ways between Teams chats and portal rooms.
- Decided by: the maintainer, in a session with the agent on 2026-12-06 ("il faudrait pouvoir gérer les médias, images, GIF, et éventuellement aussi les documents, donc un PowerPoint, un PDF, et bien sûr dans les deux sens"); recorded in [PR #83](https://github.com/linagora/twake-teams-connect/pull/83).
- Why: users exchange media in their chats, which the brief left out (`docs/prd.md`: "Aucun transfert de fichier […] n'est demandé", "Périmètre initial : **texte brut**, sans pièce jointe").
- Scope: #77 and its sub-issues. For media, this replaces the line of #1's Out of Scope "Carrying attachments, […]: only the notices above". Until a kind of media crosses, #11's notice tells the internal user that it did not; today the bridge drops a Matrix media event, and the image of a Teams message, without a word.

## 2026-12-06, [Product] Images cross first, then GIFs and documents as runs allow

- Decision: images cross first, as a hosted content both ways; a GIF, one from the Teams picker included, crosses as an animated image, a still image or a URL, as runs show what Graph gives; a document from Teams waits for a run and for the maintainer's choice of a Files permission; a document to Teams crosses as a URL whose access the maintainer decides, unless a run shows that a guest account can attach a file.
- Decided by: the agent, on the night of 2026-12-06, under the autonomy the maintainer gave it for media; applied in [PR #83](https://github.com/linagora/twake-teams-connect/pull/83); the maintainer may revisit it in review.
- Why: `docs/research/2026-12-06-media-both-ways.md`: the image is the one kind Graph documents both ways, as a hosted content, read with `Chat.Read` and sent with a permission the pages disagree on, which run R5 settles; no Graph page the note read names a GIF or a picker GIF; reading a file needs a Files permission the sign-in lacks; and the note infers that a guest account has no OneDrive in the partner tenant, which runs R6 and R7 check.
- Scope: #78 to #82, with the runs R1 to R11 of the note's section 10.

## 2026-12-07, [Architecture] A send that may have reached the chat is unknown

- Decision: both adapters read a `429` as rate limited, with the wait of its `Retry-After`, and a `5xx` or a missing answer as transient, except for a send, where a `5xx`, a lost answer or an unexpected one reads as unknown, and a request counts as never sent only when its DNS lookup or its connection failed.
- Decided by: agent (session, [PR #84](https://github.com/linagora/twake-teams-connect/pull/84)), to be confirmed by the maintainer
- Why: #9 asks that "A send that times out after sending, or gets a `5xx`, turns "unknown" with a notice, and is not resent", and a message sent twice shows twice; only a failed lookup or connection shows that a request never left (probe on Node 24.21, 2026-12-07), and any other operation may be made again, creating a 1:1 again giving the same chat (feasibility study, §8.4, E3).
- Scope: the failures of both adapters (#9); the send queue, the reads and the renewals act on them in the changes that follow.

## 2026-12-06, [UX] The bridge bot joins every portal room

- Decision: the bridge bot joins every portal room and posts its notices there as `m.notice`, the room keeping the Teams user's name.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #85](https://github.com/linagora/twake-teams-connect/pull/85)
- Why: #9's notices, and later #11's, answer in the portal room, from the bridge bot rather than from the Teams user's ghost.
- Scope: the portal rooms (#9, #11); a 1:1 portal room then has three members, and its name, after the Teams user (#66), still tells the internal user who writes.

## 2026-12-06, [Product] A message to Teams is tried 8 times within 10 minutes

- Decision: a message to Teams whose send, or whose preparation, failed in a way that may pass later, a send Teams throttled included, is tried again after the wait Teams asked for in `Retry-After`, or an exponential backoff otherwise, at most 8 times, the last within 10 minutes of the message, both bounds being settings, and then ends with a notice in reply to it.
- Decided by: the maintainer, in a session with the agent on 2026-12-06; applied in [PR #87](https://github.com/linagora/twake-teams-connect/pull/87)
- Why: #9 asks that such a send be "retried, honouring `Retry-After` and backing off exponentially otherwise, within a configured number of attempts and total time. After the last attempt, a failure notice answers the event."
- Scope: the send queue (#9), its attempts before the send included; the reads and the renewals follow with the same bounds.

## 2026-12-07, [Architecture] A notification's bounds count from its first failure at Teams

- Decision: a notification's read, listing or link refresh that may pass later is tried again within the sends' bounds counted from its first failed call to Teams, a call Teams refused fails the notification at once, and a homeserver that does not answer keeps the notification waiting without bound.
- Decided by: agent (session, [PR #88](https://github.com/linagora/twake-teams-connect/pull/88)), to be confirmed by the maintainer
- Why: Graph throttles most after an outage, when the backlog's notifications are already older than the bounds; a refusal would come again (`port.ts`); and #9 bounds the reads, not a homeserver's restart, which must lose no message while the catch-up of #8 does not exist.
- Scope: the inbox worker (#9).

## 2026-12-07, [Architecture] A renewal past the retry bounds goes on at its interval

- Decision: a subscription's creation or renewal whose call to Teams was throttled, or may pass later, is tried again after the wait Teams asked for in `Retry-After`, or a backoff, within `TEAMS_RETRY_ATTEMPTS` and `TEAMS_RETRY_SECONDS` from its first failure, and past them, or after a refusal, at each renewal interval, or after Teams' wait when longer, as long as the link lasts.
- Decided by: agent (session, [PR #90](https://github.com/linagora/twake-teams-connect/pull/90)), to be confirmed by the maintainer
- Why: #9 asks that renewals "honour `Retry-After` and retry within the same bounds", a refusal would come again (`port.ts`), and a link whose subscription the bridge gave up on would receive no message at all, where a later renewal may pass.
- Scope: the subscription manager (#9).

## 2026-12-07, [UX] A chat request tries again what Teams throttled, and answers a refusal at once

- Decision: Replaces the decision of 2026-12-06, "The bridge bot answers chat once, when the chat is open or cannot be", for Teams' calls: a chat request whose call to Teams was throttled, or may pass later, waits as Teams asks, within seven attempts and two minutes of the request, and one Teams refused, a refresh included, is answered as a failure at once.
- Decided by: agent (session, [PR #91](https://github.com/linagora/twake-teams-connect/pull/91)), to be confirmed by the maintainer
- Why: the adapters now tell a failure that may pass from a refusal (#84), retrying a refusal only delays the answer the user waits for, two minutes bound that wait whatever Teams asks, and creating a 1:1 again gives the same chat (feasibility study, §8.4, E3, and the contract run against Graph of 2026-12-07).
- Scope: the chat request worker (#9, #13).

## 2026-12-07, [Architecture] Sends left in flight are settled at startup, under the send queue's lock

- Decision: at startup, before its HTTP server and its workers start, the bridge turns every send queue entry still sending into unknown, with the notice in reply that tells its author to check Teams, under the send queue's advisory lock; a change that sends outside a pass of the send queue keeps that lock over the send.
- Decided by: agent (session, [PR #92](https://github.com/linagora/twake-teams-connect/pull/92)), to be confirmed by the maintainer
- Why: #8 asks that "A send queue entry still "sending" at startup turns "unknown", is not resent, and gets a notice in reply that tells its author to check Teams", and a pass holds that lock while its sends are in flight, so that an entry still sending while the lock is free belongs to no live process, however many processes run.
- Scope: the send queue and the bridge's startup (#8).

## 2026-12-07, [Architecture] A subscription call that will not pass soon backs off up to the renewal interval

- Decision: Replaces the decision of 2026-12-07, "A renewal past the retry bounds goes on at its interval". Past the retry bounds, after a refusal, or after an error of the bridge's, a subscription's creation or renewal waits for a backoff that grows from one second with its failures since the last success, or for the wait Teams asked for when longer, up to the renewal interval, as long as the link lasts; an active subscription is tried again a minute before it expires, and in its last minute halfway to its expiry, whatever the wait. The bounds count from the first failure that may pass later since the last success, through a refusal or an error of the bridge's, and a lifecycle event starts them again.
- Decided by: agent (session, [PR #94](https://github.com/linagora/twake-teams-connect/pull/94)), to be confirmed by the maintainer
- Why: a refusal at a restart of the bridge, such as a notification URL that failed its validation, left a new link without messages for a whole renewal interval; a wait Teams named past the interval parked the subscription for that long, years for an absurd value; and a wait past the subscription's expiry let it lapse.
- Scope: the subscription manager (#9).

## 2026-12-07, [Architecture] A Teams message's images follow its text, one m.image each

- Decision: the images Teams hosts in a message cross after its text, each as an `m.image` of the ghost named after its place in the message, with the size the message shows it at; the bridge reads and uploads them all before it posts anything, a read Teams throttles holding the message back while the notification's retry bounds allow, and an image that will not cross, past those bounds included, leaves the rest of the message to cross, followed by a notice of the bridge bot in reply to its first event, or alone, standing for the message in the message map, when nothing else crossed.
- Decided by: agent (session, [PR #93](https://github.com/linagora/twake-teams-connect/pull/93)), to be confirmed by the maintainer
- Why: #78 asks that "the message's text crosses as it does now" and that "the internal user sees that an image did not"; a caption (Matrix v1.10) would tie the text to one image of several; and a read Teams throttles then holds the message back whole, rather than showing its text alone for a while.
- Scope: the inbox worker's relay (#78); images sent from Twake Chat come with #79.

## 2026-12-07, [Architecture] An update of a Teams message shows the images it did not show yet

- Decision: an update of a Teams message shows the images in it the bridge has not handled yet, each handled once, and relays a message the bridge never relayed when Teams created it shortly before; an edit of a message's text, like a deletion, still waits for #11.
- Decided by: agent (session, [PR #96](https://github.com/linagora/twake-teams-connect/pull/96)), to be confirmed by the maintainer
- Why: on the development platform, Graph notified a message with a pasted image created, read then with no hosted image in it, then twice updated within two seconds (2026-12-07), so that the bridge showed the text without the image; a reaction updates a message too, which must not show its images twice; and a message created long before belongs to a chat the bridge did not bridge then.
- Scope: the inbox worker's relay (#78).

## 2026-12-07, [Architecture] An image sent in a portal room reaches Teams hosted, after its caption, 3 MB at most

- Decision: an unencrypted `m.image` of a portal room crosses as a message of the link's account whose body shows its caption, when the event has one, then the image as a hosted content; the bridge downloads it through the authenticated media with the application service's token, for an event of the portal room only, and an image past 3,000,000 bytes gets a notice in reply rather than a send.
- Decided by: agent (session, [PR #97](https://github.com/linagora/twake-teams-connect/pull/97)), to be confirmed by the maintainer
- Why: #79 asks for "a hosted content of a message from the link's account (`POST /chats/{chat-id}/messages` with `hostedContents`), with its caption", which Graph documents with `ChatMessage.Send`, one of the six scopes; Send chatMessage writes "The maximum possible size of hosted content is 4 MB" under a card's example, without saying whether in bytes or in base64, decimal or binary, which 3,000,000 bytes, 4,000,000 characters of base64, keeps under every way; and the homeserver checks no room membership on a download, so the event of the portal room is what allows it.
- Scope: the send queue (#79).

## 2026-12-07, [Product] Replies, reactions, history, edits, deletions and avatars cross

- Decision: the proof of concept carries replies, reactions, recent history, edits and deletions, and the Teams users' avatars between Teams chats and portal rooms, after media; replies and reactions come next, both ways.
- Decided by: the maintainer, in a session with the agent on 2026-12-07: the maintainer added "Avatars Teams", "Historique récent", "Réponses et réactions" and "Éditions et suppressions" after media, then chose "Réactions et réponses" next while the images of #78 and #79 wait; recorded in [PR #95](https://github.com/linagora/twake-teams-connect/pull/95).
- Why: the maintainer found the day's work short of the effect of the evening before ("il n'y a pas d'effet whaaouuu par rapport à ce que l'on avait hier soir"). Images, which "Images cross first, then GIFs and documents as runs allow" (2026-12-06) puts first, wait on the development platform, whose media store refused every upload on 2026-12-07 (#79), and on the guest account's access to the OneDrive files of Teams' pasted images (#78).
- Scope: #98 and its sub-issues. For each feature, once it crosses, this replaces #1's "What cannot cross (attachments, edits, deletions, reactions, formatting, earlier messages) is announced in the room" and its Out of Scope line "Carrying attachments, edits, deletions, reactions, formatting, replies as replies, typing, read receipts, presence and avatars: only the notices above", #38's "No earlier message is imported" for history, and, for the brief, `docs/prd.md`'s "Périmètre initial : **texte brut**"; #11's notice stops naming it. `docs/research/2026-12-07-beyond-plain-text.md` finds the calls each feature needs, and which may need a permission beyond the sign-in's: what does waits for the maintainer's choice of consent.

## 2026-12-07, [Architecture] A Teams reply answers the first quoted message the bridge carried

- Decision: a Teams message that quotes messages crosses with its first event, its text or else its first image, as an `m.in_reply_to` reply to the event the message map holds for the first quoted message the bridge carried either way, without a fallback; one that quotes none the bridge carried crosses as a message of its own.
- Decided by: agent (session, [PR #104](https://github.com/linagora/twake-teams-connect/pull/104)), to be confirmed by the maintainer
- Why: #103 asks that "A reply that quotes several messages replies to the first one the map holds"; a Matrix reply names one event where Teams quotes up to ten messages (docs/research/2026-12-07-beyond-plain-text.md, A.3); the specification no longer asks for the fallback since v1.13, and Twake Chat draws the quote from `m.in_reply_to` alone (the note, C.3 and C.5); and a message the bridge never carried has no event to name.
- Scope: the inbox worker's relay (#103).

## 2026-12-07, [Architecture] A reply from Twake Chat quotes in Teams the message it answers

- Decision: a text or an emote of a portal room that replies to an event the message map holds, whichever way the bridge carried its message, or to an image the bridge showed after a Teams message's text, crosses with `replyWithQuote`, quoting that Teams message, its text without the fallback, as an HTML paragraph that shows it as written; a reply to another event crosses as a plain message, and an image that replies as an image, without the quote.
- Decided by: agent (session, [PR #105](https://github.com/linagora/twake-teams-connect/pull/105)), to be confirmed by the maintainer
- Why: #99 asks for "`POST /chats/{chat-id}/messages/replyWithQuote`, quoting that Teams message, from the link's account, its text without the reply fallback, under `ChatMessage.Send`", which [chatMessage: replyWithQuote](https://learn.microsoft.com/en-us/graph/api/chatmessage-replywithquote) (updated 2026-05-12, read 2026-12-07) names as the least privileged delegated permission; the page's example sends a body without a `contentType` and answers HTML that names the quoted message before the text, so the text goes as HTML, escaped as a caption is, which run R16 checks; a Matrix reply names one event, so one message is quoted; and an event the bridge did not carry has no Teams message to quote.
- Scope: the send queue (#99).

## 2026-12-07, [Architecture] A portal room shows the reactions Teams lists, as each Teams user's ghost's

- Decision: with a message's first relay, and on each update of a message the bridge carried either way, the portal room's reactions to that message are made to match the ones Teams lists from Teams users without a link, one for each user and emoji: a missing one becomes the user's ghost's `m.reaction` on the message's first event, and one Teams no longer lists is redacted; the key is one whole fully qualified emoji, a lone emoji with a text presentation too taking the presentation selector, and Teams' legacy types take the emoji of the bridge's table (like 👍, heart ❤️, laugh 😆, surprised 😮, sad 😢, angry 😡); a custom reaction, a type that is not one emoji, and a link's account's reaction do not cross. The database holds a digest of each shown reaction's key, and a reaction the homeserver already shows is found among its event's annotations.
- Decided by: agent (session, [PR #107](https://github.com/linagora/twake-teams-connect/pull/107)), to be confirmed by the maintainer
- Why: #100 asks that "each reaction the room shows that Teams no longer lists is redacted" and that "A reaction of a linked account, such as one the bridge set for an internal user, never comes back as a ghost's"; a notification names the message, not the reaction, and "GET calls always return the current state of the message" (docs/research/2026-12-07-beyond-plain-text.md, A.3), so the bridge compares what Teams lists with what the room shows; and no Microsoft page maps the legacy types, which #100 asks the bridge to map by a table.
- Scope: the inbox worker's relay (#100).

## 2026-12-07, [Architecture] A reaction from Twake Chat is set in Teams from the link's account, and its redaction takes it back

- Decision: an internal user's reaction to an event the bridge carried either way goes to that Teams message with `setReaction`, its key as the type when it is one whole emoji, from the link's account, paced as a message; the bridge records it by its event, with the event it annotates, the link and its type, an emoji the database holds as the one exception to its ids, and the redaction of that reaction takes it back with `unsetReaction` from the same link only; each queue entry holds its kind, so that a reaction taken back before its turn goes nowhere without a word, a reaction left sending at startup goes again, a call whose answer was lost goes again, and any reaction that does not reach Teams gets the reaction's notice in reply to the annotated event; the redaction of anything else stays out of the queue.
- Decided by: agent (session, [PR #108](https://github.com/linagora/twake-teams-connect/pull/108)), to be confirmed by the maintainer
- Why: #101 asks that "The redaction of that reaction goes with `unsetReaction`, with the same key, from the same link: the bridge keeps each reaction it set" and that "A reaction to an event the map does not hold, or one Teams refuses, gets a notice that it did not reach Teams"; a redacted event keeps no key, so the bridge stores the type it set; the notice answers the message rather than the reaction, which a client shows as no message; and setting or taking back a reaction twice leaves Teams as once (INFERENCE), unlike a message, which a second send doubles.
- Scope: the send queue (#101).

## 2026-12-12, [Infra] The development platform's bridge serves the B2B organization mmmf3da87

- Decision: on the development platform, the bridge serves the Synapse of the B2B organization `mmmf3da87` (`dev.mmm.twake.lin-saas.com`) in place of B2C's `twake-chat` (`dev.twake.lin-saas.com`), from an empty database, `teamsconnect_mmm`, and with app service tokens of its own; its registration enters that Synapse through the chat control plane's tenant values, the Secret `twake-chat-values-mmmf3da87` naming it under `synapse.extraAppServices`, and a forced twake-chat update.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("part sur la B2B et tu créé avec mon accord"), who had the agent create the Secrets, request the forced update in their name and deploy it (cozy-apps !753).
- Why: B2C's Synapse keeps its media in the bucket `twake-workplace-dev-chat`, which does not exist: every upload answered 500 `NoSuchBucket` on 2026-12-07, and the bucket still answered 404 to `head_bucket` from its pod on 2026-12-12, so no image crosses there; the organization's bucket, `twake-chat-b2b-stg`, answers and holds media; the control plane merges a tenant's values over each render, while a render "drops whatever was patched by hand on the tenant's release" (twake-chat-control-plane README, Tenant Values and Tenant Assistants, 5.3.24, read 2026-12-12); and one Synapse per customer organization is how customers run Twake Chat (ADR 039).
- Scope: the development platform's trial, and the registration step of `docs/deploy.md`. The database `teamsconnect` keeps the state of the B2C trials; B2C's `twake-chat` still loads the B2C registration, whose transactions the bridge now refuses, their `hs_token` being the old one.

## 2026-12-12, [Architecture] The bridge reads attached files with an access it asks for apart

- Decision: the sign-in keeps its six scopes. To read a file a Teams user attached to a message, the bridge refreshes the link for `Files.Read.All` and `offline_access` apart from the access of its chats, and stores the refresh token that comes back as it does for the chats; in a tenant whose tenant admin did not consent to `Files.Read.All`, that refresh alone fails, the link keeps working, and the internal user sees the file's name and that it did not cross.
- Decided by: the maintainer, in a session with the agent on 2026-12-12; applied for the port, the simulator and the Graph adapter in [PR #111](https://github.com/linagora/twake-teams-connect/pull/111)
- Why: run R3 (2026-12-12) shows a licence-less guest reads, with `Files.Read.All`, a file a member attached in their 1:1, and run R11 that a refresh for a scope the tenant did not consent to fails with AADSTS65001 while the link's refresh token keeps serving (docs/research/2026-12-06-media-both-ways.md, section 10); asked at sign-in, the scope would stop the links of every tenant whose tenant admin does not consent to it. The runs leave open: R3 read one PNG in a 1:1, and the same reads answered 403 on 2026-12-07 for a cause nobody found; R11 met the refusal with `Notes.Read`, not with `Files.Read.All` in a tenant without its consent, and did not look at how a tenant that consented to the six takes the seventh; and the token of R11's refresh that asked for the files alone carried every scope the tenant consented to, so the access asked apart is no narrower than the chats', and its use is to fail alone where the consent is missing.
- Scope: the TeamsAdapter (#81).

## 2026-12-12, [Architecture] The bridge reads an attached file of 50 MiB at most

- Decision: an adapter reads a file attached in Teams only when its drive item is at most 50 × 1024 × 1024 bytes, and answers UNSUPPORTED for a larger one, which shows by its name like a file the bridge could not read.
- Decided by: agent (session, [PR #111](https://github.com/linagora/twake-teams-connect/pull/111)), to be confirmed by the maintainer
- Why: the development platform's homeserver takes uploads up to `max_upload_size: "50M"`, which Synapse 1.160 reads as 50 × 1024 × 1024 bytes (its `homeserver.yaml` and `parse_size`, read in its pod on 2026-12-12), so a larger file would not reach the portal room; and the bridge holds a file in memory between its download and its upload.
- Scope: the TeamsAdapter (#81).

## 2026-12-12, [Architecture] A file attached in Teams crosses as a file, or as an image for four image types

- Decision: each file a Teams message attaches crosses after the message's text and images, as an event of the Teams user's ghost holding the file's bytes, with the file's name as its body, its media type and its size: an `m.image` for a PNG, JPEG, GIF or WebP file, without its dimensions, and an `m.file`, whose `filename` repeats the name, for any other type. The files that do not cross, for want of the tenant's consent, past 50 MiB, or refused by Teams or by the homeserver, are named in one notice of the bridge bot, in reply to the message's first event. A file that comes with an update of a message the bridge carried crosses then, alone; a file crosses once, by a digest of its attachment id kept with the images the bridge handled, never by its name; while Teams throttles its read or its access, the whole message waits, as for an image.
- Decided by: agent (session, [PR #112](https://github.com/linagora/twake-teams-connect/pull/112)), to be confirmed by the maintainer
- Why: #81 asks that "the ghost uploads each and posts an `m.file` with name, type and size; otherwise the internal user sees the file's name and that it did not cross". The four image types depart from its `m.file`: a picture attached with the paper clip comes as a file (run R3, 2026-12-12: a PNG), and an `m.image` shows it in the room as an image Teams hosts is shown, where an `m.file` leaves it to download; an HEIC photo or an SVG drawing, which a browser may not draw, stays a file. A body equal to the `filename` is a file's name, never a caption (the media note, C.3). A log line, a database row or the homeserver outbox never holds a message's content, so the notice and the event alone carry the name. The type is the one the download answers, which run R3 saw equal to the drive item's for a PNG; no run has read a PDF or a presentation yet.
- Scope: the inbox worker's relay (#81).

## 2026-12-12, [Architecture] The bridge reads an attached file up to the homeserver's upload limit, 100 MiB at most

- Decision: Replaces the decision of 2026-12-12, "The bridge reads an attached file of 50 MiB at most". Before it reads the files of a Teams message, the bridge asks the homeserver its upload limit, `m.upload.size` of `GET /_matrix/client/v1/media/config`, and takes 50 × 1024 × 1024 bytes when it names none; an adapter reads a file only when its drive item is at most that size and 100 × 1024 × 1024 bytes, and answers UNSUPPORTED for a larger one, which the bridge bot's notice names; while the homeserver does not answer, the message waits, as for an upload.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Lire la limite du homeserver", then "Borner à 100 MiB")
- Why: a bound fixed on the development platform's homeserver had the bridge download a file that a homeserver with a smaller limit then refused, and leave out a file that one with a larger limit would take; a client reads the limit in the media configuration, which a reverse proxy may still undercut, its refusal then missing the file as any upload refused for good (docs/research/2026-12-06-media-both-ways.md, C.1); Synapse's `max_upload_size` defaults to 50M (same, C.1, and `synapse/config/repository.py` of 1.160, read 2026-12-12); and the bridge holds each file whole in memory between Teams and the homeserver, in a pod of 1 GiB (`charts/twake-teams-connect/values.yaml`).
- Scope: the inbox worker's relay and the TeamsAdapter (#81).

## 2026-12-12, [UX] A picture attached in Teams shows as an image

- Decision: Confirms, as the maintainer's, the part of the decision of 2026-12-12, "A file attached in Teams crosses as a file, or as an image for four image types", that departs from #81: a PNG, JPEG, GIF or WebP file a Teams user attaches crosses as an `m.image`, which the portal room shows, and any other file as an `m.file`.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Garder m.image"), over an `m.file` for every file as #81 asks
- Why: a picture attached with the paper clip comes as a file, and the trial of 2026-12-12 showed one in Twake Chat as an image (`docs/test-report.md`), where an `m.file` leaves it to download.
- Scope: the inbox worker's relay (#81).

## 2026-12-12, [UX] A Teams message's reactions show on its first event

- Decision: Confirms, as the maintainer's, where the decision of 2026-12-07, "A portal room shows the reactions Teams lists, as each Teams user's ghost's", puts them: a Teams user's reactions to a message show on the first event the message crossed as, its text when it has one, even when its images and files follow as events of their own.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Première bulle"), over the message's last event or each of its events
- Why: one place per message, the one the bridge's replies and notices already answer; in the trial of 2026-12-12 the member's reactions to a text with a PDF showed under the text, where the internal user first looked for them under the file (`docs/test-report.md`).
- Scope: the inbox worker's relay (#100).

## 2026-12-12, [Architecture] An upload the homeserver answers with a server error goes again within the retry bounds of a call to Teams

- Decision: an image or file upload of the inbox worker's relay that the homeserver answers with a `5xx` goes again within `TEAMS_RETRY_ATTEMPTS` and `TEAMS_RETRY_SECONDS`, counted from the notification's first bounded failure, a call to Teams or such an upload, as a call to Teams does; past them the message crosses without that image or file, which the bridge bot's notice tells, and the chat's later messages follow; an upload the homeserver does not answer, or answers with `401`, `408` or `429`, keeps its wait without bound.
- Decided by: agent (session, [#102](https://github.com/linagora/twake-teams-connect/issues/102), whose acceptance criteria name the bound), to be confirmed by the maintainer
- Why: on 2026-12-07 the development platform's Synapse answered `500 M_UNKNOWN` to every upload, its media store's bucket missing, which would have held a Teams message with an image, and every later message of its chat, back without end; a homeserver that restarts answers nothing at all, and must still lose no message.
- Scope: the inbox worker's relay (#102).

## 2026-12-12, [UX] A group chat's portal room is named after its topic, or else after its Teams users

- Decision: the bridge bot creates a Teams group chat's portal room, not as a direct chat, named after the chat's topic, or, for a chat without one, after the display names of its Teams users without a link, in the order Teams lists them, joined by commas, without the "(Teams)" their ghosts carry. The name is set once, when the room is created.
- Decided by: agent (session, #14, whose first criterion names the topic and leaves a chat without one open), to be confirmed by the maintainer
- Why: the name tells the internal user which chat the room mirrors, as a 1:1's does; a topic is the name the chat's members gave it, and without one the Teams users' names tell who writes there, which their ghosts' "(Teams)" in the member list already marks.
- Scope: the inbox worker's relay (#14). A topic changed in Teams after the room's creation waits for a later slice of #14.

## 2026-12-12, [Architecture] The bridge bot holds a group chat's portal room

- Decision: the bridge bot creates a group chat's portal room, where the ghosts of the chat's Teams users join on its invite and the chat's linked internal users share one room. Only the bot invites, its power level of 100 being the one the room's `invite` level asks, and the send queue reads the room's events as the bot. A 1:1's portal room stays the ghost's, as before.
- Decided by: agent (session, #14), to be confirmed by the maintainer
- Why: #14 names the bot as the creator and asks that every member be the bot, a ghost or a linked internal user of the chat, which a member's invite would break, as the black-box suite saw with the preset's own power levels. In a group, the chat's other members may be linked internal users, who have no ghost, or Teams users whose ghost is not in the room yet, so no ghost reads every event.
- Scope: the inbox worker's relay and the send queue (#14).

## 2026-12-12, [Architecture] A file sent from Twake Chat reaches Teams as a link the bridge serves

- Decision: A file an internal user sends in a portal room reaches the Teams chat as a link to it, which the bridge serves at an address no one can guess, for a limited time. The bridge uploads nothing to OneDrive or SharePoint and asks no Files permission to send.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Va pour le lien servi par le pont pour #82"), as the agent recommended, over a file put in the library of a team where the guest account is a member, as R6 did
- Why: a licence-less guest account has no OneDrive and attaches no file from the Teams client (R7); a file of a team's library reaches a member of the team as a file card (R6), but needs `Files.ReadWrite.All`, which a token of the link then carries even when asked for reading only (R11), a team the guest account belongs to, a share to each chat member outside the team, which no run tried, and, for a member of another tenant, that tenant's external sharing settings (`docs/research/2026-12-06-media-both-ways.md`, results of 2026-12-12, afternoon). A link needs no Microsoft permission and is meant to open for a member of any tenant, at the cost of a link rather than a file card in Teams, and of files the bridge keeps until their links expire.
- Scope: #82. How long a link lasts, who may open it, and what the Teams message shows are left to #82's design.

## 2026-12-12, [Architecture] An upload the homeserver keeps refusing stops holding its chat back

- Decision: Confirms, as the maintainer's, the decision of 2026-12-12, "An upload the homeserver answers with a server error goes again within the retry bounds of a call to Teams": an upload answered with a `5xx` goes again within `TEAMS_RETRY_ATTEMPTS` and `TEAMS_RETRY_SECONDS`, 8 attempts and 600 seconds by default, then the message crosses without its image or file, which the bridge bot's notice tells; an upload the homeserver does not answer, or answers with `401`, `408` or `429`, keeps its wait without bound.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("#102 bornes"), as the agent recommended
- Why: the reasons of the decision it confirms: a homeserver that refuses every upload, as the development platform's did on 2026-12-07, no longer holds a chat back, and one that restarts loses no message.
- Scope: the inbox worker's relay (#102).

## 2026-12-12, [UX] A group chat's portal room takes the chat's topic as its name

- Decision: Confirms, as the maintainer's, the decision of 2026-12-12, "A group chat's portal room is named after its topic, or else after its Teams users": the room takes the chat's topic as its name, or, for a chat without one, the display names of its Teams users without a link, joined by commas, and keeps the name set when it was created.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Nom du salon"), as the agent recommended
- Why: the reasons of the decision it confirms: the name tells the internal user which chat the room mirrors.
- Scope: the inbox worker's relay (#14).

## 2026-12-12, [Architecture] Only the bridge bot invites to a group chat's portal room

- Decision: Confirms, as the maintainer's, the decision of 2026-12-12, "The bridge bot holds a group chat's portal room": the bot creates the room and alone invites to it, and the send queue reads its events as the bot, while a 1:1's portal room stays the ghost's.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 ("Bot tient le salon"), as the agent recommended
- Why: the reasons of the decision it confirms: every member of the room is the bot, a ghost or a linked internal user of the chat, and no ghost reads every event of a group's room.
- Scope: the inbox worker's relay and the send queue (#14).

## 2026-12-12, [Architecture] A file URL serves a file sent from Twake Chat to whoever has it, for seven days

- Decision: an `m.file`, `m.video` or `m.audio` an internal user sends in a portal room, or an `m.image` past the 3 MB the bridge sends to Teams, reaches the Teams chat as a message holding the event's caption, if it has one, then the file's name as a link to its file URL, its size and the day the URL expires, in French. A file URL opens the file for whoever has it, without a sign-in and as often as asked, for seven days, a span the bridge admin sets; it stops at once when the internal user deletes the file's event in Twake Chat, and outlives the end of their link. Each opening reads the bytes from the homeserver: for each URL the bridge keeps a digest of its secret, the media, the room, the event and the expiry, never the file's name or bytes, so the decision of 2026-12-12, "A file sent from Twake Chat reaches Teams as a link the bridge serves", no longer costs files the bridge keeps. The browser shows a PDF or a PNG, JPEG, GIF or WebP image, downloads any other type, and runs nothing the file holds. An expired, deleted or unknown URL, and a media the homeserver no longer has, answer one page in French and English with a `404`; a homeserver that does not answer, a page asking to retry, with a `503`. The internal user gets no notice when the file crosses, and one when it does not. The bridge admin can turn file URLs off: no URL is then made, those made stop serving, and the file's author gets a notice. Openings are not limited; a metric counts those served and refused.
- Decided by: the maintainer, in a session with the agent on 2026-12-12 (the framing of #82, sixteen questions), as the agent recommended each time
- Why: a URL that opens for whoever has it needs no Microsoft account, sign-in or consent from a reader of any tenant, where a check of the chat's members would ask each reader to sign in and each partner tenant to consent to the app. Seven days leave a reader time to open the file and bound what a forwarded URL exposes. Reading the bytes from the homeserver keeps one copy, under the homeserver's retention. A Teams preview or a security scanner may open a URL before its reader, a hypothesis no run has checked, so a URL limited in openings could die unread. One page for every dead URL tells nothing to whoever guesses addresses. Teams restricts a chat file to its intended users (S29 of `docs/research/2026-12-06-media-both-ways.md`), which a file URL does not: the bridge admin's switch lets an organization refuse that (ADR 0008).
- Scope: the send queue and a new public route of the bridge (#82); the Ingress opens `/files` beside `/signin` and `/graph`, and `docs/architecture.md` records the route.

## 2026-12-12, [UX] A file URL serves 31 days at most, and its pages tell the reader what to do in French and English

- Decision: `FILE_URL_LIFETIME_SECONDS` takes at most 2,678,400 seconds, 31 days. The page of a URL that serves nothing reads, under the title « Fichier introuvable », « Aucun fichier n’est disponible à cette adresse, qui a pu expirer. Demandez à la personne qui vous a envoyé le fichier de vous le renvoyer. », then the same in English; the page of a URL whose file the homeserver does not serve, under « Fichier momentanément indisponible », the text decided for #82, « Ce fichier est momentanément indisponible. Réessayez dans quelques minutes. », then in English.
- Decided by: the agent, in a session on #124, whose criteria give the default lifetime and the pages' languages but neither a bound nor the words of the `404` page; confirmed by the maintainer on 2026-12-12 ("Décisions"), as the agent recommended
- Why: the Teams message names the day the URL expires without its year, which a lifetime of a month at most leaves plain. ADR 0008 has a dead URL's page tell the reader to ask the sender again; the same page answers an unknown URL, so it says the address may have expired without saying that it existed.
- Scope: the file URLs (#124). Until #126, a homeserver that does not serve the file, a media it no longer has included, gets the second page.

## 2026-12-12, [Architecture] An image past 3 MB crosses at its file URL, and its message gives no size its event understated

- Decision: Replaces the decision of 2026-12-07, "An image sent in a portal room reaches Teams hosted, after its caption, 3 MB at most", for an image past 3,000,000 bytes: it crosses at its file URL, as the decision of 2026-12-12, "A file URL serves a file sent from Twake Chat to whoever has it, for seven days", has it, rather than with a notice in reply. One whose event declares more than the limit is not downloaded; one the bridge finds larger as it downloads it is read no further than the limit, and its message gives no size, since its event gave none or a smaller one. An image of 3,000,000 bytes or less still crosses hosted by Teams.
- Decided by: agent (session, #125, whose criteria send such an image at its file URL without saying what its message gives for its size); confirmed by the maintainer on 2026-12-12 ("Décisions"), as the agent recommended
- Why: the bridge knows a file's size from its event only; a size the event understated is wrong, and the message gives none rather than a wrong one.
- Scope: the send queue (#125).

## 2026-12-12, [Architecture] The redaction of a file's event deletes its file URL, and only a media the homeserver says is gone gets the page of an unknown URL

- Decision: the transaction that applies a homeserver transaction deletes the file URL of each event a redaction in it names, from the same room. The send queue reads the event once more after it saved a URL for it, and deletes the URL if the event was redacted meanwhile. A media the homeserver answers with a `404` or a `410` answers the page of an unknown URL, its record kept until it expires; any other failure of the homeserver answers the page asking to retry, and counts as unavailable.
- Decided by: agent (session, #126, whose criteria end the URL at the deletion and give the purged media the `404` page without saying how the bridge tells it); confirmed by the maintainer on 2026-12-12 ("Décisions"), as the agent recommended
- Why: a redaction that came between the event's read and the URL's save found no URL to delete; an image whose event understates its size keeps that span open for its download, up to 3 MB. The read after the save closes it: a redaction it does not show yet reaches the transactions endpoint once the URL is saved. A `403` or an unknown endpoint may come from the bridge's own setup, which a page saying the file is gone would hide from the admin, while the count of unavailable openings shows it.
- Scope: the file URLs and the send queue (#126).

## 2026-12-12, [Architecture] `FILE_URLS_ENABLED=false` turns file URLs off, and leaves their records to the purge

- Decision: the setting `FILE_URLS_ENABLED`, a boolean, true by default, and `config.fileUrlsEnabled` in the chart, turns file URLs off. Off, the send queue makes no file URL, and the route answers every address under `/files` with the `404` page without reading the store, so that the URLs made before serve nothing; their records stay until the purge or a redaction deletes them, so that turning file URLs on again makes those that have not expired serve again, and the metric counts those openings as not found. A file, a video or a sound then gets the notice `fileNotSent`, in the words #127's criteria give, and an image past 3 MB the notice of its size, as before file URLs: off, this reverses "An image past 3 MB crosses at its file URL" above.
- Decided by: agent (session, #127, whose criteria give the notices but name neither the setting nor what becomes of the records); confirmed by the maintainer on 2026-12-12 ("Décisions"), as the agent recommended
- Why: a boolean named after what it turns on reads plainly in `.env.example` and in the chart's values. Deleting the records at the start would make turning file URLs on again lose the URLs of the last days, which still sit in Teams messages; an organization that wants those gone at once deletes the rows of `file_urls`.
- Scope: the file URLs and the send queue (#127).

## 2026-12-12, [Architecture] A catch-up stores what it reads as notifications without a subscription, the changes Graph would have notified

- Decision: the catch-up stores each change it reads in the inbox as a notification with neither a subscription nor a resource, `inbox.subscription_id` becoming nullable: a message created after the time of linking as `created`, then as `updated` if Teams modified it since, in the order of the changes. A message created before the time of linking is left out. The inbox worker handles them as notifications, and `teams_connect_caught_up_total` counts their outcomes apart from `teams_connect_notifications_total`.
- Decided by: agent (session, #8, whose criteria send what the catch-up reads "to the inbox worker like a notification" without saying how the inbox tells it apart, or which change it stands for), to be confirmed by the maintainer
- Why: the inbox worker already takes a chat's notifications in order, tries them again within bounds and finds a message it carried in the message map: one path relays both. A creation is told by the time of linking rather than by the period's start: a message created in one period and modified after its end, before the read listed its chat, comes in the next period, where an `updated` of a message never carried and older than ten minutes would not be relayed. What a new link brings of its chats is #38's: leaving out the messages from before the link keeps them out whatever `RECONCILIATION_SECONDS`, which the inbox worker's ten-minute rule on updates alone did not. Counting them apart keeps the notifications' counter to what Graph sent, and makes `relayed` the count of the notifications that never came, or came late.
- Scope: the inbox and the catch-up (#8).

## 2026-12-12, [Architecture] A catch-up reads chat by chat, resumes where a pass stopped, and retries as a subscription does

- Decision: a read keeps the end of its period and the chats it has yet to read; each chat's read is stored in the inbox, and the chat struck off, in one transaction, and the cursor moves to a millisecond before the end of the period once the last chat is stored. A pass stops taking chats at half of `WORKER_STUCK_SECONDS`. A chat whose messages Teams refuses to list, does not find or does not support is struck off without them, counted in `teams_connect_catch_up_chats_left_out_total` and logged as an error. A call Teams throttled, or that may pass later, goes again after `Retry-After` or a backoff within `TEAMS_RETRY_ATTEMPTS` and `TEAMS_RETRY_SECONDS`, counted from its first failure since the last read; past them, and after any other failure, the read waits for a backoff that grows from a second up to `RECONCILIATION_SECONDS`, as a subscription's does up to its renewal interval, as long as the link lasts. A read the link's end cuts short counts nothing. The period ends at the database's clock (the bridge's until the second slice of #8), without a margin. `RECONCILIATION_SECONDS` defaults to a day and takes a second at least, for tests.
- Decided by: agent (session, #8, whose criteria move the cursor "once that is stored" without saying how a long read is cut), to be confirmed by the maintainer
- Why: Graph pages each list 1.25 seconds apart, and a link with many active chats may need longer than a pass may run: a read in one piece that never fits would never move its cursor, and would turn live false. Nothing is lost while the cursor stays, so the read never gives up while the link lasts, as a subscription; the retry bounds keep a link whose reads keep failing from calling Teams every minute. A chat that a refusal leaves out is struck off rather than holding back the link's other chats at each attempt, since a refusal comes again (`port.ts`); the counter and the log show it. A failure that may pass later holds the next chats back until the next attempt: a throttling or an outage is seldom one chat's. Whether Graph lists a message only some time after it changed, which a margin would cover, is for the run against a real tenant to tell.
- Scope: the catch-up (#8).

## 2026-12-12, [Architecture] The links made before the catch-up start its cursor at its migration

- Decision: the migration that adds the catch-ups gives each existing link one whose cursor is the moment of the migration, not the time of linking.
- Decided by: agent (session, #8, whose criteria start a new link's cursor at the time of linking, and say nothing of the links that exist), to be confirmed by the maintainer
- Why: a cursor at the time of linking would have the first reconciliation read days of chats, and relay the messages whose notification failed during the trials days later, out of their place in the portal room.
- Scope: deploying #8, on the development platform first.

## 2026-12-13, [Architecture] A created subscription, or a start after a long stop, asks for a catch-up at once

- Decision: the transaction that saves a created subscription asks the link's catch-up for a read at once, with the reason `linking` for the link's first subscription and `resubscription` for any later one. A starting bridge asks for one, `restart`, for each link whose subscription went unrenewed for more than four hours, before its workers run. A request sets the next attempt to now, past any wait for a retry, and one that comes while a failed attempt is put off keeps it. A read answers the requests made by its start and counts under the last one's reason; a request made during a read asks for the next read once it ends. The request and the end of a read's period are by the database's clock.
- Decided by: agent (session, #8, whose criteria ask for a catch-up "after a removed subscription, a relink, or a stop longer than Graph's four hours of retries" without saying how the bridge tells a long stop), to be confirmed by the maintainer
- Why: the subscription manager creates a subscription again whatever ended the one before, Graph's removal or an expiry, which a renewal answered not found tells, so the creation is the one place that sees each case; and a relink makes a new link, whose first subscription comes after the time of linking. The bridge keeps no record of when it stopped, but a subscription renews every 45 minutes by default: one unrenewed for more than four hours tells a stop longer than Graph's retries, which last up to four hours ([Receive change notifications through webhooks](https://learn.microsoft.com/en-us/graph/change-notifications-delivery-webhooks), updated 2026-04-22, read 2026-12-12; that a notification not delivered by then is lost is an inference). The cost is a read after some stops between three and four hours, one at each start when `SUBSCRIPTION_RENEWAL_SECONDS` exceeds four hours, and one per replica that starts before another renewed the subscriptions. A new subscription tells that Teams answers again, so its request goes past a retry's wait. Replicas' clocks may differ, and a request deemed answered by a read that started before it would wait for the next reconciliation: the database's clock is the one they share.
- Scope: the catch-up and the subscription manager (#8).

## 2026-12-13, [Tech] The restart test keeps the simulator's state in a file between two processes

- Decision: the black-box test of a restart (T04) stops the stack's own bridge process with a SIGTERM and starts a new one on the same ports and database. The simulator, which lives in that process, writes what Microsoft holds to `SIMULATOR_STATE_FILE` at its shutdown step and takes it up before any worker runs; every stack sets the file, and the extra processes a test starts go without one.
- Decided by: agent (session, #8, whose criteria ask for "a black-box test [that] stops and restarts the bridge with sends queued and notifications pending or unanswered"), to be confirmed by the maintainer
- Why: the simulator answers the adapter in the process's memory, so a new process would know neither the link's tokens nor its chats, and nothing would cross after the restart; running the simulator in a process of its own would put an HTTP port between the adapter and the simulator for every call, a larger change than the test needs. A second process beside the first, as the other tests start, is no restart: the first one goes on working. Writing the file at every stack's stop checks the state's serialization against every test file. While the bridge is down, so is the simulator: Graph's retry of a notification the stopping bridge left unanswered is played by one Graph holds, then sends after the restart.
- Scope: the simulator and the black-box harness (#8).

## 2026-12-13, [Architecture] A broken link keeps its row until its user relinks it

- Decision: a refresh Microsoft refuses until the user signs in again marks the link broken, on its row (`links.broken_at`), rather than ending it. The bridge bot sends the user, in the direct chat where it confirmed the link, a notice that names the tenant with a new sign-in URL; `status` answers « rompue » for that tenant, and `link` sends a sign-in URL for it again. A broken link asks Microsoft nothing more: the subscription manager and the catch-up pass it over, the inbox worker leaves its notifications pending until the relink, and unlink deletes nothing at Graph for it. A sign-in at that tenant relinks it: the link keeps its id, with its portal rooms and its catch-up's cursor, takes the account that signed in with its refresh token, and its subscription goes back to pending; the manager creates a new one, which asks the catch-up for the messages sent meanwhile (`resubscription`, or `linking` for a link that never renewed one), and the inbox reads the notifications it held with the new access. The subscription before stays at Graph until it expires, a day by default, and the webhook drops its notifications; deleting it at the relink is left to #10's later slices.
- Decided by: agent (session, #10, whose criteria ask that "after relinking, the Teams messages sent meanwhile reach them" and that "Relinking creates a new subscription, then catches up from the link's cursor"), to be confirmed by the maintainer
- Why: ending the link would take with it the cursor and the portal rooms' mappings that bring the messages sent meanwhile once relinked; a state on the row keeps them, and each worker passes a broken link over with one condition. A notification handled unread would be lost once a catch-up had read past its message, as one that stored it in the inbox has: pending, it waits for an access that reads it. Until it expires, the subscription before counts against Graph's quotas for chat messages, 10 subscriptions per user and 10,000 per organization (Change notifications overview, 2026-04-07, cited in feasibility.md). Renewing the subscription before, rather than creating one, would need a catch-up asked for apart, and a renewal Graph refused for a subscription made under the revoked grant would never reach the creation, which only a renewal answered not found leads to. Whether Graph takes a second subscription to the account's chat messages while the one before lives is to check in the next Graph run. Microsoft revokes a guest account's refresh tokens in its home tenant only, not in the tenant that invited it (Refresh tokens in the Microsoft identity platform, updated 2026-12-10, read 2026-12-13): a partner's tenant admin who revokes a guest's sessions, one of #10's causes, may leave its link's refresh token serving, which a Graph run is to check too.
- Scope: links, the sign-in, unlink, the subscription manager, the catch-up and the inbox worker (#10).

## 2026-12-13, [Tech] The token endpoint's error, not its AADSTS number, tells a refresh that needs a sign-in

- Decision: a refresh of the access to a link's chats that the token endpoint refuses with `invalid_grant` or `interaction_required` is the TeamsAdapter's `SIGN_IN_REQUIRED`, on Graph and on the simulator. `invalid_client`, a failure of the bridge's own credentials, and any other refusal stay `REFUSED`. A refresh of the files access breaks no link: it keeps its `UNSUPPORTED` for AADSTS65001 and reads any other refusal as `REFUSED`.
- Decided by: agent (session, #10), to be confirmed by the maintainer
- Why: Microsoft says apps relying on "text or error code numbers will be broken over time", and react to the `error` field (Microsoft Entra authentication and authorization error codes, updated 2026-12-05, read 2026-12-13). There, `invalid_grant` covers a refresh token that is invalid or otherwise unusable, with a new request to the authorize endpoint as the client's action, and `interaction_required` asks for the request again, interactively. The authorization code flow page describes `invalid_grant` for codes only, and names no error for a revoked refresh token (updated 2026-12-05, read 2026-12-13); RFC 6749, section 5.2, counts a revoked refresh token among `invalid_grant`'s causes. That Entra answers a revoked one so is to check in a Graph run. A refusal of the files' scopes alone says nothing of the refresh token, and the refresh of the chats access, which reads a message before its files, tells whether it still serves. The files access's test of AADSTS65001 predates this and leans on a number: the `consent_required` suberror run R11 met could replace it.
- Scope: both adapters' refreshes (#10).

## 2026-12-13, [UX] A message a broken link may have failed gets a notice that asks to relink

- Decision: a message none of the sender's links sent, while one of them was broken, ends `link_broken`, logged as a warning, with a notice in reply that asks the sender to relink, through the sign-in URL the bridge bot sent or `link`, then to send the message again, and that names no tenant and carries no sign-in URL; a reaction keeps the notice of any reaction that did not reach Teams.
- Decided by: agent (session, [PR #137](https://github.com/linagora/twake-teams-connect/pull/137), for #10, whose criteria ask that each message sent while broken "gets a failure notice with the relink prompt" and that "A broken link raises no alert"), to be confirmed by the maintainer
- Why: a group's other members read the notice, a sign-in URL is a secret of the bot's direct chat, and a broken link cannot list the chat's members, so the bridge knows neither the chat's tenant nor, with several links, whether a relink will send the message; one the bridge sent again by itself could reach Teams hours later, when its sender no longer means it.
- Scope: the send queue and the bridge bot's notices (#10).

## 2026-12-13, [UX] A chat request through a broken link names the tenant and asks to relink

- Decision: Replaces the decision of 2026-12-07, "A chat request tries again what Teams throttled, and answers a refusal at once", for a refresh that needs a sign-in: the request is still answered at once, as `link_broken` logged at info level, by a notice in the bridge bot's direct chat that names the link's tenant and asks the user to relink, through the sign-in URL sent there or `link`, then to ask for the chat again.
- Decided by: agent (session, [PR #137](https://github.com/linagora/twake-teams-connect/pull/137), for #10, which #136 left this answer to), to be confirmed by the maintainer
- Why: trying again later never mends a broken link, only its user's sign-in does, and the direct chat is theirs alone.
- Scope: the chat request worker and the bridge bot's notices (#10).

## 2026-12-13, [Architecture] The relink deletes the subscription made before the break

- Decision: Replaces the decision of 2026-12-13, "A broken link keeps its row until its user relinks it", for the subscription made before the break: the relink keeps its id (`subscriptions.replaced_subscription_id`), and the subscription manager deletes it with the new access before it renews or creates the link's subscription, deletes it again at the next renewal when Teams throttled the delete or it may pass later, and leaves to expire one Graph refused otherwise.
- Decided by: agent (session, #10, whose criteria ask that the bridge "deletes its subscription if the simulator still allows it"), to be confirmed by the maintainer
- Why: the refused refresh leaves no access to delete it at the break, and the relink's is the first that can; deleted, it no longer counts for up to a day against Graph's quota of 10 subscriptions per user for chat messages (Change notifications overview, 2026-04-07, cited in feasibility.md), and the next one waits for no delete, since the webhook drops what the one before sends; a Graph run is to check that Graph lets the new grant delete a subscription made under the revoked one.
- Scope: the relink and the subscription manager (#10).

## 2026-12-13, [Tech] The token endpoint's invalid_client is a rejection of the bridge's own credentials

- Decision: Replaces the decision of 2026-12-13, "The token endpoint's error, not its AADSTS number, tells a refresh that needs a sign-in", for `invalid_client`: at a refresh of either access or at a sign-in, it is the TeamsAdapter's `CREDENTIALS_REJECTED` on Graph and on the simulator, which breaks no link.
- Decided by: agent (session, #10, whose criteria ask that "a rejection of the bridge's own credentials" raise an alert, which a broken link does not), to be confirmed by the maintainer
- Why: Microsoft reads `invalid_client` as "Client authentication failed", which "the Application Administrator" mends by updating the credentials (Microsoft Entra authentication and authorization error codes, updated 2026-12-05, read 2026-12-13): no user's sign-in mends it; a Graph run is to check that Entra answers a wrong secret with `invalid_client`.
- Scope: both adapters' token calls (#10).

## 2026-12-13, [Architecture] A rejection of the bridge's own credentials raises an alert

- Decision: each refresh or sign-in that meets `CREDENTIALS_REJECTED` reports a `BridgeCredentialsRejectedError` to Sentry, the bridge's alert, with the link's or the tenant's ids, and a broken link reports nothing.
- Decided by: agent (session, #10, whose criteria ask that "A broken link raises no alert; a rejection of the bridge's own credentials does"), to be confirmed by the maintainer
- Why: only the bridge admin mends the credentials, and no link refreshes or signs in until they do, while a broken link's user mends it from the bridge bot's notice; the report's type names the failure, since Sentry gets no error message.
- Scope: the refreshes, the sign-in and Sentry (#10).

## 2026-12-13, [UX] A sign-in that meets a rejection of the bridge's own credentials asks to come back later

- Decision: the callback answers such a sign-in with the page of a sign-in the bridge could not process, `500` "Connexion impossible pour l’instant", which asks the user to reopen the sign-in URL in a few minutes, rather than the page of a sign-in Microsoft did not confirm, which asks them to reopen it at once.
- Decided by: agent (session, #10, after a review that found the user sent back to a sign-in bound to fail), to be confirmed by the maintainer
- Why: the bridge admin, whom the alert tells, mends the credentials, and a sign-in made before then meets the same rejection; the page exists already, so no text is added.
- Scope: the sign-in callback (#10).

## 2026-12-13, [Tech] A server that closes ends each connection once its answer is sent

- Decision: each server of the bridge, the simulator's included, marks itself closing in Fastify's `preClose` hook, and each answer it gives from then on ends its own connection once sent, with `destroySoon()`, as Node does after an answer that says `Connection: close`.
- Decided by: agent (session, after CI runs of #137 and #139 where the bridge's stop passed its deadline in the step `http`), to be confirmed by the maintainer
- Why: ADR 068 asks that "in-flight webhooks drain" before the database closes, and Node's `server.close()` ends only the connections idle when it starts, so one a homeserver keeps alive stayed open after its answer. Fastify's `forceCloseConnections: true` cuts the requests in flight instead of answering them; ending every idle connection at each answer, as a first version did, cut another answer Node counts as idle while its last bytes still go (a 40 MiB answer arrived cut short in a probe).
- Scope: the bridge's HTTP and metrics servers and the simulator's.

## 2026-12-13, [Tech] Graph's 403 at a subscription's creation is QUOTA_REACHED, whatever its error code

- Decision: the TeamsAdapter answers a `403` to `POST /subscriptions` with `QUOTA_REACHED`, on Graph and on the simulator, without reading its error code; a `403` to a renewal stays `REFUSED`.
- Decided by: agent (session, #10, whose criteria ask that such a `403` be among the "typed failures of their own"), to be confirmed by the maintainer
- Why: Graph refuses a creation past a quota of chat message subscriptions, 10 per user and 10,000 per organization shared by all Teams subscriptions, with `403 Forbidden` (Change notifications overview, updated 2026-04-07, cited in `feasibility.md`); the page names no error code and no run has met the quota, so a `403` with another cause reads as the quota too until a Graph run shows the code to check.
- Scope: both adapters' subscription creation (#10).

## 2026-12-13, [Architecture] A subscription's creation past a quota breaks the link rather than backing off

- Decision: Replaces the decision of 2026-12-07, "A subscription call that will not pass soon backs off up to the renewal interval", for `QUOTA_REACHED`: the subscription manager breaks the link, as a refused refresh does under the decision of 2026-12-13, "A broken link keeps its row until its user relinks it", rather than trying the creation again; the relink makes the subscription again, or breaks the link again while the quota holds.
- Decided by: agent (session, #10, whose criteria ask that such a `403` "breaks the link too, with a message that says so"), to be confirmed by the maintainer
- Why: the quota holds until someone frees it, which neither the bridge nor its user can do, so a backoff would only wait unseen, while a broken link tells its user at once and keeps the cursor that brings the Teams messages sent meanwhile.
- Scope: the subscription manager (#10).

## 2026-12-13, [UX] The notice of a link broken by a quota names the quota and the tenant admin

- Decision: the bridge bot's notice says that Teams refuses to send the bridge the messages of the user's Teams chats, as it does when a quota of Microsoft's is reached, for their account or for the tenant; it asks them to tell the tenant admin (« l’administrateur du tenant »), then to relink once the quota is freed, through the sign-in URL it gives, as the notice of any broken link does.
- Decided by: agent (session, #10, whose criteria ask for "a message that says so"), to be confirmed by the maintainer
- Why: a relink before then breaks the link again, and the user cannot free a quota; that the tenant admin can, by removing the apps that hold subscriptions, is a hypothesis no run has checked, and since any `403` at a creation reads as the quota, the notice gives the quota as the known cause of such a refusal rather than as a fact.
- Scope: the notices of broken links (#10).

## 2026-12-13, [Tech] Graph's 401 on a call is SIGN_IN_REQUIRED, a claims challenge included

- Decision: the TeamsAdapter answers a `401` from Graph with `SIGN_IN_REQUIRED`, the failure of a refused refresh, on Graph and on the simulator, with or without a claims challenge in its `WWW-Authenticate` header, whose `error` the Graph adapter logs; the simulator can answer a call with a plain `401` or with a claims challenge; the token endpoint's `401` without `invalid_client` stays `REFUSED`, on the simulator too.
- Decided by: agent (session, #10, whose criteria ask that "a `401` with or without a Continuous Access Evaluation challenge" be among the "typed failures of their own"), to be confirmed by the maintainer, who chose in a session with the agent on 2026-12-13 ("Défi CAE") that the simulator play a claims challenge all the same, where the agent recommended leaving it out
- Why: Graph answers `401` when the "required authentication information is either missing or not valid for the resource" (Microsoft Graph error responses, updated 2025-08-06, read 2026-12-13); in the contract run of 2026-12-13 against the test tenant, it answered a read, a send and a subscription's creation with an access token it never issued `401`, code `InvalidAuthenticationToken`. The access token a pass uses comes from a refresh made at its start, so only a sign-in of the link's user mends it, as for a refused refresh: a failure of its own for a `401` would part two cases every worker treats alike. A claims challenge comes with `401 Unauthorized` and `error="insufficient_claims"`, and Graph sends one "only if the calling client app declares that it's capable of handling them" (Claims challenges, updated 2026-12-05, read 2026-12-13), which the bridge does not: the simulator's claims challenge plays a case Graph should not send the bridge, so that a test shows one sent all the same breaking the link, as #10 asks. The token endpoint's `401` belongs to a client that failed to authenticate (RFC 6749, section 5.2), the bridge, not a link.
- Scope: both adapters' reading of Graph's answers, and the simulator's scripted faults (#10).

## 2026-12-13, [Architecture] A call Graph answers 401 breaks the link, in the TeamsAdapter the workers share

- Decision: Replaces the decisions of 2026-12-07, "A notification's bounds count from its first failure at Teams", of 2026-12-07, "A Teams message's images follow its text, one m.image each", of 2026-12-12, "A file attached in Teams crosses as a file, or as an image for four image types", of 2026-12-12, "A catch-up reads chat by chat, resumes where a pass stopped, and retries as a subscription does", and of 2026-12-13, "A chat request through a broken link names the tenant and asks to relink", for a call Microsoft answers `SIGN_IN_REQUIRED`: the workers share one TeamsAdapter that breaks the link of the account whose call it was, as a refused refresh does, with the same notice (`makeLinkBreakingAdapter`, in the link module). Each worker treats the failure as a broken link's: the inbox's notification waits for the relink, its images and files included, rather than failing or crossing without them; a send ends `link_broken`, with the notice that asks to relink; a `chat` request gets the answer that names the tenant; the catch-up keeps the chat it was reading for after the relink, rather than striking it off; the subscription manager ends its pass there, keeping the id of the subscription a relink replaced, for the next relink to delete. A pass checks the access it cached against the link's row before each use. The bridge breaks at the first `401`, without a refresh and a second try.
- Decided by: agent (session, #10, whose criteria ask that "a `401`, a Continuous Access Evaluation challenge included, marks the link broken"), to be confirmed by the maintainer, who chose in a session with the agent on 2026-12-13 ("401") the break at the first `401`, as the agent recommended
- Why: the calls that take a link's access sit in eight files, and a break at each would leave the next one to forget it; the shared adapter lists each operation, so that one the port gains must say whether its refusal breaks the link, and it breaks the link after the call, in a transaction of its own; no worker calls the adapter within a transaction, so it waits for none of theirs. The access a pass uses comes from a refresh at its start, so a second try would mostly meet the same refusal; it would mend only a refusal a new access token passes, which no fact on hand describes for a client without claims challenges. A pass that kept its access after the break would send the refused token again, and, after a relink made meanwhile, break the link once more: the check costs a read of the link's row per use. A refusal of the files access at the token endpoint still breaks no link (decision of 2026-12-13, "The token endpoint's error, not its AADSTS number, tells a refresh that needs a sign-in"); Graph's `401` to a file's read refuses the account's session, as for any other call.
- Scope: the link module, the inbox worker, the send queue, the chat requests, the catch-up and the subscription manager (#10).

## 2026-12-13, [Architecture] A Teams reaction to an event redacted in the portal room does not cross

- Decision: before it shows the first of a message's reactions the portal room does not show yet, the bridge reads the event the message map holds for the message, as the room's ghost in a 1:1 and as the bridge bot in a group; when a redaction emptied it, none of those reactions crosses, and the bridge logs `reaction not shown` at info with the ids, the event's included, and the reason `event redacted`; the notification's outcome stays `unsupported`, as for a reaction to a message the map does not hold. An event the homeserver refuses to serve for good takes none either, logged at warn. A transient failure of the read postpones the notification. A reaction the room shows already and Teams no longer lists is still taken back. The bridge bot's notice, the event of a message of which nothing else crossed, still takes reactions.
- Decided by: agent (autonomous run, #147, whose criteria ask that such a reaction "does not cross, and the bridge logs it with ids"), to be confirmed by the maintainer
- Why: in run R17, on 2026-12-13, the bridge put a Teams member's reactions on an event the internal user had deleted in Twake Chat, where nothing shows them (`docs/research/2026-12-07-beyond-plain-text.md`); the Teams message stays, since a deletion in Twake Chat does not reach Teams. The homeserver holds whether an event was redacted, whoever redacted it: a record the bridge kept from the redactions its transactions bring would miss one that came before the message map held the event, as while the send queue was sending it, and would need a migration. A redacted `m.room.message` keeps no content key ("The content object must also be stripped of all keys, unless it is one of the following event types", Matrix specification v1.19, Room version 11, Redactions, read 2026-12-13), which tells it from a notice; `unsigned.redacted_because` is what servers "should include", where the stripping is a must. The bridge bot reads in a group, as the send queue does, since a reacting member's ghost may be outside the room. The read comes only when a reaction is to show, not at each notification of the message.
- Scope: the reactions Teams users set, shown in portal rooms (#147).

## 2026-12-13, [Tech] The simulator deletes an account as Entra refused a disabled one

- Decision: the simulator's control surface deletes an account, a guest account included: the simulator's sign-in page refuses it from then on, as an unknown account, while an account made later with its address signs in; a code issued to it before redeems no more; its refresh answers `invalid_grant`, whatever revocation did to its refresh tokens; its access tokens keep serving, and its chats keep it. #10 keeps no refusal of a guest account's refresh after a set time: the simulator does not play one.
- Decided by: agent (autonomous run, #10, whose criteria ask that "the simulator can revoke a link's tokens, delete a guest account and refuse a link's refresh after a set time"), to be confirmed by the maintainer, who chose in a session with the agent on 2026-12-13 ("Suppression seule") the deletion alone, the refusal after a set time leaving #10
- Why: no run deleted a guest account; in the run of T05, on 2026-12-13, Entra answered the refresh of a disabled one `invalid_grant`, which the bridge reads as a refresh that needs a sign-in (decision of 2026-12-13, "The token endpoint's error, not its AADSTS number, tells a refresh that needs a sign-in"), so the simulator answers a deleted one the same, and the link breaks at its next refresh; what Teams does with a deleted account's chats and access tokens, no fact on hand says, so the simulator leaves them as they were. Run I8 saw the guest account's refresh token, renewed every 45 minutes, serve 190 hours with no sign-in (`docs/feasibility.md`, §8.5): no fact on hand shows a refresh refused after a set time, and a simulator that played one would test a case Microsoft was not seen to make.
- Scope: the simulator's Microsoft side and its control surface (#10).

## 2026-12-13, [UX] A message deleted in Teams disappears from the portal room

- Decision: Replaces the decision of 2026-12-07, "An update of a Teams message shows the images it did not show yet", for a deletion, which waited for #11: when a Teams user deletes in Teams a message the bridge relayed, the ghost that posted its events redacts each of them, its text, images and files, once, and each reaction the portal room shows of it is taken back; the bridge bot's notices about the message stay. A deletion of a message the bridge sent from Matrix, or never relayed, changes nothing in the portal room.
- Decided by: the maintainer, in a session with the agent on 2026-12-13 ("Il disparaît aussi"); the reactions and the bridge bot's notices, the agent (autonomous run of 2026-12-13), to be confirmed by the maintainer
- Why: a message its writer deleted is gone for the chat's members in Teams, and the internal user should not read what the others can no longer read; a redaction is the Matrix gesture that empties an event while the timeline keeps its place. The ghost may redact its own events in a 1:1 and in a group alike, while in a group it holds no power over the bot's notices.
- Scope: the inbox worker's handling of a Teams message (edits and deletions, child of #98).

## 2026-12-13, [Architecture] The bridge reads a deletion as Teams serves the message, and records the redaction

- Decision: whatever the change type of its notification, a message read with a `deletedDateTime` is a deleted one. The bridge records the redaction time on the message map before the first redaction, then reads each of the message's events, as the room's ghost in a 1:1 and as the bridge bot in a group, as for a reaction, to leave the bot's notices and events a redaction emptied already, redacts the others, and takes back the message's reactions last; a later notification of the deletion redacts what is left, and counts duplicate when nothing was. An event the homeserver refuses to serve or redact for good stays, logged at warn, and the others go. Each redaction's transaction id derives from the message's and the event's.
- Decided by: agent (autonomous run of 2026-12-13, edits and deletions, child of #98), to be confirmed by the maintainer
- Why: in run R16, on 2026-12-13, Graph notified a deletion and its undoing `deleted`, then `updated`, and served the deleted message with an empty body, no attachment and a deletion time (`docs/research/2026-12-07-beyond-plain-text.md`); a notification may come late or twice, so the message as served, not the change type, says whether it is deleted. The message map keeps no sender per event, and a read tells the bot's notice from the ghost's events without a migration of each row; the bridge bot may be outside a 1:1, where the ghost is not. A redaction recorded only once done would leave a message lost when its deletion is undone after a stop amid the redactions; recorded first, it posts the message again, beside the events not yet redacted, a rarer and visible fault. The reactions go last, so that a failure there does not hold the redactions back.
- Scope: the inbox worker and the message map (edits and deletions, child of #98).

## 2026-12-13, [Tech] The simulator deletes a message as Graph served one in run R16

- Decision: the simulator's control surface deletes a message and undoes the deletion; it notifies the first `deleted` and the second `updated`, serves a deleted message with an empty body, no attachment and its deletion time, and leaves it out of a chat's list, as the Graph adapter does; once the deletion is undone, it serves the message whole again.
- Decided by: agent (autonomous run of 2026-12-13, edits and deletions, child of #98), to be confirmed by the maintainer
- Why: these are the notifications and the read run R16 saw on 2026-12-13 (`docs/research/2026-12-07-beyond-plain-text.md`). The run did not read the message again once the deletion was undone: that Graph serves it whole then is a hypothesis, which the maintainer's choice to post it again rests on, and which a run on the development platform checks.
- Scope: the simulator's Microsoft side and its control surface (edits and deletions, child of #98).

## 2026-12-13, [Architecture] An undone deletion posts the message again as new events

- Decision: when a message the bridge redacted for its deletion is read again without a deletion time, the bridge posts it again whole, its text, images and files, as new events of its writer's ghost, whose transaction ids add the time of the last redaction; the message map then points to the new events and the reactions show anew on them, a reaction's transaction id holding the event it annotates.
- Decided by: the maintainer, in a session with the agent on 2026-12-13 ("Republier le message"); the transaction ids, the agent (autonomous run of 2026-12-13), to be confirmed by the maintainer
- Why: Matrix cannot undo a redaction, so the message comes back as new events at the end of the timeline. The homeserver keeps a transaction id for a while and answers a repeated one with the event it made, which here would be the redacted one: the redaction time sets the new events apart, while staying the same across a repeated attempt of the same post.
- Scope: the inbox worker, the message map and the reactions shown in portal rooms (edits and deletions, child of #98).

## 2026-12-13, [Ops] A tenant admin disables a guest account to cut its link, and the bridge stays as it is

- Decision: `docs/setup-m365.md` tells the tenant admin to disable an internal user's account in Microsoft Entra to cut their link, and that revoking its sessions did not; the bridge keeps breaking a link at a refresh Entra refuses, and adds no check of its own.
- Decided by: agent (autonomous run of 2026-12-13, #148), to be confirmed by the maintainer
- Why: in the runs of 2026-12-13, disabling the guest account broke the link at the next refresh, while after a revocation of its sessions the link's refreshes went on for 115 minutes; Microsoft documents that a revocation does not reach a B2B user's refresh tokens in the tenant that invited it, and counts a guest who signs in with an email one-time passcode among B2B collaboration users (`docs/research/2026-12-13-session-revocation.md`). The bridge refreshes each link at least every 45 minutes, when it renews its subscription, so a disabled account's link breaks within that time without a new mechanism.
- Scope: the tenant admin's documentation (#148).

## 2026-12-13, [Tech] The simulator edits a message's text as the chatMessage resource documents it

- Decision: the simulator's control surface edits a message's text: it replaces its body, sets its last edit time and notifies `updated`.
- Decided by: agent (autonomous run of 2026-12-13, edits and deletions, child of #98), to be confirmed by the maintainer
- Why: the resource's page documents `lastEditedDateTime`; no run has yet edited a message and read the notification Graph sends, which a run on the development platform checks.
- Scope: the simulator's Microsoft side and its control surface (edits and deletions, child of #98).

## 2026-12-13, [UX] A Teams user's edit of a message's text shows in the portal room

- Decision: Replaces the decision of 2026-12-07, "An update of a Teams message shows the images it did not show yet", for an edit of a message's text, which waited for #11: when a Teams user edits in Teams the text of a message the bridge relayed, the ghost that posted it sends a replacement of its text event with the new text, once per edit. An edit that leaves the text as it was, or of a message whose text did not cross, or that takes all its text away, changes nothing, and no notice says so until #11 announces what does not cross; the images and files an edit adds cross as with any update, and those it takes away stay. An edit of a message the bridge sent from Matrix changes nothing in the portal room.
- Decided by: the maintainer, in a session with the agent on 2026-12-13 ("Il est modifié aussi"); the edits that change nothing and the images and files, the agent (autonomous run of 2026-12-13), confirmed by the maintainer on 2026-12-13 ("Garder", "Garder, avis dans #11"), as the agent recommended
- Why: the internal user should read what the chat's members read in Teams, and a replacement is the Matrix gesture that changes the text an event shows while the timeline keeps its place (Matrix specification v1.19, Event replacements, read 2026-12-13). A replacement emptying the text would show an empty message, and Matrix cannot take back an image or a file without redacting it.
- Scope: the inbox worker's handling of a Teams message (edits and deletions, child of #98).

## 2026-12-13, [Architecture] The bridge reads an edit by its last edit time, against the text the room shows

- Decision: a message read with a last edit time later than the one the message map holds for it, or none, is a new edit. The bridge reads the message's first event, as for a deletion, then compares the message's text with the text the event shows, the latest replacement the homeserver bundles with it or its own; when they differ, the ghost that posted the event sends the replacement, with a transaction id derived from the message's, the event's and the edit time, and the message map records that time. An edit that changes nothing is logged with its reason and recorded the same way, and so is one the homeserver refuses for good, which counts failed. A deletion of the message redacts the replacements of its text too, as the relations endpoint lists them, before the message's events, since Synapse lists no replacement of a redacted event.
- Decided by: agent (autonomous run of 2026-12-13, edits and deletions, child of #98), to be confirmed by the maintainer
- Why: Graph documents `lastEditedDateTime` as the "Timestamp when edits to the chat message were made" ([chatMessage](https://learn.microsoft.com/en-us/graph/api/resources/chatmessage), updated 2026-08-05, read 2026-12-07), and `lastModifiedDateTime` as moving "when a reaction is added or removed": that a reaction leaves the edit time as it was is inferred, and the edit time then tells an edit from a reaction or a repeated notification. The homeserver gives an event with "the most recent valid replacement event" under its `unsigned` field, and a redaction of the event leaves its replacements, "the subsequent edits are not actually redacted themselves" (Matrix specification v1.19, Event replacements, read 2026-12-13): the message map keeps no text, which logs and the database never hold, and a deleted message's last text would otherwise stay in the room, for a search to find. A refusal for good recorded as handled lets the message's later updates, as its reactions, cross. That Graph notifies an edit `updated` is inferred, not seen in a run, and whether Teams marks as an edit the update that brings a pasted image is not known: the new images and files of an update cross either way.
- Scope: the inbox worker, the message map and the homeserver gateway (edits and deletions, child of #98).

## 2026-12-13, [Product] A portal room opens with the chat's twenty latest messages of the last thirty days

- Decision: the portal room a Teams message opens shows first the chat's messages Teams lists before that message, the twenty latest at most, of the last thirty days, oldest first, each by its writer's ghost and at its Teams time; each crosses as a notified message does, its images, files, quote of an earlier one and reactions included. System events, deleted messages, the messages of linked internal users, which wait for #7, and those of people no longer in the chat, whom the chat's members do not list, are left out. A room the chat command opens, where the internal user writes first, and a room opened before this change show none, and a history still to come stops, what is left of it untold, once the internal user writes in the room or the chat command opens it.
- Decided by: agent (autonomous run of 2026-12-13, recent history, child of #98), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: the maintainer added recent history to the proof of concept on 2026-12-07 without a number of messages or a period. Twenty fit one page of Graph's list, whose `$top` is 50 at most, and keep the import short, since the inbox worker reads one notification at a time and a pasted image takes 1.2 seconds to read; thirty days are #38's period for a recent chat. A history posted after the internal user's first messages would show after them: the chat command's room imports none until a later slice imports it when the room opens, and a history a failure held back amid it stops when they write.
- Scope: the inbox worker's handling of the message that opens a portal room (recent history, child of #98).

## 2026-12-13, [Architecture] The history is listed once, when its portal room opens, and posted with the application service's timestamps

- Decision: before the Teams message that opens a portal room, the bridge lists the chat's latest messages created before it, in one call (`listRecentMessages`, `$filter` on `createdDateTime lt`, `$orderby=createdDateTime desc`), and posts each as a notified message, each event carrying its Teams time through the application service's `ts` parameter; a room opened by a message of the history waits with its history pending, which `portal_rooms.history_imported_at` records once the history is over, or stopped; the column's default, the time of the insert, gives a room a bridge of the build before inserts during a rollout no history to post. A failure that may pass later holds the opening message back, and its next attempt goes on, the message map telling the messages that crossed already; a listing Teams refuses, or throttles past the retry bounds, opens the room without its history. `teams_connect_history_messages_total` counts the messages by outcome.
- Decided by: agent (autonomous run of 2026-12-13, recent history, child of #98), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: Synapse adds an event after the room's existing ones whatever its time, and removed the batch import of MSC2716 in 1.87.0, so the history can go only when the room opens and before any message; `ts` gives each event its Teams time, a client keeping the order the homeserver added them in (docs/research/2026-12-07-beyond-plain-text.md, C.2). A single page read when a room opens is no polling, as the note infers, and Graph documents `lt` on `createdDateTime` with a matching `$orderby` (List messages in a chat, updated 2025-07-23, read 2026-12-07). Runs R14 and R15 check the list as a guest account reads it and what Twake Chat shows of the backdated events.
- Scope: the inbox worker, the portal rooms, the homeserver gateway and the TeamsAdapter (recent history, child of #98).

## 2026-12-13, [Product] A group's portal room follows the chat's members, and removes an internal user the chat no longer holds

- Decision: when Teams reports members added to a group chat or removed from it, and when a message brings someone the room does not hold yet, the group's portal room follows the chat's members: the ghost of a Teams user without a link joins, a linked internal user is invited unless they left the room themselves, a ghost whose Teams user left goes, and an internal user with a link whose Teams account the chat no longer lists is removed from the room by the bridge bot; one without a link, as after unlink, stays. An internal user who links once the room exists is invited with the next message a Teams user writes there, and the ghost their account had there leaves.
- Decided by: agent (autonomous run of 2026-12-13, #16, first slice, and #14's late links), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: #16 asks that "a removed member leaves the room", and the room mirrors the chat, whose members it shows; an internal user removed from the chat would otherwise read a room whose messages no longer reach them nor come from them. The system events the subscription reports already reach the bridge; reading the room's members, as the bot that created the room and alone invites there, avoids a record of its own.
- Scope: the inbox worker's handling of system events and of group messages, the portal rooms and the homeserver gateway (#16).

## 2026-12-13, [UX] An edit, a deletion or a message Teams will not see gets a notice in reply

- Decision: the bridge bot answers, in reply to the message it concerns, an internal user's edit of a message the bridge sent to Teams, or tries to, "Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé." ; a deletion of one it sent, is sending, or whose send Teams did not confirm, "Ce message n’a pas été supprimé dans Teams : vos interlocuteurs Teams le voient toujours." ; and a location, a sticker or a poll, "Ce message n’a pas été envoyé dans Teams : la passerelle n’y transmet pas ce type de message." A message whose send failed, which its own notice answered, gets no notice for its edit or deletion, and a reaction taken back, which crosses, none. No notice names the message's content.
- Decided by: agent (autonomous run of 2026-12-13, #11, whose body the maintainer asked the agent to reframe on what still does not cross), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: Teams' edit and deletion need `Chat.ReadWrite`, outside the sign-in's scopes (docs/research/2026-12-07-beyond-plain-text.md, B.4 and B.5), and a poll waits for #120: an internal user whose change the Teams members never see should know it, as #11 asks. A deleted file's message stays in Teams, but its file URL ends with the deletion, so the notice tells of the message rather than of its file. A reply to the message shows which one the notice concerns without quoting it; the notices go through the homeserver outbox, in the transaction that reads the change, as the send queue's own notices do.
- Scope: the send queue's transaction handler and the notices (#11, first slice).

## 2026-12-13, [UX] A Teams edit the portal room cannot show gets a notice in reply

- Decision: Replaces, for these two cases, the clause "no notice says so until #11 announces what does not cross" of the decision of 2026-12-13, "A Teams user's edit of a message's text shows in the portal room": when a Teams user's edit takes all the text of a message away, or edits a message whose text did not cross, as an image alone, the bridge bot answers in reply to the message's first event "Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir." An edit that leaves the text as it was gets none, nor does a message whose first event is a notice of the bot's own, and the notice stays when the message is deleted, as the bot's other notices about it do. A message that crosses with an edit already made records that edit as handled, so that no later update reads it as a new one.
- Decided by: agent (autonomous run of 2026-12-13, #11), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended; the maintainer chose on 2026-12-13 that the notice for edits that change nothing in the room belongs to #11 ("Garder, avis dans #11").
- Why: the room keeps showing the message as it was, and the internal user should know that its Teams members now read another; an edit that changes nothing visible, as one of its attachments alone, tells nothing worth a notice. The notice names no content, as #11 asks, and "ouvrez Teams" is the wording of the notices for images and files that did not cross.
- Scope: the inbox worker's handling of a Teams edit (#11, second slice).

## 2026-12-14, [UX] A part of a Teams message the bridge cannot show, as a card, gets a notice

- Decision: a Teams message attachment whose content type is neither a file's, `reference`, nor a quote's, `messageReference`, as a card, a forwarded message, a meeting or a tab, gets at the message's first relay, a history's included, a notice of the bridge bot, "Un élément d’un message envoyé dans Teams, une carte par exemple, ne peut pas être affiché ici : ouvrez Teams pour le voir.", in reply to what crossed of the message, or alone, standing for it, when nothing else did. A message that holds nothing but such an attachment then opens its portal room, as one whose only image did not cross does, where #11's draft asked for a notice only once the room exists. A message without a Teams user as its writer, as an app's, crosses not at all, its cards included.
- Decided by: agent (autonomous run of 2026-12-13, #11, third slice), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: such a message was counted unsupported and left out, so the internal user never learned that a Teams member sent something. Graph lists these attachment types beside files and quotes (docs/research/2026-12-06-media-both-ways.md, A.1, 5), and the notice follows the images' and the files' that did not cross. Counting by content type leaves out a file reference Teams has not filled yet, which a pasted image, a OneDrive file (2026-12-12), may be at its message's first read, so that it draws no notice before its image comes.
- Scope: the inbox worker's relay of a Teams message and of a history, and the TeamsAdapter's message (#11, third slice).

## 2026-12-14, [Architecture] The bridge reads profile photos with an access it asks for apart

- Decision: the sign-in keeps its six scopes. To read a Teams user's profile photo, `GET /users/{id}/photo/$value`, the bridge refreshes the link for `User.ReadBasic.All` and `offline_access` apart from the access of its chats, as it does for `Files.Read.All`, and stores the refresh token that comes back; in a tenant whose tenant admin did not consent to `User.ReadBasic.All`, that refresh alone fails, UNSUPPORTED, the link keeps working, and the ghosts keep the letter placeholder. A Teams user without a photo reads NOT_FOUND.
- Decided by: the maintainer, in a session with the agent on 2026-12-14 ("À part, comme Files"), as the agent recommended
- Why: run R12 shows that the guest account reads a member's photo with `User.ReadBasic.All`, and not with the six scopes, which Graph answered 403 `ForbiddenByPolicy` (docs/research/2026-12-07-beyond-plain-text.md, section 10); asked at sign-in, the scope would stop the links of every tenant whose tenant admin does not consent to it, as the decision of 2026-12-12 on files says of `Files.Read.All`. The runs leave open: R11 met the refusal of a scope without consent with `Notes.Read`, and no run refreshed for `User.ReadBasic.All` in a tenant without its consent; R12 saw that scope, consented to while the link existed, missing from a refresh with the six scopes, then in the tokens after a refresh that asked for it by name, without telling whether that request or the two minutes between them put it there.
- Scope: the TeamsAdapter and its two adapters (#168, first slice); the ghosts take the photos in the second slice.

## 2026-12-14, [Product] Every ghost of a portal room shows its Teams user's photo, read again each day

- Decision: each ghost that takes its name in a portal room, in a 1:1 or a group chat, one added later, one who never wrote and one of a 1:1 the `chat` command opened included, shows its Teams user's profile photo there, as the `avatar_url` of its member event, set as its name in the room is. A process reads each photo once, keeps its content URI and a digest of its bytes in memory, and reads it again once `PHOTO_REREAD_SECONDS` have passed, a day by default, with the next message, change of members or `chat` command of a chat where the ghost is; the ghost uploads it again only when its bytes changed, and a photo Teams no longer serves takes the avatar away. A link reads the photos of its own tenant's Teams users only. Without a photo to show, the ghost keeps the letter placeholder.
- Decided by: the maintainer, in a session with the agent on 2026-12-14 ("Tous ceux nommés", "En mémoire, toutes les 24 h"), as the agent recommended; the member event and the digest, the agent
- Why: the photos tell who writes, as in Teams; a member event's avatar passes by Synapse whatever `enable_set_avatar_url` says, as its display name does where the platform refuses global names, and Twake Chat draws it (docs/research/2026-12-07-beyond-plain-text.md, C.1). Memory spares a migration; a restart reads and uploads each photo once more, and a photo changed in Teams shows within a day of the change, with the chat's next message.
- Scope: the inbox worker's relay and its following of a group's members, the chat request worker, the ghosts and the homeserver gateway (#168, second slice).

## 2026-12-14, [UX] A 1:1's portal room takes its Teams user's photo as its avatar

- Decision: the ghost that created a 1:1's portal room gives the room its Teams user's photo as its avatar, an `m.room.avatar` event, whenever it gives its own member event the photo, and takes it away with it; a group's portal room, which no one photo stands for, gets none.
- Decided by: the maintainer, in a session with the agent on 2026-12-14 ("Oui"), as the agent recommended after run R13
- Why: in run R13, Twake Chat on the web drew the member event's avatar beside the ghost's messages and the letters of its name in the room list and the room's header, which a room's avatar fills; the ghost, as the room's creator, may send that event.
- Scope: the photos the inbox worker's relay and the chat request worker show in a 1:1's portal room, the ghosts and the homeserver gateway (#168, after the second slice).

## 2026-12-14, [UX] A portal room opens with a notice of what does not cross

- Decision: the bridge bot's first message in each portal room it opens, a 1:1, a group chat or a 1:1 the `chat` command opens, before the room's history and the message that opens it, is one opening notice, the same for every room: "Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les modifications et suppressions faites ici, les sondages, autocollants et localisations, ni les cartes et autres éléments propres à Teams." The portal room records when the notice settled, so that it goes once. A failure of the notice that may pass holds the message that opens the room back until a later attempt posts the notice first. A portal room opened before this build gets no notice, which would come after its messages.
- Decided by: the maintainer, in a session with the agent on 2026-12-14 ("Garder" for the text, "Oui" for its place and its reliability), as the agent recommended
- Why: the notices of #11 tell what did not cross of a given message; the room's first message tells the internal user, before anything crosses, what never does. One text fits every room: "les anciens messages" holds for a room the `chat` command opens, which imports no history, as for one whose history stops at twenty messages of thirty days. Holding the message back keeps the notice first, which Synapse would otherwise place after the events it already has.
- Scope: the portal rooms and the homeserver gateway's notices (#11, last slice); #38 asks the rooms it opens at link time to open with it.

## 2026-12-14, [Architecture] The opening notice waits for the bot, gives way to the internal user, and takes the history's time

- Decision: in a 1:1's room, a failure of the bridge bot's join that may pass holds the message that opens the room back while the opening notice waits, as a failure of the notice does. A refusal for good, of the join or of the notice, is logged, `opening notice not sent`, and settles the notice: the room goes on without it, and no later message tries it again. Once the internal user writes in a room whose notice still waits, the notice stops, as the history does. In a room a message of the history opens, the notice carries the millisecond before that message's Teams time, through the application service's `ts`.
- Decided by: agent (session of 2026-12-14, #11, after the review of the change), confirmed by the maintainer on 2026-12-14 ("Confirmer"), as the agent recommended
- Why: the notice needs the bot in the room, and a homeserver that refuses it for good would refuse it at every message. The internal user, whom the room invites when it is created, can write while a held notice waits, and the notice would then come after their message, which the maintainer's decision rules out for the rooms opened before it. How Twake Chat orders events whose `origin_server_ts` goes back is not known yet (R15): with the history's time, the notice comes first whether a client orders events as the homeserver added them or by their time.
- Scope: the portal rooms and the send queue's transaction handler (#11, last slice).

## 2026-12-14, [Product] A new link opens the portal rooms of its chats of the last thirty days, with their history

- Decision: a new link's `linking` catch-up read, a link's made again after unlink included, lists in its one call the chats whose last message came in the thirty days before the link, and stores for each, in the inbox, a `recent_chat` entry ahead of the chat's changes. The inbox worker opens, under the chat's lock, the portal room of each chat the bridging rule bridges, as a Teams message opens one: its opening notice, then its history, the twenty latest messages of the thirty days before the read, and the room with its notice alone when no message of the history crosses, as when only the internal user wrote. A chat with a portal room already gets no second one and no history; a group's room invites the internal users who linked since. The bridge caps neither the chats a link opens nor their reads.
- Decided by: the maintainer, in a session with the agent on 2026-12-14 ("Entrée « ouverture »", "Oui, avis seul", "Aucun pour le PoC"), as the agent recommended; the invites of a group's room, the read of a chat without a message since the link spared, and the retry that goes on with what a failure held back, the agent after the review of the change, confirmed by the maintainer on 2026-12-15 ("Confirmer"), as the agent recommended
- Why: an internal user who links finds the chats they had, with their context, and can write first in one; the trial of 2026-12-14 showed that a guest account added to a chat reads nothing older than its addition (#164), so the history counts most for the chats the user had before linking. An inbox entry keeps the room's opening in the chat's order with its notifications, and reuses the opening and the history of a room a Teams message opens; opening on the latest message alone would open nothing for a chat whose internal user wrote last. A cap waits for a measure of the reads a link costs.
- Scope: the catch-up's `linking` read, the inbox and the opening of portal rooms (#38).

## 2026-12-15, [Product] Double puppeting comes in three slices

- Decision: #7 ships as three pull requests, in this order: the double-puppeting registration, with the refusal of a link it does not cover; a message a linked internal user writes in Teams under their own Matrix account, which never goes back to Teams, with the check of Synapse's dedup of their resent transaction ids; the bridge's invites of linked internal users, which it accepts in their name.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 ("Trois PR dans cet ordre"), as the agent recommended
- Why: each slice can be checked alone, and the first lets the platform load the registration before anything posts in a user's name.
- Scope: #7.

## 2026-12-15, [UX] The sign-in URL's page refuses a link the bridge could not serve in its user's name

- Decision: when an internal user opens a sign-in URL, the bridge asks the homeserver who it is, in that user's name, with the double-puppeting registration's token, before it opens the sign-in at Microsoft. A refusal for good, a `401` or a `403` included, or an answer for another user, opens no sign-in: the page says that the bridge admin has to finish, and the URL stays valid for once they have. A failure that may pass shows the page of a sign-in that failed. That page is the refusal #7 asks for: the `link` command answers as before.
- Decided by: agent (session of 2026-12-15, #7, first slice), confirmed by the maintainer on 2026-12-15 ("La page suffit"), as the agent recommended after the review of the change
- Why: handling a transaction never calls the homeserver ([architecture](architecture.md#a-transaction-applies-once)), so the `link` command, which a transaction carries, cannot ask; the sign-in URL's page can, before the user signs in at Microsoft for a link the bridge could not serve as #7 asks. Answering `link` itself would take a notice the homeserver outbox sends or swaps after asking, for a case that only the bridge admin's oversight brings about. Who the homeserver answers for counts, not its status: a homeserver that drops the `user_id` parameter answers for the registration's own user. A `401` means that it loaded no registration with the token.
- Scope: the start of a sign-in, the homeserver gateway and `docs/deploy.md`.

## 2026-12-15, [Infra] The bridge renders the double-puppeting registration and needs its token

- Decision: `registration-cli.js double-puppet` writes the double-puppeting registration from the allowlist: id `<APPSERVICE_ID>-double-puppet`, sender `<BOT_LOCALPART>-double-puppet`, no URL, not rate limited, the token `DOUBLE_PUPPET_AS_TOKEN`, a random `hs_token` at each render, and one namespace entry, not exclusive, per Matrix account of the allowlist. The bridge does not start without `DOUBLE_PUPPET_AS_TOKEN`.
- Decided by: agent (session of 2026-12-15, #7, first slice), confirmed by the maintainer on 2026-12-15 ("Confirmer"), as the agent recommended
- Why: Synapse v1.160.0 requires an id and a token that no other registration has, an `hs_token` whatever the URL, and sends nothing to a registration whose `url` is null (read in its source on 2026-12-15); the `hs_token` therefore serves nobody, and nobody keeps it. The accounts are their users' own, which an exclusive namespace would claim. Without the token, the bridge could not post a message in its user's name, which #7 makes the rule for a linked internal user.
- Scope: the registration CLI, the configuration, the chart's secret settings, the Compose stack and `docs/deploy.md`.

## 2026-12-15, [Product] Double puppeting's last two slices change places

- Decision: replaces the order of "Double puppeting comes in three slices" (2026-12-15): the second slice joins linked internal users to their portal rooms in their name, and the third posts a message a linked internal user writes in Teams under their own Matrix account, with the check of Synapse's dedup of their resent transaction ids.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 ("Inverser"), as the agent recommended
- Why: the homeserver takes a message in a user's name only from a member of the room, and the user is only invited to a room the bridge opens until they accept; the joins serve at once, as the user has no invite left to accept.
- Scope: #7.

## 2026-12-15, [UX] The bridge joins linked internal users to their portal rooms in their name

- Decision: a linked internal user whom a portal room invites joins it in their name, with the double-puppeting registration's token, before anything is posted there: a 1:1's room, which first joins their direct chats with its ghost, and a group's room, which stays out of them, the one a chat adds them to included. A room opened before, where the user is still only invited, joins them at its next message. A user who joined, or left or declined by themselves, stays as they are, as #73 has it for invites. A refusal for good is logged, `internal user not joined`, and leaves the user invited while the message posts; a failure that may pass holds the message back until a later attempt.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 ("Entre + m.direct", "Au prochain message", "Poste quand même"), as the agent recommended
- Why: the user no longer has an invite to accept before they read a chat, and a message the bridge will post in their name (third slice) needs them in the room. The specification asks the invitee's client to record a direct chat in the user's `m.direct` account data (Direct Messaging, matrix-org/matrix-spec `content/client-server-api/modules/dm.md` at a083d4e, read 2026-12-15), which a join in their name does not do: without that record, a client may show the 1:1 as a group's room. Holding a message back for a refusal for good would hold it back for ever.
- Scope: the opening of portal rooms, the follow-up of a group's members, the homeserver gateway (#7, second slice).

## 2026-12-15, [Architecture] The direct chat is recorded before the join, and once per process

- Decision: for a 1:1's room, the bridge reads the user's `m.direct` account data in their name, adds the room under its ghost, and writes the list back whole, before the join; a refusal for good of that record is logged, `direct chat not recorded`, and the join goes on. The process makes each user's changes of the list one after the other. It reads each room's membership of each linked internal user once, as its ghost or its bridge bot, and joins them only when it shows an invite; it remembers a refusal for good until it stops, and forgets the room when the bridge bot invites the user there again.
- Decided by: agent (session of 2026-12-15, #7, second slice), confirmed by the maintainer on 2026-12-15 ("Confirmer"), as the agent recommended
- Why: a client that sees the join learns the room is direct from the list already there. The specification sets account data whole, with no way to add one room to the list (`PUT /user/{userId}/account_data/{type}`, "Set some account data", the one write of `data/api/client-server/account-data.yaml` at a083d4e, read 2026-12-15): a write by the user's client between the read and the write would be lost, a risk taken for the proof of concept, while the bridge's own two writes for one user no longer race, as the chart runs one process. The join matters more than the record. Reading the membership first leaves alone, without a call bound to fail, a user who left a room that only an invite opens; forgetting it at a new invite joins a user the chat added back.
- Scope: the opening of portal rooms and the homeserver gateway (#7, second slice).

## 2026-12-15, [Architecture] The bridge marks the events it sends in a user's name

- Decision: each event the bridge sends in a linked internal user's name carries a field of the bridge's own in its content, `com.linagora.twake_teams_connect.double_puppet: true`, as the mautrix bridges mark theirs, and the transactions endpoint leaves out an event so marked, which never goes to Teams again. The bridge does not tell its events by its message map.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 ("Marqueur dans le contenu"), as the agent recommended
- Why: the field marks the event from the moment the bridge sends it, whereas a row of the message map, stored after the send, leaves a window where the event comes back in a transaction before the row exists.
- Scope: the homeserver's transactions and the homeserver gateway (#7, third slice).

## 2026-12-15, [Product] A message a linked internal user writes in Teams shows under their own account

- Decision: a message a linked internal user writes in Teams, its text, images, files and reply included, posts in the chat's portal room under their own Matrix account, in their name, as a ghost's does under the ghost: in the messages that follow as in the history a room opens with, at its Teams time. Its edits, deletions and reactions in Teams wait for a fourth slice. A refusal for good, as when the user left the room, fails the message, `notification failed`, and nothing posts it in their stead. A chat a new link opens where only the internal user wrote opens with their messages, which replaces that example of "A new link opens the portal rooms of its chats of the last thirty days, with their history" (2026-12-14): a room opens with its notice alone when no message crosses, as when its one message was deleted.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 ("Messages seuls", "Journalise et passe"), as the agent recommended
- Why: the user reads in Twake Chat what they wrote from Teams, on their phone for instance, as #7 asks; a pull request with the messages alone can be reviewed in one sitting. A ghost stands for a Teams user without a link only (glossary), and a user who left a room asked to read it no more.
- Scope: the decision on a Teams message, the relay and its history, the homeserver gateway (#7, third slice).

## 2026-12-15, [Architecture] Until the fourth slice, an edit or a deletion a linked internal user makes in Teams changes nothing

- Decision: the bridge leaves, as `unsupported`, an edit or a deletion in Teams of a message whose writer is a linked internal user when it handles it: the portal room keeps the message as it shows it, with its reactions. It tells their messages by the writer's link, as it decides who posts a new message, and not by the event's sender. A message its writer wrote before linking, which their ghost posted, so stays too when they delete it after linking, where its ghost redacted it before.
- Decided by: agent (session of 2026-12-15, #7, third slice), confirmed by the maintainer on 2026-12-15 ("Confirmer"), as the agent recommended
- Why: the paths of an edit and of a deletion act as the ghost that posted the message, with the main registration's token, which the homeserver refuses for the user's own account (`403`), and in a 1:1 they read the event as the writer's ghost, which is not in the room: each edit failed, `notification failed`, and a deletion took the message's reactions back while the message stayed. Telling their messages by the event's sender needs, in a 1:1, a reader the writer's link names, which the fourth slice brings with the calls in their name; a message written before its writer linked is rare.
- Scope: the decision on a Teams message's edit and deletion (#7, third slice).

## 2026-12-15, [Product] The tab prototype answers four questions, in Teams on the web and on the Mac

- Decision: the throwaway prototype of the Twake Chat tab (PRD, Lot 0, action 7) establishes, in the test tenant, that a Teams colleague signs in to Twake Chat in the tab and stays signed in after a reload and a restart of Teams, chats with an internal user who has no Microsoft account, gets one activity notification for each new message, and opens the chat from that notification. The tab shows the whole of Twake Chat, the list of chats and the open one. The prototype runs in Teams on the web, in Chrome, and in Teams for Mac. Teams on mobile, installing the Teams app for everyone, linking accounts in numbers and Teams' single sign-on stay out of it.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: sign-in in a frame is ADR 0007's main unknown. On iOS and Android an activity notification shows only for an app on Microsoft's allow list, "Only third-party apps are supported" ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), §3): the Lot 6 specification takes it up, with the Go / No-Go of case 2.
- Scope: the tab prototype.

## 2026-12-15, [Architecture] The tab prototype tries the client's own frame sign-in, then the window Teams opens

- Decision: the prototype first lets Teams frame the Twake Chat web client, which calls `app.initialize()` and signs in as it does in Twake Space, in a hidden frame and then in a window of its own. Whatever that gives, it then signs in through the window Teams opens with `authentication.authenticate()`: Teams hands the callback back to the tab, which signs in to Matrix with the login token. A sign-in with Teams' single sign-on and a Microsoft Entra token is left to the Lot 6 specification.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: Microsoft says a framed site's cookies are third-party and blocked, and that a sign-in in a window popped out of the tab escapes it ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), §2). The client's own window hands its callback over a `BroadcastChannel`, which may not reach a frame under another site (§6, hypothesis); the window Teams opens is the route Microsoft documents, and tells which change to ask of the Twake Chat team if the client's own proves fragile.
- Scope: the tab prototype; the changes to the client stay in a local copy of it.

## 2026-12-15, [Infra] The tab prototype runs on a copy of the client's end-to-end stack until Lot 6 is specified

- Decision: the prototype runs the end-to-end stack of the Twake Chat web client, cut down to its homeserver and identity provider, with the client built from a local copy at `a6df548` that is never pushed, on a test machine behind an HTTPS proxy. Its own code, the Teams app's manifest, the notification service and the stack's settings, stays out of this repository. It stays up until the Lot 6 specification and tickets are written, then is taken down with the maintainer's go, its Microsoft Entra app included.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: a local stack touches no shared platform (PRD, Lot 0). Its identity provider, Dex, probably keeps no session, so the hidden frame cannot sign in alone there; if the Matrix session holds in the tab's storage (§6, hypothesis), a silent sign-in would only spare one click, at the first sign-in.
- Scope: the tab prototype.

## 2026-12-15, [Product] In the tab prototype, the tenant admin plays the Teams colleague and a script the internal user

- Decision: the test tenant's admin account, in Teams on the web and on the Mac, plays the Teams colleague, with a Twake Chat account on the prototype's homeserver; an account of that homeserver without any Microsoft account plays the internal user, driven by a script over the Client-Server API. The admin account uploads the Teams app for itself alone; installing it for every Teams colleague, by a setup policy, app-centric management or Graph, is read only and tried at Lot 6.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: a custom app is uploaded by an account the setup policy allows ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), §4), and the admin account is the one Teams account of the test tenant the agent drives in a browser.
- Scope: the tab prototype.

## 2026-12-15, [Architecture] The tab prototype's activity notifications

- Decision: an application service on the prototype's homeserver, whose namespace takes in the Teams colleague's account without holding it, receives the events of their rooms, as the bridge receives its own. For each new message another person writes there, a text, an image or a file, in a 1:1 or a group, whether the tab is open or not, and never for an edit, a reaction or a deletion, it sends the colleague one activity notification through Graph with the application permission `TeamsActivity.Send.User`. The notification names who wrote, never the message's text. A Matrix pusher, which would follow the colleague's muted rooms, and what a notification says are left to the Lot 6 specification.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: the internal user has no Microsoft account, so a delegated permission would act in the Teams colleague's name; `TeamsActivity.Send.User` is consented when the app is installed, without the tenant admin ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), §3). A message's text in a notification would stay with Microsoft, in the activity feed.
- Scope: the tab prototype.

## 2026-12-15, [Infra] A script creates the tab prototype's Microsoft Entra app

- Decision: once the test tenant's admin signs in by device code, a script creates the prototype's Microsoft Entra app, single-tenant and without API permissions, writes its secret straight to the test machine, never into a message, and reads whether the global setup policy lets users upload custom apps. The same script deletes the app when the prototype is taken down.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: the admin's part is then a sign-in, and the secret passes through no one's hands.
- Scope: the tab prototype.

## 2026-12-15, [Tech] T14 and T15 take the tab prototype's result

- Decision: if the prototype fails, T14 and T15 are FAIL, since the path itself fails; if it passes, they stay BLOCKED, with its run as evidence, until the run of Lot 6's Teams app.
- Decided by: the maintainer, in a session with the agent on 2026-12-15 (framing of the tab prototype), as the agent recommended
- Why: a throwaway prototype on a copy of the client proves the path, not the product.
- Scope: the test report.

## 2026-12-15, [Product] The tab prototype's Teams app goes through the org catalog

- Decision: the test tenant's admin uploads the prototype's Teams app to the org catalog in the Teams admin center and makes it available to the admin account alone, which adds it in Teams. This replaces the upload by the admin account for itself, in "In the tab prototype, the tenant admin plays the Teams colleague and a script the internal user".
- Decided by: the maintainer, on 2026-12-15, as the agent recommended, once the Entra app's script had read the global app setup policy
- Why: the test tenant's global app setup policy has the upload of custom apps off, and opening it would take a second policy and a few hours; the org catalog is the path a customer's admin takes, and leaves the policy closed ([run of 2026-12-15](research/2026-12-15-teams-tab-prototype-run.md), §2).
- Scope: the tab prototype.

## 2026-12-16, [Architecture] The notification service learns of messages as a Matrix push gateway

- Decision: the notification service is the push gateway of an HTTP pusher that the Twake Chat tab sets for each paired session, and the homeserver decides, by the Teams colleague's push rules, which events it calls the service for. The service has no application service registration. For Lot 6, this replaces the prototype's application service ("The tab prototype's activity notifications", 2026-12-15).
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (spec of Lot 6, [#188](https://github.com/linagora/twake-teams-connect/issues/188)), as the agent recommended
- Why: push rules follow the Teams colleague's muted chats and mentions-only settings, and never notify their own events, edits or reactions; the service sees only what notifies a paired Teams colleague, and a pusher goes with its session's device (Synapse v1.160.0, read on 2026-12-16). An application service would need a namespace listing each Teams colleague, with a restart of the homeserver at each addition, or the whole directory, which would bring the service every message of the organization.
- Scope: Lot 6.

## 2026-12-16, [Architecture] The notification service is a service of its own in this repository

- Decision: the notification service has its own command, settings and tables, ships in the bridge's image and chart, and runs without the bridge; it shares the bridge's infrastructure code.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (spec of Lot 6, [#188](https://github.com/linagora/twake-teams-connect/issues/188)), as the agent recommended
- Why: a sponsor with case 2 alone runs neither the bridge nor its settings, the TeamsAdapter and the allowlist among them, and the two services still release as one image.
- Scope: Lot 6.

## 2026-12-16, [Architecture] A pairing rests on Teams' single sign-on and the homeserver's OpenID

- Decision: when the tab's session has no pusher of the notification service, the tab sends the service a Teams single sign-on token and an OpenID token of the homeserver; the service checks both, stores the pairing and answers the pushkey the tab sets on its pusher. "Pairing" enters the glossary.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (spec of Lot 6, [#188](https://github.com/linagora/twake-teams-connect/issues/188)), as the agent recommended
- Why: the Teams colleague types nothing, and both accounts are proved, so nobody can send their activity to another's Teams feed. Microsoft says not to authenticate with the tab's context ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), §2); a sign-in to Microsoft in a window would add a second sign-in, and matching accounts by email address would need admin rights on both sides and identical addresses.
- Scope: Lot 6.

## 2026-12-16, [Tech] Lot 6's tests have two seams

- Decision: the notification service is tested as a black box, the bridge's black-box suite extended: a disposable Synapse, the service run from its sources, and the simulator playing Microsoft's app-only token, single sign-on tokens and activity notifications. The Teams app package is checked against Microsoft's manifest schema. T14 and T15 are PASS only after a run in the test tenant, in Teams on the web and in Teams for Mac.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (spec of Lot 6, [#188](https://github.com/linagora/twake-teams-connect/issues/188)), as the agent recommended
- Why: the bridge's own seams (spec [#1](https://github.com/linagora/twake-teams-connect/issues/1)) and the fewest possible; a package Teams refuses fails in CI rather than at the tenant admin's upload.
- Scope: Lot 6.

## 2026-12-16, [Tech] Each service migrates from a history of its own, under one lock for all

- Decision: each service of the repository has its own migration history, a folder that drizzle-kit writes and a table that records which of its migrations ran; the bridge's keeps the `drizzle` folder and drizzle's default table. Every history runs under the bridge's migration lock, where ticket [#190](https://github.com/linagora/twake-teams-connect/issues/190) planned one lock per service. The black-box test of [#191](https://github.com/linagora/twake-teams-connect/issues/191) starts the notification service on the bridge's database, before and after the bridge.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket [#190](https://github.com/linagora/twake-teams-connect/issues/190)), as the agent recommended
- Why: drizzle-orm 0.45.4 runs only the migrations newer than the last one its table records, so two services sharing a table would skip each other's older migrations. Each run of its migrator creates drizzle's schema with `CREATE SCHEMA IF NOT EXISTS`, which fails in one of two sessions running it at once, 181 times in 200 on Postgres 17 (2026-12-16), as when the bridge and the notification service start together on a new database.
- Scope: Lot 6.

## 2026-12-16, [Architecture] A portal room shows each member its messages from their invite

- Decision: each portal room's history visibility is `invited`, where spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) and #12 had `joined`: a member reads the room from their invite, which the bridge sends as it brings them in. The spec and #12's criterion were changed to say so on 2026-12-16.
- Decided by: the maintainer, in a session with the agent on 2026-12-16, as the agent recommended, over `joined` with a message the user cannot see, and over `joined` with messages held back while the homeserver refuses the user's join
- Why: with `joined`, an internal user the homeserver refused to join in their name, whom #7 leaves invited while the message posts, never saw the messages posted meanwhile (black-box suite, 2026-12-16); with `invited`, every test passes. The bridge invites each member as it brings them in, so a newcomer still reads the room from their arrival, and a stranger's invite is revoked at once either way.
- Scope: #12.

## 2026-12-16, [Architecture] A portal room's creator alone holds its power, through one override of the homeserver's defaults

- Decision: the bridge creates each portal room with the `private_chat` preset, the `invite` join rule and the `invited` history visibility in its initial state, and power levels that raise `invite` to 100, its creator's level; the power to encrypt the room and to change its power levels stays as the homeserver's defaults set it, at level 100.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les quatre"), as the agent recommended
- Why: spec [#1](https://github.com/linagora/twake-teams-connect/issues/1) asks that the creator alone hold the power to enable encryption and to change power levels; the homeserver's defaults already keep both for level 100, which the creator alone holds, as the black-box suite saw (a member's attempts refused with `403`, 2026-12-16), so the fewest overrides keep the rest as the homeserver sets it. The join rule and the history visibility are set rather than left to the preset, whose history visibility is `shared`.
- Scope: #12. The development platform's run reads a new room's power levels.

## 2026-12-16, [Architecture] A portal room says it is bridged, in its topic and in MSC2346's bridge information

- Decision: each portal room's topic says that it is bridged to Microsoft Teams and not encrypted end to end. It carries the bridge information of MSC2346 twice, under `m.bridge` and `uk.half-shot.bridge`, with the state key `com.linagora.twake_teams_connect://msteams/` and the Teams chat's id, URI-encoded, and the content `bridgebot` (the bridge bot), `protocol` (`msteams`, shown as Microsoft Teams) and `channel` (the chat's id), without `creator` or `network`.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les quatre"), as the agent recommended
- Why: the proposal is still open and lets a bridge use `uk.half-shot.bridge` in place of `m.bridge` ([matrix-org/matrix-spec-proposals#2346](https://github.com/matrix-org/matrix-spec-proposals/pull/2346) at commit `4991806`, read 2026-12-16), so a client may read either. The state key follows the form the proposal suggests and is unique per chat, as it asks. `creator` and `network` are optional: the bridge, not a user, makes each room, and a chat may hold people of several tenants. The topic says "not encrypted end to end" because that is what the bridge needs to read each message, and it says nothing of the connections to the homeserver.
- Scope: #12.

## 2026-12-16, [Architecture] A portal room opened before #12 keeps the state it was created with

- Decision: the bridge changes nothing in the portal rooms opened before #12: they keep the preset's `shared` history visibility, a 1:1's invites open to its members, and neither topic nor bridge information.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les quatre"), as the agent recommended
- Why: changing them would take a call of each room's creator on every room at startup, for the proof of concept's rooms of the development platform alone; #12's revocation of a stranger's invite, a later slice, covers the invites of those rooms.
- Scope: #12.

## 2026-12-16, [Architecture] The bridge revokes every invite into a portal room that it did not send

- Decision: in a portal room, a 1:1's or a group's, the bridge revokes every invite that neither its bot nor one of its ghosts sent, a linked internal user's and a ghost's included, and its bot then posts a notice in the room that says why. The room's creator revokes it, the sender of the room's creation event: the ghost of a 1:1 or the bot of a group. An invite of the bot itself is left to the bot, which declines an invite into a room it did not open as a direct chat. #12's criterion was changed to say so on 2026-12-16.
- Decided by: the maintainer, in a session with the agent on 2026-12-16, as the agent recommended, over keeping a group's invites of a ghost or of a user with a link, as #12's criterion reads, and over keeping those of the chat's members only.
- Why: the bridge alone makes a portal room's members follow its Teams chat (#14, #16); a user with a link who is not in the chat would read a chat they are not part of. In a 1:1, the bot, at the default power level 0, cannot kick, which takes 50 (black-box run, 2026-12-16).
- Scope: #12.

## 2026-12-16, [UX] The bridge bot says why it revoked an invite into a portal room

- Decision: once the bridge revoked an invite into a portal room that it did not send, its bot posts in the room, for each revoked invite: "Invitation retirée : seule la passerelle invite dans ce salon, et seulement les personnes de la discussion Teams à laquelle il est relié." The notice follows the revocation, in the same outbox call: an invite the homeserver refused to revoke gets none. It names neither the inviter nor the invitee, whom the room's timeline already shows.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les quatre"), as the agent recommended
- Why: #12 asks for a notice that says why. Sent after the revocation, it never tells the room that an invite which still stands was revoked.
- Scope: #12.

## 2026-12-16, [Tech] The notification service's live watches no worker before its first one

- Decision: the notification service's live stays true until ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193) brings its send worker; the criterion of [#191](https://github.com/linagora/twake-teams-connect/issues/191) that live turns false when a worker's pass is stuck moves to #193.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket #191), as the agent recommended
- Why: #191 starts no worker, and a check of a worker that does not exist would test nothing.
- Scope: Lot 6.

## 2026-12-16, [Tech] The notification service's tables keep to a Postgres schema of their own

- Decision: the notification service's first migration creates the schema `notification_service`, which its tables go in, and drizzle records its migrations in `drizzle.__drizzle_migrations_notification_service`. The black-box test compares each history's journal with its migrations table, and reads no other table.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket #191), as the agent recommended
- Why: on the bridge's database, as the development stack runs it, no name of one service can meet a name of the other; and the test checks both histories through drizzle's own bookkeeping, whatever tables the services hold.
- Scope: Lot 6.

## 2026-12-16, [Architecture] The notification service's code, port and settings

- Decision: the notification service's code lives in `src/notification-service/`, and its product port is the `TeamsAppAdapter`. `.env.notification-service.example`, beside the bridge's `.env.example`, describes its settings, under the bridge's names where the meaning is the same, with `HOME_TENANT_ID` besides. The development Compose stack runs it on the simulator, from the bridge's image.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket #191), as the agent recommended
- Why: the folder keeps the two services' code apart in one repository, and the port is named after the Teams app it serves. The `image` workflow runs the development stack before it pushes the image, so it checks that the image starts the notification service too.
- Scope: Lot 6.

## 2026-12-16, [Tech] The notification service's Graph check is tried with the tab prototype's Entra app

- Decision: the health check through Graph is tried once by hand, with the Microsoft Entra app of the tab prototype in the test tenant: ready with its secret, not ready with an alert and `invalid_client` with a wrong one. The run of 2026-12-16 passed; [architecture.md](architecture.md) records it.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket #191), as the agent recommended
- Why: no contract suite covers the Teams app's port yet, and the prototype's app was already consented in the test tenant.
- Scope: Lot 6.

## 2026-12-16, [Architecture] A rejection of the Teams app's credentials raises one alert until they pass again

- Decision: the notification service raises its alert, a `TeamsAppCredentialsRejectedError`, at the first readiness check Microsoft answers with `invalid_client`, and again only after a check passed in between.
- Decided by: agent (session, ticket #191), confirmed by the maintainer on 2026-12-16 ("Alerte unique"), as the agent recommended after the review of the change
- Why: readiness asks every few seconds, so an alert at each check would bury every other report in Sentry; the bridge raises its own at each refresh or sign-in, which users' messages cause. A failure that passes between two rejections, Microsoft not answering for a while, mends nothing.
- Scope: Lot 6.

## 2026-12-16, [Architecture] The app-only token serves until nine tenths of its lifetime

- Decision: the notification service keeps the app-only token in memory and asks Microsoft for the next one once nine tenths of the lifetime Microsoft gave it have passed; checks that come meanwhile share one request. A rejection of the app's credentials therefore shows at the next request: readiness stays true while the token held serves, up to 54 minutes with the 3599 seconds of Microsoft's example, then turns false, with the alert.
- Decided by: agent (session, ticket #191), confirmed by the maintainer on 2026-12-16 ("Garder, consigner"), as the agent recommended after the review of the change
- Why: a token used to its last second could expire between a check and the send that uses it (#193); with the 3599 seconds of Microsoft's example, the last tenth is six minutes. Readiness says whether the service holds a token to send with; a new token at each check would call Microsoft at each probe.
- Scope: Lot 6.

## 2026-12-16, [Tech] Each service names itself in its logs and error reports

- Decision: the `service` of the log lines and of the Sentry reports is `twake-teams-connect` for the bridge and `twake-teams-connect-notification-service` for the notification service; each service loads its own Sentry instrumentation.
- Decided by: agent (session, ticket #191), confirmed by the maintainer on 2026-12-16 ("Noms de service"), as the agent recommended after the review of the change
- Why: ADR 068 tags a side service's errors "with the side service's name and release", and a failure of the notification service's database would otherwise read as the bridge's. The bridge's code changes, not what it logs or reports, so spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)'s "The bridge does not change" holds.
- Scope: Lot 6.

## 2026-12-16, [Tech] The notification service's readiness while stopping is checked with its send worker

- Decision: the criterion of [#191](https://github.com/linagora/twake-teams-connect/issues/191) that ready turns false while the notification service stops moves to [#193](https://github.com/linagora/twake-teams-connect/issues/193), as live did: the service turns readiness false as its shutdown starts, as the bridge does, and #193's black-box suite reads it while the send worker drains.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 ("Déplacer vers #193"), as the agent recommended after the review of #191's change
- Why: until #193 the service has nothing to drain before its HTTP server closes, the first step of its shutdown, so no probe can read the false readiness; the bridge's shows while its workers drain.
- Scope: Lot 6.

## 2026-12-16, [UX] In the Teams tab, the client asks for no browser notifications

- Decision: [#199](https://github.com/linagora/twake-teams-connect/issues/199) asks the Twake Chat team for a seventh change: in the Teams tab, the client neither asks for the browser's notification permission nor shows its modal about it; Teams' activity notifications take their place (spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)).
- Decided by: the maintainer, in a session with the agent on 2026-12-16 ("Raison corrigée"), as the agent recommended, after the run of the tab prototype in Teams for Mac showed the modal
- Why: the modal points at the site's icon left of an address bar that Teams does not show, and a tab shows browser notifications only when the Teams app's manifest declares `devicePermissions: ["notifications"]` and the user allows them in Teams ([Native device permissions](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/device-capabilities/native-device-permissions), updated 2026-11-30, read 2026-12-16). Activity notifications reach Teams colleagues without either ([the run](research/2026-12-16-teams-for-mac-run.md)).
- Scope: Lot 6.

## 2026-12-16, [Architecture] The bridge finds a portal room encrypted at its encryption event or before its opening notice, and relays it no more for good

- Decision: the bridge records a portal room as encrypted, in `portal_rooms.encrypted_at`, when a homeserver transaction carries the room's `m.room.encryption` state event, or when the room's creator, before the room's opening notice, reads that event in the room's state. From then on nothing of the chat crosses, either way: each Teams notification of the chat is counted `encrypted` and dropped, a change of a message the bridge carried and a change of members included, so that the room's members stay as they were; an internal user's event in the room is not queued; the room's opening notice and history stop; and a new link's read or the chat command opens the room no more. What began before stays: a message queued before then, written unencrypted, still goes; a file URL given to Teams serves its file until it ends; a notification whose handling began before then may still post what it was posting. A read of the encryption that may pass holds the opening message back; one refused for good is logged, and the room opens as an unencrypted one, as a room goes on without an opening notice refused for good. A room opened before this change is found encrypted only by a later encryption event.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les deux"), as the agent recommended
- Why: #12 asks the bridge to stop relaying an encrypted room both ways, and ADR 0003 foresees a homeserver that encrypts portal rooms anyway, whose encryption event, sent by the room's creator, a ghost or the bot, the transactions leave out. Reading the room's state before each message would take a call per message; before the opening notice, it takes one per room, and an encryption after it comes with its event. A message is dropped rather than held back, since nothing the bridge does undoes the encryption, so a held message would wait for ever. Following the members of a room the bridge relays no more would keep it acting in a room its members encrypted. The encryption event takes no chat lock, which would hold the homeserver's transactions behind a Teams message. Opening an unencrypted room in its place was left out: its members, or their homeserver, chose the encryption, and #12 does not ask for it.
- Scope: #12.

## 2026-12-16, [UX] The bridge bot says once that it relays an encrypted portal room no more

- Decision: once the bridge found a portal room encrypted, its bot posts in the room, once: "Ce salon est désormais chiffré de bout en bout : la passerelle ne peut plus lire ses messages, et ne relaie plus cette discussion avec Microsoft Teams, dans un sens comme dans l’autre." The chat command, asked for that chat, answers: "Le salon de votre discussion Teams avec <adresse> est chiffré de bout en bout : la passerelle ne le relaie plus." The Teams members are told nothing. The room's topic, which says that the room is not encrypted end to end, and its bridge information stay as they were. A room the bot is not in, as one opened before the bot joined portal rooms and quiet since, gets no notice: the outbox logs the refused call.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer les deux"), as the agent recommended
- Why: #12 asks for a notice. Said once, it does not answer each message the room no longer relays. In Teams, the bridge writes only in a linked internal user's name, which would put words they did not write in their mouth. Changing the topic and the bridge information would take more calls of the room's creator, for a room the bridge leaves; the notice says what changed.
- Scope: #12.

## 2026-12-16, [Architecture] A ghost declines every invite into a room the bridge did not create

- Decision: a ghost invited into a room that is not a portal room, a direct chat included, declines through the homeserver outbox, and the bridge bot posts one notice per such invite in the latest direct chat the inviter opened with it, even one they have left since; an inviter without one, a user of another homeserver among them, gets none.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer"), as the agent recommended
- Why: a ghost in another room would show there a Teams user whom nothing of the room reaches; the bot's direct chats, unlike a link's, reach an internal user without a link, and the outbox delays a call the homeserver refuses for now without losing it.
- Scope: #12.

## 2026-12-16, [UX] The bridge bot points an inviter of a ghost to the chat command

- Decision: when a ghost is invited into a room the bridge did not create, the bridge bot writes in the inviter's direct chat with it, whether or not the homeserver lets the ghost decline: "Une personne de Microsoft Teams ne peut pas être invitée : pour lui écrire, envoyez ici chat <email>." The notice names neither the room nor the Teams user.
- Decided by: agent (session, #12); confirmed by the maintainer on 2026-12-16 ("Confirmer"), as the agent recommended
- Why: the ghost never acts in such a room, declined or not; its id gives a Teams id, not the address the command needs, and a display name does not wait in the database; the direct chat is where the command works.
- Scope: #12.

## 2026-12-16, [Architecture] The homeserver outbox keeps one order for all rooms until #210

- Decision: a ghost's decline of an invite goes through the homeserver outbox as it is, one order for all rooms with no cap on attempts; the order per room, with a cap, is ticket [#210](https://github.com/linagora/twake-teams-connect/issues/210), done before the Go/No-Go.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 ("Ticket à part"), as the agent recommended after the review of #12's last slice
- Why: the decline is a leave, the call the outbox has made since Lot 1 for the bot's decline of an invite into any room, which anyone could already bring about; the order per room is a change of its own, whose cap is still to decide.
- Scope: #12, #210.

## 2026-12-16, [Tech] The notification service checks Teams tokens with jose

- Decision: the notification service checks the Twake Chat tab's single sign-on tokens with jose 6, MIT licensed and without dependencies: their signature, algorithm and dates, and Microsoft's key set, which it caches and reads again when a token names a key it does not hold.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket [#192](https://github.com/linagora/twake-teams-connect/issues/192), "jose"), as the agent recommended, over a check written with `node:crypto`
- Why: a token's check is code where a slip, an algorithm left open or a key never read again, lets a forged token pass; a maintained library does it, where `node:crypto` would need some eighty lines of that code, its tests and its upkeep.
- Scope: Lot 6. The licence check of the dependencies, before `LICENSE`, covers jose.

## 2026-12-16, [API] The pairing route's contract

- Decision: the tab pairs with `POST /pairings` and the body `{"teams_token": …, "openid_token": …}`. A pairing made answers `201` with `{"app_id", "pushkey", "data": {"url"}}`, the fields the tab gives `pushers/set`. Every other answer has an empty body: `401` for a refused token, Teams' or the homeserver's alike; `403` for another origin than the Twake Chat web client's, or none; `400` for a body that is not a request to pair; `503` when Microsoft's keys, the homeserver or the database do not answer. [#199](https://github.com/linagora/twake-teams-connect/issues/199) gives this contract to the Twake Chat team.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket [#192](https://github.com/linagora/twake-teams-connect/issues/192), "Ce contrat"), as the agent recommended, over a status of its own for each token
- Why: names in snake_case, as in the Matrix APIs the tab already calls, and an answer the tab sets as it comes. One status for both tokens tells a caller nothing of which failed, as spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) asks ("a status and no detail"); the logs and the metrics tell the bridge admin.
- Scope: Lot 6.

## 2026-12-16, [Architecture] The pairing route accepts v2.0 Teams tokens that carry the tab's scope

- Decision: the pairing route accepts a Teams single sign-on token only as v2.0, from `https://login.microsoftonline.com/{home tenant}/v2.0`, for the Teams app's Microsoft Entra app by its client id, with the home tenant as `tid`, an object id as `oid`, and `access_as_user` in `scp`, the scope that the setup of the Microsoft Entra app ([#198](https://github.com/linagora/twake-teams-connect/issues/198)) names; it tolerates a minute between Microsoft's clock and its own. The log line of a refusal names the check the token failed, never the token.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket [#192](https://github.com/linagora/twake-teams-connect/issues/192), "v2.0 et scope"), as the agent recommended, over accepting v1.0 tokens too, and over leaving out the scope
- Why: Teams' single sign-on sets the app's `requestedAccessTokenVersion` to 2 ([Register your tab app in Microsoft Entra ID](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad), updated 2026-11-03), and an API checks the audience, the tenant, the user and the scope of a token ([Secure applications and APIs by validating claims](https://learn.microsoft.com/en-us/entra/identity-platform/claims-validation), updated 2026-12-05; both read 2026-12-16): the scope sets a user's token apart from an app's, which carries none. A token refused for its version or its scope shows an Entra app set up wrong, which the check in the log line points at.
- Scope: Lot 6.

## 2026-12-16, [Tech] The Graph adapter's check of Teams tokens is tried in #200's run

- Decision: no single sign-on token issued by Microsoft Entra meets the Graph adapter before [#200](https://github.com/linagora/twake-teams-connect/issues/200)'s run of T14 and T15 in the test tenant; for [#192](https://github.com/linagora/twake-teams-connect/issues/192), the agent read the test tenant's public OpenID configuration, whose issuer, key set and algorithm the adapter relies on.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 (ticket #192, "Reporter à #200"), as the agent recommended, over a run by hand now
- Why: a real token needs the Microsoft Entra app to expose an API, with Teams' clients pre-authorized, and a page of the tab that calls `getAuthToken`; the tab prototype's app had neither, and #200's run, with Lot 6's Teams app and the client's changes, brings both.
- Scope: Lot 6.

## 2026-12-16, [Tech] The pairing route's settings and metric

- Decision: the notification service reads `HOMESERVER_URL` and `HOMESERVER_NAME`, the bridge's names for the homeserver's URL and server name, and `TWAKE_CHAT_URL`, the bridge's name for the Twake Chat web client's URL, whose origin the pairing route answers; `PUSH_GATEWAY_URL`, its own, gives the URL each pusher names, and the service refuses to start on one whose path is not `/_matrix/push/v1/notify`. `teams_connect_pairings_total` counts the requests to pair by outcome: `made`, `teams_token_refused` and `openid_token_refused`, as spec #188 lists them, then `bad_request`, for another origin or a body that is not a request to pair, and `failed`, when Microsoft's keys, the homeserver or the database do not answer. The route reads a body of 16 KiB at most, and waits ten seconds at most for the homeserver's answer.
- Decided by: agent (session, ticket [#192](https://github.com/linagora/twake-teams-connect/issues/192)); confirmed by the maintainer on 2026-12-16 ("Confirmer"), as the agent recommended after the review of #192's change
- Why: one name per meaning across the two services' settings (docs/decisions.md, "The notification service's code, port and settings"); the homeserver calls a pusher's gateway only at that path (spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)), so a wrong one would fail every push in silence. A failure of the service's own counts apart from a refused token, so that the bridge admin tells an outage from Entra or homeserver settings set wrong. A Teams token holds a few kilobytes and an OpenID token a few dozen characters, and the tab's request must not hang on a homeserver under load.
- Scope: Lot 6.

## 2026-12-16, [Tech] The simulator serves its key set as Microsoft does

- Decision: the notification service's simulator serves the keys that prove its single sign-on tokens on its control surface, at the path of a tenant's `jwks_uri`, and answers an error there while a test makes Microsoft stop answering; its adapter reads them with jose's remote key set, as the Graph adapter reads Microsoft's.
- Decided by: the maintainer, in a session with the agent on 2026-12-16 ("Simulateur en HTTP"), as the agent recommended after the review of #192's change, over a simulator that throws jose's error in memory
- Why: the review found that a key read Microsoft answers with an error made the service refuse the token, `401`, where the contract says `503`, and no test could see it while the simulator skipped jose's read; through the same read, the black-box suite meets jose's own failures.
- Scope: Lot 6.

## 2026-12-17, [Tech] Both services read `WORKER_STUCK_SECONDS`

- Decision: `WORKER_STUCK_SECONDS`, how long a pass of a worker may run before live turns false, two minutes by default, joins the settings every service reads, so that the notification service's send worker ([#193](https://github.com/linagora/twake-teams-connect/issues/193)) has the bound of the bridge's workers.
- Decided by: agent (session, ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193)); confirmed by the maintainer on 2026-12-17 ("Confirmer les deux"), as the agent recommended
- Why: one stuck-worker setting serves both services, as their other shared settings do.
- Scope: Lot 6.

## 2026-12-17, [Architecture] Only a new message gives an activity notification until #194

- Decision: only a push of an `m.room.message` event, with its id, its room and its writer's display name, gives an activity notification. Every other push, an invitation, a call, a badge, an `m.room.encrypted` or an `m.sticker` event among them, gets `200` with no pushkey rejected, is counted `ignored`, or `badge` for a badge, and sends nothing. [#194](https://github.com/linagora/twake-teams-connect/issues/194) widens the types to spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)'s list.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "m.room.message seul"), as the agent recommended, over spec #188's whole list in #193
- Why: #193 carries one activity notification from the push to Teams; #194 holds the other types, the invitation's text and their tests.
- Scope: Lot 6.

## 2026-12-17, [Architecture] The push gateway rejects a pushkey of no pairing

- Decision: a push whose pushkey is no pairing's gets `200` with that pushkey in `rejected`, on which the homeserver drops the pusher, and is counted `rejected_pushkey`. A post to the push gateway shows it; [#196](https://github.com/linagora/twake-teams-connect/issues/196) keeps its tests from end to end, a pairing that ended and a session that signs out.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "La rejeter dès #193"), as the agent recommended, over ignoring such pushes until #196
- Why: the push gateway reads the pushkey from #193 on, and a pusher that leads nowhere would push each of its user's events for good.
- Scope: Lot 6.

## 2026-12-17, [Architecture] An activity notification Microsoft does not take fails without a retry until #196

- Decision: the send worker sends each activity notification once. Whatever failure the adapter returns, its outcome is `failed`, counted and logged with ids only, and the writer's name and the room id go at once. [#196](https://github.com/linagora/twake-teams-connect/issues/196) adds the retries, and changes the black-box test that shows this.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "Comptée « failed », sans reprise"), as the agent recommended, over the retries of #196 in #193
- Why: #196 holds Graph's failures, the retries and their bounds; until then, a failure neither repeats a call nor keeps the writer's name.
- Scope: Lot 6.

## 2026-12-17, [Tech] The activity notifications' settings, metrics and answers

- Decision: `TEAMS_APP_CATALOG_ID`, required, the Teams app's id in the org catalog, and `TEAMS_TAB_ENTITY_ID`, `twake-chat` by default, the entity id of the tab in the app's manifest, build the deep link; [#198](https://github.com/linagora/twake-teams-connect/issues/198)'s package fixes the same entity id. `teams_connect_pushes_total` counts the pushes by outcome, `stored`, `duplicate`, `badge`, `ignored`, `rejected_pushkey`, `failed` or `bad_request`, and `teams_connect_activity_notifications_total` the activity notifications, `sent` or `failed`. Every answer of the push gateway but a push's is its status alone, under an error handler of its own: a push the database fails to store gets `503`; a body that is not a push, not JSON, too long or of another type, `400`. A push of an event stored for its Teams user already gets `200` and is counted `duplicate`, which [#195](https://github.com/linagora/twake-teams-connect/issues/195)'s first criterion asks.
- Decided by: agent (session, ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193)); confirmed by the maintainer on 2026-12-17 ("Confirmer les deux"), as the agent recommended
- Why: spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) makes both ids settings, and the prototype's deep links opened its tab with the org catalog's id. Fastify's own error answer held the failed query, with the writer's name and the Teams user's id among its parameters, and it answers a body of another type `415` with its error's JSON: the push gateway answers its status alone, as the pairing route does, and counts the bodies that are not pushes, which the homeserver would push again. Without the duplicate's case, the key of an activity notification would fail the homeserver's push again for 24 hours.
- Scope: Lot 6.

## 2026-12-17, [Architecture] The push gateway counts a badge apart from the pushes it ignores

- Decision: a badge, a push that names no event, sends nothing and is counted `badge`, apart from the other pushes that give no activity notification, counted `ignored`, as spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)'s list of outcomes has it. [#194](https://github.com/linagora/twake-teams-connect/issues/194)'s third criterion, which counts badges as ignored, reads so.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (review of ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "Issue « badge » à part"), as the agent recommended, over #194's wording
- Why: the homeserver pushes a badge each time a read receipt changes a Teams colleague's count of unread rooms; counted apart, badges leave `ignored` to the events the service drops.
- Scope: Lot 6.

## 2026-12-17, [Product] A pairing keeps no last push until a ticket reads it

- Decision: a pairing keeps no date of its last push, which spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)'s store lists, until a ticket reads it; none of [#193](https://github.com/linagora/twake-teams-connect/issues/193) to [#197](https://github.com/linagora/twake-teams-connect/issues/197) does.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (review of ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "Reporter, avec une décision"), as the agent recommended, over a column written at each push from #193 on
- Why: a date no code reads, and no test shows but through the database, would be written at each push for nothing.
- Scope: Lot 6.

## 2026-12-17, [Tech] #193's Graph adapter is tried by hand with the tab prototype's apps, which go after it

- Decision: besides the black-box suite, on the simulator, the Graph adapter sends one activity notification by hand to the test tenant's Teams colleague, with the tab prototype's Microsoft Entra app and Teams app; [architecture](architecture.md), "The notification service", records its result, and both apps are removed after it.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#193](https://github.com/linagora/twake-teams-connect/issues/193), "Boîte noire + essai Graph"), as the agent recommended, over the black-box suite alone
- Why: a simulator run proves routing only (AGENTS.md, "Evidence"), and the prototype's run of 2026-12-15 sent the same request through its own code, not the service's.
- Scope: Lot 6.

## 2026-12-17, [Tech] The partner tenant's script runs on PowerShell and Microsoft Graph PowerShell

- Decision: the script of a partner tenant's tenant admin, `scripts/setup-partner-tenant.ps1`, is one file for PowerShell 7 that needs one module of the Microsoft Graph PowerShell SDK, `Microsoft.Graph.Authentication`: it signs in with `Connect-MgGraph` and calls Graph with `Invoke-MgGraphRequest`. It consents to the six permissions of the bridge's sign-in, and to `Files.Read.All` and `User.ReadBasic.All` with `-Files` and `-Photos`. CI lints it with PSScriptAnalyzer and tests it with Pester, against a tenant in memory, in a job of its own: `npm run check` stays the bridge's Node check, with no PowerShell. A run against the test tenant, dry then real, checks it against Graph.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("PowerShell + Graph SDK", "Les six, + options", "Pester + vrai tenant"), as the agent recommended, over the Azure CLI and over a script on the bridge's Node
- Why: a tenant admin runs it with nothing of the bridge, on their machine or in Azure Cloud Shell, which has the module; its sign-in asks Microsoft for the permissions its steps need and no other, which the Azure CLI cannot: `az login --scope` "can cover only one static resource" ([az login](https://learn.microsoft.com/en-us/cli/azure/reference-index#az-login) [2026-11-17], read 2026-12-17). The six are what the bridge needs in every tenant; files and photos are the tenant admin's choice (2026-12-12 and 2026-12-14). A fake tenant runs on every pull request, and only Graph tells how it answers the script's writes. A contributor to the bridge needs no PowerShell to check it.
- Scope: Lot 4, #41. The licence check of the dependencies, before `LICENSE`, covers `Microsoft.Graph.Authentication`, which the script needs, and Pester and PSScriptAnalyzer, which CI runs.

## 2026-12-17, [Tech] How the partner tenant's script changes a tenant

- Decision: the script reads the internal users from a CSV file in UTF-8 with the columns `Name` and `Email`, which commas or semicolons separate, and stops on a file in another encoding; it takes the team by its id. Its dry run is PowerShell's `-WhatIf`, signs in with `Directory.Read.All` and `TeamMember.Read.All` alone, and lists its changes under the tenant's name and id and the bridge's app id. It requires assignment on the bridge's enterprise application before it consents, and creates the application with assignment required when the tenant never consented to the bridge. It adds to a consent the permissions it lacks, names those the consent has beyond the bridge's, and removes no permission, member or assignment. It sends Microsoft's invitation email, whose link leads to the tenant's My Apps page, and adds a guest account to the team with no role. It refuses an address in one of the tenant's verified domains. While Graph does not find an account the run invited, it waits 5, 10, 15, then 30 s before each new try; it stops at the first change Graph refuses otherwise, printing Graph's status, error code and message, and the request's id.
- Decided by: agent (session, ticket [#41](https://github.com/linagora/twake-teams-connect/issues/41)); confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended after the review of #41's change
- Why: a tenant admin writes a CSV file from any spreadsheet, Excel in French with semicolons, and a file in another encoding would send Graph mangled names; two teams can share a name, never an id. The app id in the dry run's list lets the tenant admin check it against what the bridge admin gave. A dry run without write permissions changes nothing, whatever the script does. Assignment first leaves no moment when consent alone opens the bridge to every account of the tenant. A run must not undo what the tenant admin chose after the last one, and names what it keeps. An internal user redeems the invitation through its email, and lands on My Apps by default ([Invitation redemption](https://learn.microsoft.com/en-us/entra/external-id/redemption-experience) [2026-04-22]). An address of the tenant's own domains is a member's, whom no invitation makes a guest account. In the test tenant on 2026-12-17, Graph refused the assignment of a guest account invited 2 s before, and accepted it 22 s later; a first run that stops there would fail for every new partner tenant. Graph's answer and the request's id tell the tenant admin and the bridge admin which call failed and why.
- Scope: Lot 4, #41.

## 2026-12-17, [Architecture] A new message gives an activity notification in any form

- Decision: Replaces the decision of 2026-12-17, "Only a new message gives an activity notification until #194", for new messages: a push of an `m.room.message`, `m.sticker` or `m.room.encrypted` event, with its id, its room and its writer's display name, gives an activity notification that reads as a new message's, as spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) lists them. Synapse's default rules push an encrypted message by its type, and no sticker in the clear (v1.160.0, read 2026-12-17): only a rule of the Teams colleague's own pushes one, which the black-box suite shows by posting its push.
- Decided by: the maintainer, in spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) (2026-12-16); applied by the agent in ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194)
- Why: the homeserver reads no more of an encrypted message than its type, so that a text, an image and a file give the same activity notification in an encrypted chat as in the clear.
- Scope: Lot 6.

## 2026-12-17, [Architecture] An invitation of the Teams colleague gives an activity notification

- Decision: Replaces the decision of 2026-12-17, "Only a new message gives an activity notification until #194", for invitations: a push of an `m.room.member` event whose `membership` is `invite` and whose `user_is_target` is true, with its id, its room and its sender's display name, gives an activity notification that reads "{name} vous invite dans Twake Chat", as spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) has it. The invitation of another user, which only a rule of the Teams colleague's own pushes, is counted `ignored`.
- Decided by: the maintainer, in spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) (2026-12-16); applied by the agent in ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194)
- Why: an invitation waits for the Teams colleague as a message does, and Synapse pushes it to its invitee, telling them that they are its target (v1.160.0, read 2026-12-17).
- Scope: Lot 6.

## 2026-12-17, [UX] An invitation's activity notification previews as "Nouvelle invitation de {name}"

- Decision: the preview of an invitation's activity notification reads "Nouvelle invitation de {name}", the name of who invited, beside its text, "{name} vous invite dans Twake Chat".
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194), "Nouvelle invitation de <nom>"), as the agent recommended, over "Invitation de <nom>"
- Why: spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) gives the invitation's text and not its preview; it takes the form of a new message's, "Nouveau message de {name}".
- Scope: Lot 6.

## 2026-12-17, [Tech] An activity notification keeps what it tells of

- Decision: each activity notification holds its kind, `message` or `invitation`, from its push, which the send worker reads to pick its texts. The kind stays after the outcome, as it tells nothing of the chat or of who wrote. The migration gives the activity notifications stored before it the kind `message`, the only one [#193](https://github.com/linagora/twake-teams-connect/issues/193) stored, then drops the column's default, so that each insert names its kind.
- Decided by: agent (session, ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194)); confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended
- Why: the worker builds the request after the push, of which it keeps the room and the name alone; and the development Compose stack's Postgres keeps the activity notifications #193 stored.
- Scope: Lot 6.

## 2026-12-17, [Tech] #194 is shown by the black-box suite alone

- Decision: the black-box suite shows [#194](https://github.com/linagora/twake-teams-connect/issues/194) on the simulator. A disposable Synapse pushes the events of test Matrix clients, whose Teams colleague sets their push rules as Twake Chat's SDK does (Matrix Dart SDK 13.0.0, read 2026-12-17); a sticker's push, which Synapse's default rules never make in the clear, is posted to the push gateway. No Graph run: T15 stays BLOCKED until [#200](https://github.com/linagora/twake-teams-connect/issues/200)'s run of Lot 6's Teams app.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194), "Boîte noire seule"), as the agent recommended, over a Graph run with new test apps
- Why: #194 changes which pushes give an activity notification and the invitation's texts, not the call to Graph, which #193's run tried; the tab prototype's apps are gone.
- Scope: Lot 6.

## 2026-12-17, [Product] A chat muted in Twake Chat still notifies the Teams colleague's mentions

- Decision: the Teams colleague's activity notifications follow the notification settings of their chats in Twake Chat, mentions included. Twake Chat's mute sets a chat to mentions only (linagora/twake-on-matrix at `b4704b5`, read 2026-12-17), so a chat muted in Twake Chat gives an activity notification for each mention of the Teams colleague; a chat whose notifications are off, the SDK's other state, gives none. Spec [#188](https://github.com/linagora/twake-teams-connect/issues/188)'s T15, "A muted chat gives none", holds for the latter.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#194](https://github.com/linagora/twake-teams-connect/issues/194), "Consigner tel quel"), as the agent recommended, over also asking Twake Chat for a mute that turns every notification off
- Why: spec #188's story 18 wants the chats muted in Twake Chat to notify in Teams as they would in Twake Chat, which shows a muted chat's mentions; the service reads the Teams colleague's push rules and sets none.
- Scope: Lot 6.

## 2026-12-17, [Tech] The test suite runs at most four files at a time

- Decision: Vitest runs at most four test files at a time. A machine with five cores or fewer keeps Vitest's default, one worker per core but one (vitest 5.1.2, read 2026-12-17).
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Oui, PR et merge"), as the agent recommended, over passing `--maxWorkers=4` by hand
- Why: nearly every test file starts its own Synapse, and its own bridge or notification service on a database of the run's one Postgres, which allows 100 connections. At Vitest's default, a 14-core machine ran 13 files at a time: Postgres refused clients ("too many clients already"), the slowed Synapses missed the timeouts, and the failed runs left their Synapse containers behind. A fixed four would instead raise a CI runner with few cores above its default.
- Scope: the test suite, locally and in CI.

## 2026-12-17, [Product] A licensed account's portal room points once to the guest account's room with the same Teams user

- Decision: once the same Teams user has a 1:1 portal room with an internal user's licensed account and another with one of their guest accounts, whichever opened first, the bridge bot posts, once, in the licensed account's room: « Une autre discussion Teams avec cette personne passe par votre compte invité chez <tenant>, dans ce salon : <link to the guest account's room> », then, on its own line, « Ce salon-ci reste relié à l’ancienne discussion, celle de votre compte sous licence. » The licensed account's room keeps relaying its chat. Each 1:1 portal room records, at its creation and no later, its internal user, the kind and tenant of their account in the chat and the Teams id of the chat's other member, and the room it pointed to, which makes the notice once; a room opened before this change takes no part. The black-box suite plays T11 in two orders: the guest account's room opening second, as #40 tells it, and first, when the licensed account's link comes after and its read opens the old chat's room.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#40](https://github.com/linagora/twake-teams-connect/issues/40), "Boîte noire, deux ordres", "À la création seule", "Ce texte"), as the agent recommended
- Why: the old chat keeps the earlier messages and Teams keeps it apart from the new one (T11 in `docs/prd.md`), so the internal user needs to know where the Teams user now writes, and a link takes them there. What a room records at its creation needs no Graph read; a room opened before would need its chat's members read again, with a link's token, for a case the rooms opened from now on cover. The notice names no one, since a display name never waits in the database, as the notices of the homeserver outbox do. The second order is the one a licensed account's link made after the guest account's gives.
- Scope: Lot 4, #40.

## 2026-12-17, [Tech] How a licensed account's portal room finds the guest account's room

- Decision: the two rooms match by a 1:1's internal user and the Teams id of the chat's other member, lowercased, whatever that member's tenant. The bridge looks for the other room each time it ensures a 1:1's portal room, after the room's opening notice, so the room that opens second finds the other; the notice waits until the licensed account's room has its opening notice settled and its history imported. An encrypted room takes no part. A licensed account's room with several guest accounts' rooms points to the first created. The link is `https://matrix.to/#/` followed by the room id, percent-encoded, and `?via=` with the homeserver's name. The link ends its line. The notice goes through the homeserver outbox, in the transaction that records the pointed room, and the bridge logs `portal room pointed to guest account room` with both rooms' ids.
- Decided by: the agent, in a session on #40, whose criteria give neither the match nor the link's form; confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended after the review of #40's change
- Why: a Teams user of the internal user's home tenant who writes to a guest account moves as a partner does, and the notice names neither. Before its opening notice and history settle, the licensed account's room would show the notice above them. A link to a room without its alias "should supply at least one server using `via`" ([Matrix specification v1.19](https://spec.matrix.org/v1.19/appendices/#routing), appendices, URIs, Routing, read 2026-12-17), and the internal user's homeserver holds the room. A client that links addresses in plain text may take the words after one in, which a line break leaves out. The outbox posts the notice after the bridge recorded it, and of two rooms that find each other at once, the one whose update points the room posts it.
- Scope: Lot 4, #40.

## 2026-12-17, [Architecture] The Twake Chat tab tells its own pusher by the pushkey it keeps

- Decision: the Twake Chat tab keeps the pushkey of its pairing with its session. At each start in Teams, it looks for a pusher with the notification service's app id and that pushkey among those `GET /_matrix/client/v3/pushers` lists, and pairs again when there is none. [The request to the Twake Chat team](twake-chat-client-changes.md), change 5, asks it of the Twake Chat web client.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#199](https://github.com/linagora/twake-teams-connect/issues/199), "Garder et consigner"), as the agent recommended, over leaving it to the Twake Chat team
- Why: spec [#188](https://github.com/linagora/twake-teams-connect/issues/188) pairs each session on its own, so that a sign-out ends that session's activity notifications alone (story 25). That list holds the pushers of every session of the user, and shows a pusher's device only under the experimental MSC3881 (Synapse v1.160.0, `synapse/rest/client/pusher.py`, read 2026-12-17).
- Scope: Lot 6.

## 2026-12-17, [API] The Twake Chat team chooses the Twake Chat tab's marker

- Decision: the marker in the tab's content URL that tells the Twake Chat web client it runs in Teams is the Twake Chat team's to choose; [the request to the Twake Chat team](twake-chat-client-changes.md) names the prototype's, the query parameter `teams`. The Teams app's package ([#198](https://github.com/linagora/twake-teams-connect/issues/198)) takes the tab's content URL, marker included, as a setting, so that it does not wait for the choice.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#199](https://github.com/linagora/twake-teams-connect/issues/199), "Laisser le choix"), as the agent recommended, over fixing the prototype's `teams` in the request
- Why: the client's code reads the marker, and the Twake Chat team writes that code; the package only writes the marker into the manifest.
- Scope: Lot 6.

## 2026-12-17, [Architecture] The homeserver outbox orders the calls per room and gives up a call queued a day before

- Decision: Replaces the decision of 2026-12-16, "The homeserver outbox keeps one order for all rooms until #210". The relay runs each room's calls in id order. Each round takes the oldest pending call of each room whose attempt is due, the one due the longest first, and a pass stops taking calls after half of `WORKER_STUCK_SECONDS`, as the inbox worker's. A call that fails for now holds back the later calls of its room alone. Once it was queued longer than `HOMESERVER_OUTBOX_RETRY_SECONDS`, 86400 by default, its next failure for now gives it up: it ends failed, with the warning `homeserver call given up` and the outcome `given_up` in `teams_connect_homeserver_actions_total`, and its room's next call goes. The black-box suite drives a room whose calls the homeserver proxy answers with a `503`: another user's answer arrives meanwhile, the room's second answer is never tried while the first waits, and both arrive in their order afterwards. With a bound of three seconds, an answer the homeserver keeps failing is given up after several attempts, and the room's next answer, which waited behind it, goes.
- Decided by: the maintainer on 2026-12-17 for the bound on a call's age and the two black-box tests ("Âge 24 h", "Boîte noire, 2 tests"), as the agent recommended; the agent, in a session on #210, for the order of the due calls across rooms, which the criteria leave open, confirmed by the maintainer on 2026-12-17 ("Confirmer") after the review of #210's change
- Why: one order for all rooms let a call that keeps failing in one room hold back the calls of every other room, and anyone can bring about calls in a room the bridge does not control (decision of 2026-12-16). A call's age needs no new column and clears a room whose calls all keep failing at most a day after its last call, where a bound counted from each call's first failure could hold such a room a day per call; a day outlasts a homeserver's outage of a day. A call the homeserver does not answer takes the gateway's 15 seconds, and a pass runs one call at a time: taken by id, the calls of a few such rooms, older than another room's call, could fill every pass, while taken by the time they came due, each delays it by one attempt at most.
- Scope: #210.

## 2026-12-17, [Tech] The Teams app's manifest is at version 1.17

- Decision: the Teams app package's manifest is at version 1.17, the tab prototype's. CI checks it against Microsoft's JSON schema of that version, kept in the repository as `https://developer.microsoft.com/json-schemas/teams/v1.17/MicrosoftTeams.schema.json` served it on 2026-12-17 (`test/teams-app/MicrosoftTeams.schema.v1.17.json`, SHA-256 `87a5c136c48597686402ee509c4de59fc54f53b8262649c5fbf01748affc938e`). The schema is JSON Schema draft 4, which Ajv reads through `ajv-draft-04`, of the Ajv project, under the MIT licence.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#198](https://github.com/linagora/twake-teams-connect/issues/198), "1.17"), as the agent recommended, over 1.30
- Why: Microsoft lists 1.30 as the latest version and keeps 1.17 among the others, without retiring it ([App manifest schema reference](https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/) [2026-12-04], read 2026-12-17). The tab prototype's runs uploaded a manifest 1.17 to the org catalog, and opened its tab in Teams on the web and in Teams for Mac; no run has tried 1.30.
- Scope: Lot 6, #198. The licence check of the dependencies, before `LICENSE`, covers fflate, ajv and ajv-draft-04, and the terms of Microsoft's schema.

## 2026-12-17, [UX] The Teams app's icons come from the Twake Chat logo

- Decision: the Teams app's color icon is the Twake Chat logo's gradient on a full square, with the logo's bubble in white within the icon's safe area of 120 by 120 pixels; its outline icon is the bubble in white on a transparent background. Both come from `assets/logo.svg` of linagora/twake-on-matrix (AGPL-3.0) at `167d8e19b55e`; `teams-app/` keeps their SVG sources, and the PNGs that `rsvg-convert` renders from them.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket #198, "Logo Twake Chat"), as the agent recommended, over the prototype's neutral icons and over icons the maintainer would give
- Why: the Teams colleagues find Twake Chat in Teams by the logo they know. Teams asks for a color icon of 192 by 192 pixels, a full-bleed square whose logo keeps within the safe area ([design-teams-app-icon-store-appbar](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/design/design-teams-app-icon-store-appbar) [2026-06-04]), and for "a transparent 32x32 PNG outline icon. The border color must be white." ([root-icons](https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/root-icons) [2026-11-25]), both pages read 2026-12-17.
- Scope: Lot 6, #198.

## 2026-12-17, [Product] The Teams app names LINAGORA as its publisher, with the organization's privacy and terms pages

- Decision: the manifest's developer is LINAGORA, with this repository as its website; its privacy statement and its terms of use are those of the organization that runs the notification service, given by two settings without default, in HTTPS: `TEAMS_APP_PRIVACY_URL` and `TEAMS_APP_TERMS_URL`.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket #198, "LINAGORA + 2 réglages"), as the agent recommended, over four settings and over four pages of LINAGORA
- Why: the manifest requires the four (Microsoft's schema of manifest 1.17). LINAGORA writes the Teams app, and the organization that runs the notification service answers for the data it handles.
- Scope: Lot 6, #198.

## 2026-12-17, [Tech] How a command writes the Teams app package

- Decision: `dist/notification-service/teams-app-package-cli.js`, in the bridge's image, writes the package on its standard output, as the image prints the bridge's registration, with fflate (MIT, without dependencies); the icons sit in `teams-app/`, which the image copies. The manifest's id is the Microsoft Entra app's client id, and its Application ID URI comes from the tab's host and that client id. `docs/setup-m365.md` gives the tenant admin's steps, which no script takes.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket #198, "Oui, tout"), as the agent recommended, over a zip writer of the repository's own and over a setting for the manifest's id
- Why: one command, from the image a deployment pins already, gives the tenant admin the zip to upload, and the test reads it with Info-ZIP's `unzip`, a reader other than the writer. The manifest's id stays the same from one package to the next, as the client id does, with no setting to keep; Microsoft's schema asks only for a GUID (manifest 1.17). Teams' single sign-on takes `api://`, the domain the tab is served from, then the client id ([tab-sso-register-aad](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad) [2026-11-03], read 2026-12-17). The run of #200 sets the Teams app up by hand along the documented steps, which tries them.
- Scope: Lot 6, #198.

## 2026-12-17, [Tech] The Teams app package's settings, texts and bytes

- Decision: the command reads `MICROSOFT_CLIENT_ID` and `TEAMS_TAB_ENTITY_ID` as the notification service does, `TEAMS_TAB_CONTENT_URL`, the tab's content URL with its marker, in HTTPS, `TEAMS_APP_VERSION`, as MAJOR.MINOR.PATCH, 1.0.0 by default, and the publisher's two pages. `TEAMS_TAB_ENTITY_ID` takes 64 characters at most, for both. The manifest's texts are in French; the app is named "Twake Chat", its tab "Discussions", and its accent color is the start of the logo's gradient, `#8135FE`. Each file of the zip carries the time 1980-01-01 00:00, so that the same settings write the same bytes. The image workflow runs the command in the image it built.
- Decided by: agent (session, ticket #198); confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended after the review of #198's change
- Why: the two shared settings keep the manifest's tab and the notification service's links on one Teams app. Teams accesses a tab "via HTTPS" ([apps-package](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/apps-package) [2026-06-30], read 2026-12-17). "Changes to your manifest should cause a version change", in semver, and the manifest's entity id takes 64 characters at most (Microsoft's schema of manifest 1.17). The Teams colleagues read French, as the bridge's notices and the activity notifications do. A test from the sources does not see the image, which the tenant admin runs.
- Scope: Lot 6, #198.

## 2026-12-17, [Tech] The Twake Chat tab's content URL is on the Twake Chat web client's origin, without a port

- Decision: the Teams app package's command reads `TWAKE_CHAT_URL` too, and refuses a `TEAMS_TAB_CONTENT_URL` on another origin or with a port. The manifest's valid domain and the Application ID URI take the URL's domain.
- Decided by: the maintainer, in the review of #198 on 2026-12-17 ("Même origine, sans port"), as the agent recommended, over refusing a port only and over keeping a port in the valid domain and the Application ID URI
- Why: the pairing route answers the origin of `TWAKE_CHAT_URL` only (decision of 2026-12-16, "The pairing route's settings and metric"): a tab on another origin would pair no Teams colleague, and nothing would say why before the first sign-in. Microsoft's pages say nothing of a port in a valid domain ([App manifest schema reference](https://learn.microsoft.com/en-us/microsoft-365/extensibility/schema/root) [2026-11-25]) or in an Application ID URI ([tab-sso-register-aad](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad) [2026-11-03]), both read 2026-12-17.
- Scope: Lot 6, #198.

## 2026-12-17, [Product] T11 runs with the home tenant after the proof of concept

- Decision: the proof of concept sets up no tenant for T11, which stays BLOCKED in `docs/test-report.md`. T11 runs with the home tenant once the sponsor opens it to the bridge, after the proof of concept ([#25](https://github.com/linagora/twake-teams-connect/issues/25)), and the Go for removing Microsoft licences carries it as a condition.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Pas de nouveau tenant"), over a new trial tenant the agent had first recommended
- Why: a run needs a licensed account in one tenant and a guest account of the same internal user in another, with external access between the two: the home tenant, or the test tenant and a new trial tenant, with a licence, an invitation and up to 12 hours before the guest account has access to Teams ([setup-m365.md](setup-m365.md)). The black-box suite plays T11 in both orders (#40). What only a run shows is whether Graph gives the Teams user the same id in both chats, by which the bridge matches the two portal rooms; if it does not, each room still relays its chat, and only the notice that points from the licensed account's room to the guest account's is missing (`ensureLicensedRoomPointed` in `src/modules/bridging/guest-account-rooms.ts`).
- Scope: Lot 4, T11.

## 2026-12-17, [Product] The production readiness review gives each scope a verdict for a pilot

- Decision: a verdict of `docs/production-readiness.md` opens a pilot, which starts when the sponsor is back in early January 2027; whether all its internal users chat through the bridge is decided after the pilot. The review is in French. For each scope, 1:1, groups, inter-tenant and the removal of Microsoft licences, it judges feasibility, compliance, remaining licences and operability apart (`docs/prd.md`, §10), each with its evidence, and names each condition of a Conditional Go with who lifts it and how it is checked: what waits for the sponsor becomes a named condition. The agent proposes a Conditional Go for 1:1, groups and inter-tenant. Their common conditions are the sponsor's written agreement under clause 3(b)(3), its data protection officer's opinion, a lawyer's reading of §14(b) of the EU commitments (`docs/feasibility.md`, §11, action 3) and the platform ready in production (Lot 7). Their own are T07 for 1:1; #15, #18 and #20, or their limits, for groups; #24 and #25 for inter-tenant. The risks under clauses 3(b)(13) and 3(b)(14) stay accepted (`docs/feasibility.md`, §10). The verdict on the removal of Microsoft licences, and the count of the licences that remain, wait for the sponsor's data on its partners; T11 is one of its conditions (decision of 2026-12-17, "T11 runs with the home tenant after the proof of concept"). The agent writes the review during the holidays; the maintainer accepts the first three verdicts by merging it, and Lot 5 closes with the fourth.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("À ton acceptation", "4 dimensions", "Français", "Conditions de chaque Go", "D'accord", "Pendant le run, tu merges"), as the agent recommended
- Why: the sponsor is away until early January 2027, so the review cannot wait for its inputs. A pilot with a few internal users tries what the test tenants cannot: the sponsor's tenant, its partners and their policies. `docs/prd.md`, §10, asks for the four dimensions to be shown apart.
- Scope: Lot 5.

## 2026-12-17, [Product] LINAGORA runs each sponsor's bridge on a platform from the pilot on

- Decision: from the pilot on, LINAGORA runs each sponsor's bridge on a platform, built in this repository as Lot 7 of `docs/prd.md`, with its own spec and tickets. A sponsor is a Twake Workplace B2B organization, whose one bridge serves all its partner tenants; the platform serves no other homeserver. Each bridge is a process of one installation of the platform ([ADR 0009](adr/0009-run-each-sponsors-bridge-as-a-process-of-the-platform.md)). During the pilot, the platform admin keeps each bridge's allowlist and tenants through an API and a command line, whose token OpenBao keeps; removing an internal user from the allowlist ends their links. A web console comes later, with the organization admin's. The platform is due on Monday 2027-01-04 with four parts: creating and deleting a bridge, keeping its allowlist and tenants, counting billed internal users, and one verified LINAGORA Entra app ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)). Deleting a bridge ends all its links, as an unlink does, removes its registrations and drops its database. Case 2's notification service stays off the platform for the pilot.
- Decided by: the maintainer, in a session with the agent on 2026-12-17, who proposed the platform ("SaaS dès le pilote"), then as the agent recommended ("Un pont par commanditaire", "Twake Workplace seulement", "LINAGORA pour le pilote", "Ce dépôt, Lot 7", "Pas pour le pilote", "Lundi 4 janvier 2027", "API + ligne de commande", "Commande dans le MVP")
- Why: the maintainer wants LINAGORA to run several bridges on one service and bill their users. With the platform ready for the pilot, the sponsor's bridge is the first one it creates, not one to move onto it later. Microsoft's API terms ask for a policy of retention and deletion, "including deleting all data when your user abandons your Application" (clauses 5(a) to 5(d), `docs/feasibility.md`, §4.13): a sponsor who leaves has its bridge deleted with its data.
- Scope: Lot 7.

## 2026-12-17, [Product] The sponsor pays for each billed internal user

- Decision: the sponsor pays for each billed internal user, who had a link, broken or not, on at least one day of the month. During the pilot the platform counts them and gives a statement for each sponsor and month; LINAGORA invoices. The review gives a cost per billed internal user, from the resources measured, beside Microsoft's licences at their public prices, dated; no selling price goes in this repository.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Commanditaire, par lien actif", "Une liaison présente", "Coût par collaborateur"), as the agent recommended
- Why: a link is what the bridge keeps for an internal user, and a broken one waits for the user to make it again. Counting the days of a month bills a user who joins or leaves during it.
- Scope: Lot 7, Lot 5.

## 2026-12-17, [Architecture] One verified LINAGORA Entra app, with a certificate, for every bridge of the platform

- Decision: every bridge of the platform acts on Teams through one multi-tenant Entra app ([ADR 0010](adr/0010-one-verified-linagora-entra-app-for-every-sponsor.md)). LINAGORA registers it in its tenant tied to its Microsoft AI Cloud Partner Program account, and a LINAGORA person who holds the roles verifies its publisher, along steps the agent writes; if the publisher is not verified on 2027-01-04, the pilot starts with the app unverified. The app authenticates with a certificate whose private key OpenBao keeps, which Lot 7 adds to the Graph adapter; the platform keeps no client secret.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Une app LINAGORA vérifiée", "Tenant LINAGORA + repli", "Certificat avant le pilote"), as the agent recommended
- Why: see ADR 0010. Microsoft recommends a certificate over a client secret, which lasts 24 months at most ([Add credentials](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials), updated 2026-11-17, read 2026-12-17).
- Scope: Lot 7.

## 2026-12-17, [Architecture] What the platform gives each bridge on its organization

- Decision: each bridge has a database and a role of its own, which the platform creates on the shared Postgres; if OVH's managed PostgreSQL does not let it, a schema and a role of its own in the platform's database, which staging shows. The platform registers each bridge on its organization's Synapse through the chat control plane's current API, as the bridge of the development platform was on 2026-12-12 (`docs/deploy.md`): its two registrations in Secrets of the organizations' namespace, which the Secret `twake-chat-values-<orgId>` names, then a forced update. On the platform, the double-puppeting registration covers every account of the organization's server, `@.*:<server name>`, not exclusive, instead of the allowlist's accounts: written once when the bridge is created, it lets the allowlist change without a new render of the organization's Synapse. The bridge still acts in an internal user's name for a linked internal user alone; its token can act as any account of the organization, and the review's threat model covers it.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Un processus par pont", "Son API actuelle", "Base par pont, sinon schéma", "Tous les comptes de l'org"), as the agent recommended
- Why: a database per bridge keeps the sponsors apart as ADR 0009's processes do. Today each change of the allowlist renders the double-puppeting registration again (`makeDoublePuppetRegistration` in `src/homeserver/registration.ts`), and Synapse reads its registrations when it starts (`docs/deploy.md`): on the platform, each user added or removed would restart the organization's Synapse. The control plane's README, read 2026-12-17, lists no route that registers an application service; the deployment team is asked whether one could come.
- Scope: Lot 7.

## 2026-12-17, [Infra] The platform goes to production B2B through staging, which the deployment team applies

- Decision: the pilot runs on Twake Workplace's production B2B, where the sponsor's organization has to exist. The platform goes there from GitLab's `twake-workplace-apps`: its branch `main` deploys staging, where the platform creates the bridge of a test organization and the whole path is run, then a merge request to `prd` deploys production. The agent writes these merge requests; the deployment team merges and applies them, and gives the platform its secrets, its database, its rights on the organizations' Secrets, the control plane's operations token and its public name. On the development platform, the platform creates the bridge of a new organization, and organization `mmmf3da87`'s bridge stays as it is; the agent merges and applies the cozy-apps merge requests there, never staging's or production's.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Production B2B", "Demande groupée ce jour", "Oui, dev seulement", "Oui, organisation de test", "Nouvelle organisation"), as the agent recommended
- Why: production B2B deploys from `twake-workplace-apps`, branch `prd`, whose apply job is always manual, and cozy-apps deploys the development platform alone (twake-workplace-apps' `README.md` and `environments.yaml` on `prd`, cozy-apps' `environments.yaml`, read 2026-12-17). A new organization runs, on the development platform, the path the sponsor's organization runs in production: from an organization without a bridge.
- Scope: Lot 7.

## 2026-12-17, [Product] What comes before the pilot, and how the agent works over the holidays

- Decision: before the pilot, in this order: the platform (Lot 7), then #37, #73, #20, #15 and #18. What is not merged on 2027-01-04 becomes a limit at the pilot's start. `ChatMember.ReadWrite` stays in the sign-in's scopes for #15, and leaves them before the pilot's consents if #15 is not merged by then. The review lists the limits the pilot accepts: #76, #80, #98, #120, #121 and #213. Once the maintainer has validated Lot 7's spec and tickets, the agent implements them alone over the holidays and merges each pull request on green CI, except the review's; it stops at an account, a consent or a tenant, and gives the steps. During the pilot the maintainer is the platform admin, in working hours, without on-call: the review records it as a limit, with targets to measure during the pilot rather than commitments. The review's threat model covers the assets, the boundaries, the isolation between bridges, the control plane's operations token and the Entra credential, with a ticket for each gap; an external audit is a condition of the generalisation, not of the pilot.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Plateforme d'abord", "La garder pour #15", "Autonomie, merges au vert", "Menaces + audit", "Cibles mesurées", "Toi, heures ouvrées"), as the agent recommended; the maintainer chose the tickets before the pilot
- Why: the pilot cannot start without the platform, which has to be ready over the holidays, by 2027-01-04.
- Scope: Lot 5, Lot 7.

## 2026-12-17, [Infra] The chart runs the notification service when its values turn it on, with or without the bridge

- Decision: the chart's values hold a block of the notification service's own, `notificationService`, off by default, with its settings, its Secret, its Service and its Ingress; `bridge.enabled`, true by default, leaves the bridge out when false. The bridge's values stay where they are.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket [#197](https://github.com/linagora/twake-teams-connect/issues/197), "bridge.enabled + bloc"), as the agent recommended, over moving the bridge's values under a key `bridge`
- Why: a sponsor with the Twake Chat tab alone runs the notification service without the bridge (decision of 2026-12-16, "The notification service is a service of its own in this repository"), and a release of the bridge keeps its values as they are.
- Scope: Lot 6, the chart.

## 2026-12-17, [Infra] The notification service upgrades without a pause

- Decision: the chart runs one replica of the notification service, and upgrades it with a rolling update: the new process starts, and migrates the database, before the old one stops. The notification service's migrations therefore keep the previous version working: one that drops or renames what the running version reads waits for the release after it.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 (ticket #197, "RollingUpdate, 1 réplique"), as the agent recommended, over `Recreate`, as for the bridge; the constraint on migrations, in the review of #197 ("Consigner la contrainte"), as the agent recommended, over going back to `Recreate`
- Why: the push gateway keeps answering the homeserver through an upgrade, and two processes at once do no harm: the send worker's passes run one at a time across processes, under an advisory lock, and a push that reaches the service twice is stored once, by its Teams user and its event. For the same reason, a second replica would add no sending capacity. The bridge runs one process at a time because its send queue paces its calls to Graph in its process's memory (decision of 2026-12-06, "The chart runs one bridge process at a time").
- Scope: Lot 6, the chart, and the notification service's migrations.

## 2026-12-17, [Infra] The notification service's names, Secret, Service and public route in the chart

- Decision: the chart names the notification service's Deployment, Service and Ingress `<release>-notification-service`, and its pods `app.kubernetes.io/name: twake-teams-connect-notification-service`. Its secret settings, `DATABASE_URL`, `MICROSOFT_CLIENT_SECRET` and `SENTRY_DSN`, come from a Secret of its own: the platform's, named in `notificationService.existingSecret`, or the chart's, from `notificationService.secretEnv`. The URL each pusher names is by default its Service's, `http://<release>-notification-service.<namespace>.svc:8080/_matrix/push/v1/notify`. Its Ingress routes `/pairings` alone, as an exact path. Both services run under the release's ServiceAccount, whose token neither mounts.
- Decided by: agent (session, ticket #197); confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended after the review of #197's change
- Why: a Deployment's selector cannot change once installed, and the bridge's Service selects the pods named `twake-teams-connect`, so that a name of its own keeps each Service on its own pods. The notification service's client secret is the Teams app's Microsoft Entra app's, under the bridge's variable name (decision of 2026-12-16, "The notification service's code, port and settings"). The homeserver reaches the push gateway through the cluster's Service, and the pairing route is the only one the tab calls from the browser (spec [#188](https://github.com/linagora/twake-teams-connect/issues/188), Deployment, and story 35).
- Scope: Lot 6, the chart.

## 2026-12-17, [Infra] The homeserver lets its pushers reach the notification service's Service alone

- Decision: [docs/deploy.md](deploy.md) has the homeserver's `ip_range_whitelist` name each ClusterIP of the notification service's Service alone, as a single address, `/32` in IPv4 and `/128` in IPv6, and `push.include_content` set off only once the Twake Chat team agrees.
- Decided by: agent (session, ticket #197); confirmed by the maintainer on 2026-12-17 ("Confirmer"), as the agent recommended after the review of #197's change
- Why: an address the list names is open to the homeserver's federation and identity server requests too ([Configuration Manual](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), read 2026-12-17), so that the range of the cluster's Services would open each of them to those requests; and Synapse refuses a name of which any address is refused (development stack's homeserver, run of 2026-12-16), so that a dual-stack Service needs both. `push.include_content` covers every pusher of the homeserver, the Twake Chat apps' included (spec #188, "Message content").
- Scope: Lot 6, docs/deploy.md.

## 2026-12-17, [Infra] The platform keeps other pods away from the push gateway

- Decision: the chart adds no NetworkPolicy. [docs/deploy.md](deploy.md) says that only the homeserver and the ingress controller need the notification service's port 8080, and that a platform whose cluster applies network policies keeps other pods away with one of its own.
- Decided by: the maintainer, in the review of #197 on 2026-12-17 ("Documenter"), as the agent recommended, over an optional NetworkPolicy in the chart
- Why: the pods to let in carry labels of each platform's own, the homeserver's and the ingress controller's, which the chart cannot know; and a pod that reaches the push gateway still changes nothing without the pushkey of a pairing, which the gateway rejects otherwise (decision of 2026-12-17, "The push gateway rejects a pushkey of no pairing"). The bridge's chart has none either.
- Scope: Lot 6, docs/deploy.md.

## 2026-12-17, [Product] An activity notification sent again overrides the first, in a chain of its Teams colleague and event

- Decision: each request to Graph's `sendActivityNotification` carries a `chainId` of its own Teams colleague and event, the first 53 bits of a SHA-256 hash of both, so that an activity notification the service sends again for the same event takes the place of the first in the Teams colleague's feed, as one whose outcome it could not keep after Graph took it.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("chainId par événement"), as the agent recommended, over documenting the window between Graph's answer and the commit as accepted
- Why: the service cannot tell whether Graph took an activity notification whose outcome a crash or a failed commit lost, so that it sends it again; Graph documents `chainId` as "Used to override a previous notification" ([userTeamwork: sendActivityNotification](https://learn.microsoft.com/en-us/graph/api/userteamwork-sendactivitynotification?view=graph-rest-1.0), updated 2025-11-08, read 2026-12-17). It says neither how Teams shows an override nor whether a chain belongs to one Teams colleague, so that the chain names both; no run in Teams has checked the display yet. 53 bits are the most a JSON number carries exactly, within Graph's Int64.
- Scope: Lot 6, #195.

## 2026-12-17, [Tech] The simulator plays an override by putting the activity notification in the place of the one before it

- Decision: the simulator lists every activity notification it receives, and apart from them the Teams colleagues' feeds, where one of a chain the Teams colleague holds already takes its place. The tests read both: what Microsoft received shows a resend, the feed what the Teams colleague keeps.
- Decided by: agent (session, ticket #195); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: Graph documents that a notification of a chain overrides the one before it, not how Teams shows it (decision of 2026-12-17, "An activity notification sent again overrides the first"); in place is the plainest reading, which a run in Teams confirms or corrects. Spec #188's black-box suite asserts the activity notifications the simulator received, which the feed alone would hide.
- Scope: Lot 6, the simulator, #195.

## 2026-12-17, [Infra] Activity notifications are purged three days after their push, once they have an outcome

- Decision: a purge deletes each activity notification that has an outcome once `ACTIVITY_NOTIFICATION_RETENTION_SECONDS`, three days by default, have passed since its push, by the database's clock; one still due stays. The chart's values and `.env.notification-service.example` describe the setting.
- Decided by: the maintainer, in a session with the agent on 2026-12-17 ("Après le push, issue connue"), as the agent recommended, over a column of its own for the time of the outcome
- Why: the homeserver pushes again what got no answer for up to 24 hours (Synapse v1.160.0, read 2026-12-16), counted from its push, so that the key of an activity notification serves until then, whenever its outcome came; a push it repeats after the purge is stored again, and its activity notification, sent again in its chain, takes the place of the first. A partial index on the push's time, for the rows that have an outcome, serves the purge without a new column. #195's criterion reads "some days after their outcome": its closing comment says why the delay counts from the push.
- Scope: Lot 6, #195, the chart.

## 2026-12-17, [Infra] The activity notification purge is a worker of its own

- Decision: the purge runs apart from the send worker, as the bridge's file URL purge does: every minute, or every retention when shorter, under an advisory lock of its own, it deletes at once every activity notification past its retention and logs their count, `activity notifications purged`. Live turns false when its pass runs longer than `WORKER_STUCK_SECONDS`, and `SIGTERM` stops it after the send worker.
- Decided by: agent (session, ticket #195); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: a minute keeps the table within a minute of its retention, and a delete of a minute's rows needs no batches; a retention of a second, set for tests, is purged within itself. The send worker's passes stay about sending only.
- Scope: Lot 6, #195.

## 2026-12-18, [Product] Any 403 to an activity notification reads as the Teams app not installed for its Teams user

- Decision: the adapter reads Graph's `403` to `sendActivityNotification` as `UNSUPPORTED`, whatever its body: the Teams app lacks the operation for that Teams user. The worker counts it `app_not_installed`, never sends it again, and logs `teams app not installed` outside the event's log context, with the pairing's id alone. This replaces, for a `403`, the outcome `failed` of "An activity notification Microsoft does not take fails without a retry until #196", and adds `app_not_installed` to the counter of "The activity notifications' settings, metrics and answers" (both 2026-12-17).
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: Microsoft's pages name no status for a Teams user without the app ([Send activity feed notifications to users in Microsoft Teams](https://learn.microsoft.com/en-us/graph/teams-send-activityfeednotifications), updated 2026-11-26, and [userTeamwork: sendActivityNotification](https://learn.microsoft.com/en-us/graph/api/userteamwork-sendactivitynotification?view=graph-rest-1.0), updated 2025-11-08, both read 2026-12-17), and the tab prototype's run got a `403` before the app was installed (docs/research/2026-12-15-teams-tab-prototype-run.md, 16:50:04). A missing permission of the whole app would answer the same, and only the tenant admin mends either, as with a consent only the tenant admin gives, which the bridge reads as `UNSUPPORTED` too. The ticket asks for the pairing's id only, by which the bridge admin finds whom the app should be installed for; the pairing serves again once it is.
- Scope: Lot 6, #196.

## 2026-12-18, [Tech] The simulator plays Graph's failures as faults scripted for the next activity notifications

- Decision: the simulator's control surface scripts the faults that befall the next activity notifications, one each, in their order, at most a hundred at a time, as the bridge's simulator scripts its own; Microsoft answers each once the simulator's delay is over, as it answers a notification it takes. The adapter reads a fault as the Graph adapter reads Graph's answer, through the same function.
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: a test then plays a failure for one notification and sees whether the service sends it again; the delay lets the homeserver push an event to every pusher of a Teams colleague before the answer comes.
- Scope: Lot 6, the simulator, #196.

## 2026-12-18, [Product] Ending a pairing deletes it

- Decision: when Graph answers `404` to an activity notification, the send worker reads it as a Teams user Microsoft no longer knows and deletes each of their pairings, in the commit that keeps the outcome `failed`, with a line `pairing ended` naming each pairing's id. Their pushkeys then name no pairing, so that the push gateway rejects them and the homeserver drops their pushers. Their other due activity notifications go as any, and end the same way; a failure to get the app's token never reads as that `404`. This replaces, for a `404`, the decision "An activity notification Microsoft does not take fails without a retry until #196" (2026-12-17), whose outcome stays `failed`.
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: nothing reads an ended pairing, and the push gateway already rejects a pushkey of no pairing; a column for the end would keep a pushkey's hash that serves nothing. The Teams colleague pairs again from the tab once Microsoft knows them. Microsoft's pages name no status for a Teams user it does not know (the two pages of the decision on `403` above); Graph answered `404` `Request_ResourceNotFound` to Get user for an address the test tenant does not hold (run E7 of 2026-11-14, docs/feasibility.md), and that sendActivityNotification answers the same for a Teams user it does not know is a hypothesis, which a run with an unknown object id checks.
- Scope: Lot 6, #196.

## 2026-12-18, [Architecture] An activity notification Microsoft failed goes again with a backoff, until it would come too late

- Decision: when the adapter returns `TRANSIENT`, a `5xx` or a request without an answer within the 30 seconds of the bridge's Graph client, the send worker keeps the count of attempts and a next attempt after the wait Microsoft named, or else after a backoff of one second doubled at each attempt, up to a minute, by the service's clock. Each pass first drops each activity notification still unsent `ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS` after its push, 600 by default, by the database's clock that stamped the push: its outcome is `dropped`, counted, and a line names its event and its pairing. The database also tells how long each due one has left, which the process counts down: one whose bound passes while Microsoft answers those before it in the pass is left for the next pass to drop. An outcome or a next attempt is kept only while the activity notification has none, so that the first outcome kept stands, counted once. Each attempt made again counts in `teams_connect_teams_retries_total`, the bridge's counter, under the operation `sendActivityNotification`. This replaces "An activity notification Microsoft does not take fails without a retry until #196" (2026-12-17) for these failures, and adds `dropped` to the counter of "The activity notifications' settings, metrics and answers" (2026-12-17).
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: spec #188 retries a timeout or a `5xx` with a backoff and drops what is still unsent ten minutes after its push, since a late activity notification misleads. The backoff and its ceiling are the bridge's (`src/modules/bridging/retry.ts`), and the bound of ten minutes is the spec's. A request without an answer may have reached Microsoft: sent again in its chain, it takes the place of the first (#195). The next attempt is set and read by the same clock, so that a database whose clock runs ahead never sends it early; the drop reads the database's, which stamped the push, and the count down crosses from one clock to the other only as a length of time. A pass reads up to twenty due ones and may wait 30 seconds on each: the bound read with the batch alone would let one go minutes late. The bridge's counter lets one dashboard read the retries of both services.
- Scope: Lot 6, #196.

## 2026-12-18, [Architecture] A 429 holds every activity notification until its wait is over

- Decision: when Graph answers `429` to an activity notification, which the adapter reads as `RATE_LIMITED`, the send worker sends no activity notification until the `Retry-After` is over, or else a backoff of one second doubled at each `429` in a row, up to a minute; the activity notification keeps that wait as its next attempt, and each pass still drops the late ones meanwhile. The hold lives in the worker's memory and covers every tenant the service sends to. The call counts in `teams_connect_teams_rate_limited_total`, the bridge's counter, and in `teams_connect_teams_retries_total`, under the operation `sendActivityNotification`. This replaces "An activity notification Microsoft does not take fails without a retry until #196" (2026-12-17) for a `429`.
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: spec #188 waits out a `429`'s `Retry-After` before trying again, and Microsoft asks a throttled app to wait the `Retry-After`, or to back off exponentially when it names none (Microsoft Graph throttling guidance, updated 2025-08-06, read 2026-12-17). Graph limits sendActivityNotification for the app, 5 requests a second in a tenant and 50 across tenants (Microsoft Graph service-specific throttling limits, updated 2026-11-19, read 2026-12-17): the next activity notifications would meet the same limit, which may be the one across tenants. The backoff counts the `429`s in a row, not the attempts of the activity notification that met the last one, which may have failed before for another cause. Only the wait of the activity notification Microsoft throttled is kept in the database: a service that starts again sends the others at once, and a rolling update runs a new process that knows nothing of the old one's hold, the pass's advisory lock only keeping them from sending at the same time. Either way a `429` holds it again, at the cost of one more call Microsoft refuses.
- Scope: Lot 6, #196.

## 2026-12-18, [Architecture] The service sends at most four activity notifications a second

- Decision: the send worker starts a call to Graph 250 milliseconds at least after the last one ended, whoever the Teams colleague, in the process's memory, with the bridge's spacing (`src/infra/spacing.ts`).
- Decided by: agent (session, ticket #196); confirmed by the maintainer on 2026-12-18 ("Toutes confirmées"), as the agent recommended after the night run of #195 and #196
- Why: spec #188 paces the sends under Graph's limits. Graph serves sendActivityNotification five requests a second for the app in a tenant, 50 across tenants, and throttles an app that keeps above about 83 percent of a limit over a longer window (Microsoft Graph service-specific throttling limits, updated 2026-11-19, read 2026-12-17): four a second keeps under both in a tenant. Should one Entra app serve the notification services of every sponsor, as one serves every bridge (2026-12-17), eleven of them sending at full pace for long would pass the limit across tenants, which a `429` then holds (decision above). The spacing lives in memory for the reasons the hold does, and a rolling update may let two calls come closer than the spacing once.
- Scope: Lot 6, #196.

## 2026-12-18, [Architecture] Activity notifications fail at once while Microsoft rejects the Teams app's credentials

- Decision: when Microsoft rejects the Teams app's own credentials, a client secret wrong or expired, which the adapter returns as `CREDENTIALS_REJECTED`, each due activity notification ends `failed` at once, without a retry, as "An activity notification Microsoft does not take fails without a retry until #196" (2026-12-17) had it for every failure. #196's retries stay for `RATE_LIMITED` and `TRANSIENT`.
- Decided by: the maintainer, in a session with the agent on 2026-12-18 ("Garder"), as the agent recommended, over retrying them until their bound after the push
- Why: only the bridge admin mends the app's credentials (the port's `checkHealth`), which usually takes longer than the ten minutes an activity notification may wait. The health check alerts once, `teams app credentials rejected`, and readiness turns false meanwhile, while `failed` counts each activity notification. The bridge retries only `RATE_LIMITED` and `TRANSIENT` failures too (`src/modules/bridging/retry.ts`).
- Scope: Lot 6, #196.

## 2026-12-18, [Product] A Teams colleague Microsoft does not know reads as the Teams app not installed

- Decision: with the Teams app's resource-specific permission alone, `TeamsActivity.Send.User`, Graph answers `403` to an activity notification for an object id Microsoft does not know, as for a Teams colleague without the app. The service counts it `app_not_installed`, logs `teams app not installed` with the pairing's id, and keeps the pairing. Only a `404` ends a Teams user's pairings, and no run has got one. This replaces the hypothesis of "Ending a pairing deletes it" (2026-12-18), whose handling of a `404` stays.
- Decided by: the maintainer, in a session with the agent on 2026-12-18 ("Garder et documenter"), as the agent recommended, over a ticket to end the pairings of Teams colleagues who left and over removing the end on a `404`
- Why: the run of 2026-12-18 got `403` "Missing role permissions on the request" for an object id no tenant holds, with no role and no resource-specific grant on the request. The tab prototype's run got the same answer before the Teams app was installed (docs/research/2026-12-18-chain-id-run.md). The product asks for no tenant-wide permission (docs/setup-m365.md). The log names the pairing, by which the bridge admin finds a Teams colleague who left. A `404`, should Graph answer one, still ends the pairings.
- Scope: Lot 6, #196.

## 2026-12-18, [Architecture] How the platform runs its bridges, as spec #234 has it

- Decision: spec [#234](https://github.com/linagora/twake-teams-connect/issues/234) settles, beyond the grill of 2026-12-17: one sign-in callback, `/signin/callback`, for every bridge of the platform, which the platform routes by the bridge's id in front of the OAuth state; a change of a bridge's allowlist or tenants starts its process again, gracefully, and the bridge ends at its start the links the allowlist no longer allows (#17's criterion on the allowlist); each bridge records when each of its links starts and ends, the platform copies those periods every hour and once more before a deletion, and a pure function gives a month's billed internal users, the months running in UTC; a public listener for the bridges' public paths under `/bridges/<id>/` and the callback, and an internal one for the admin API, the homeserver transactions and the metrics; deleting a bridge starts it again with an empty allowlist, copies its periods a last time, then removes its registrations and its database, its row staying for the statements; each step of a creation or a deletion may run again; a schema per bridge waits for staging to show that the managed PostgreSQL refuses a database per bridge; the notification service keeps its client secret, off the platform for the pilot. The spec's tickets are #236 to #249.
- Decided by: agent, in the spec it wrote for Lot 7; accepted by the maintainer with its publication on 2026-12-18 ("Publier"); the months in UTC by the maintainer ("UTC"), as the agent recommended
- Why: one callback spares a change of the Entra app at each new bridge; a restart reuses the bridge's own reading of its settings and its graceful stop; link periods count a link made and ended within the same day; the public address exposes no administration; the deletion reuses the end of links at start; a creation or a deletion that fails midway leaves nothing to clean by hand.
- Scope: Lot 7.

## 2026-12-18, [Architecture] The platform's admin API lives under /api, apart from the bridges' paths

- Decision: the internal listener serves the admin API under `/api`, `/api/bridges` and the routes after it, with the platform's admin token, and forwards what comes under `/bridges/<id>/` to that bridge, without the token. Spec #234's routes keep their names under the prefix.
- Decided by: agent (autonomous run of Lot 7, ticket #237)
- Why: the bridges' paths and the admin routes would otherwise share `/bridges/<id>/`, where a homeserver's transaction carries its own token and an admin route the admin token; a prefix keeps the token check on the admin routes alone, and a bridge's path never meets an admin route.
- Scope: Lot 7, #237.

## 2026-12-18, [Architecture] A bridge of the platform gets the platform's BRIDGE_ settings and its own, and no other

- Decision: each bridge's process gets, besides `PATH`, the platform's variables whose names start with `BRIDGE_`, without the prefix, as `BRIDGE_TEAMS_ADAPTER` gives `TEAMS_ADAPTER`, then the settings the platform makes for it, which win: its database, the organization's homeserver and Twake Chat, its tokens and key, its tenants and allowlist, its addresses and its ports on loopback. None of the platform's own settings starts with the prefix, its Postgres admin's, `PLATFORM_DATABASE_ADMIN_URL`, included.
- Decided by: agent (autonomous run of Lot 7, ticket #237)
- Why: the bridge reads its settings from its environment alone; none of the platform's secrets, its admin token, its key, the operations token, may reach a bridge (ADR 0009), and the settings every bridge shares, the Teams adapter and the Entra app among them, are set once.
- Scope: Lot 7, #237.

## 2026-12-18, [Infra] Each bridge's registrations go in Secrets named after the bridge, under the chart's names for a Teams bridge

- Decision: the platform writes a bridge's registrations in the Secrets `twake-teams-connect-<bridge id>` and `twake-teams-connect-<bridge id>-double-puppet` of the organizations' namespace, key `registration.yaml`, and names them under `synapse.extraAppServices` of `twake-chat-values-<orgId>` as `twakeTeamsConnect` and `twakeTeamsConnectDoublePuppet`, the names of the development platform's organization. When the organization's values name either entry for another Secret, the creation stops at its step `registrations` and changes nothing.
- Decided by: agent (autonomous run of Lot 7, ticket #237)
- Why: names after the bridge's id never take the Secrets of a bridge outside the platform, as organization `mmmf3da87`'s, nor those of a deleted bridge of the same organization; the entries' names are where the chart mounts the registrations, and a second Teams bridge on an organization would act as the same bot.
- Scope: Lot 7, #237.

## 2026-12-18, [Tech] The platform reads the organization's chart version from the control plane, and merges its values as YAML 1.1

- Decision: before the forced update, the platform reads the organization's `chartVersion` from the control plane's `GET /deployments`, with the operations token, and sends `{"app": "twake-chat", "version": <it>, "force": true}`; its `x-actor` is `CONTROL_PLANE_ACTOR` URL-encoded, as Twake Workplace's dashboard sends it. It reads and writes the organization's values with the `yaml` library (ISC), as YAML 1.1, adding its entries and keeping every other value and entry, and refuses values that are not a mapping. Kubernetes' API is called with Node's own HTTP clients, without a library.
- Decided by: agent (autonomous run of Lot 7, ticket #237)
- Why: the control plane re-renders at the version named (its README, "Forcing a Re-render", read 2026-12-18), and its deployments list gives that version to the operations token (its routes, read 2026-12-18); Helm and the control plane read the values as YAML 1.1, and a list there replaces the rendered one whole (its README, "Tenant Values"). The repository had no YAML parser, and the values may hold settings the platform must keep. Four calls on Secrets need no Kubernetes client.
- Scope: Lot 7, #237.

## 2026-12-18, [Infra] The platform's admin role joins each bridge's role to make it its database's owner

- Decision: the platform creates the role and the database `teamsconnect_<bridge id>` with `PLATFORM_DATABASE_ADMIN_URL`, grants the role to its own admin role, then creates the database with the bridge's role as owner; the bridge connects as its role, with a password the platform keeps sealed and gives Postgres as a SCRAM-SHA-256 verifier.
- Decided by: agent (autonomous run of Lot 7, ticket #237)
- Why: Postgres 16 lets a role with CREATEROLE make a role it created the owner of a database only once it is a member of it; a database the bridge's role owns lets the bridge migrate it, its public schema included, as it does today. Postgres takes a password in a verifier's form as already encrypted, and logs a failing statement whole by default: the verifier keeps the password out of its logs. Staging shows whether OVH's managed PostgreSQL allows it all (#248).
- Scope: Lot 7, #237.

## 2026-12-18, [Architecture] A bridge's output reaches the platform's logs as log lines only

- Decision: each log line a bridge writes on its standard output reaches the platform's, with the bridge's id as `bridge`; a line there that is no JSON object stays out, and the platform logs a warning with the bridge's id, without its text. The bridge's standard error goes to the platform's standard error as it is.
- Decided by: agent (autonomous run of Lot 7, ticket #237), after the review of #237's change
- Why: the platform's lines carry ids only, as every service's, and a line it did not write itself may hold anything; a bridge's standard error holds what Node writes when a process ends abruptly, which a bridge of its own would also write there, and which the platform needs to tell why a bridge ended.
- Scope: Lot 7, #237.

## 2026-12-18, [API] A failed creation names its step and why, and writes nothing on an organization it cannot register on

- Decision: a creation that fails answers `502` with its step and a reason, the message of the platform's own errors, which names a call and a status, or a code, never another's message; a creation run again takes the request it is given. Before it writes a Secret, the platform asks the control plane for the organization's chart version and checks its values: an organization the control plane deploys no Twake Chat for, or whose values name another Teams bridge, keeps nothing of the bridge. The values are written over the version read, and read again when another writer came first.
- Decided by: agent (autonomous run of Lot 7, ticket #237), after the review of #237's change
- Why: spec #234 asks for "the step that failed and why", and a mistyped organization would otherwise leave Secrets behind; the organization's values are others' too, the control plane's operators', whose change made meanwhile must not be lost.
- Scope: Lot 7, #237.

## 2026-12-18, [Product] The links the allowlist no longer allows end when the bridge starts, with one notice per direct chat

- Decision: when the bridge starts, before it takes any request, it ends each link whose internal user the allowlist no longer names, or whose tenant their entry no longer names, as `unlink` does, and deletes their subscriptions at Graph before it is ready. The bridge bot posts one notice in each direct chat where it confirmed such links, naming their tenants in the order of their names, the tenants the bridge no longer declares counted last as "un tenant retiré de la passerelle": "La liste d’autorisation de la passerelle ne permet plus votre liaison avec … : elle a pris fin, et la passerelle n’agit plus dans Teams en votre nom dans ce tenant. Si c’est une erreur, demandez à l’administrateur de la passerelle.", in the plural for several. The portal rooms stay as they are.
- Decided by: agent (autonomous run of Lot 7, ticket #238), after the review of its change; spec #234 asks that the bridge end these links at its start and tell the internal user
- Why: the bridge reads its allowlist only when it starts, and the platform starts it again at each change; ending them before any request keeps a removed internal user from acting through the bridge for a moment more. Deleting the subscriptions before the bridge is ready keeps a bridge the platform stops right after, as it does to delete one, from leaving them at Graph. A tenant the bridge no longer declares has no name left to give. The portal rooms that follow the links are #17's other criteria.
- Scope: Lot 7, #238, #17.

## 2026-12-18, [Tech] The bridge authenticates with a client secret or a certificate, the certificate signing a PS256 assertion

- Decision: the bridge takes `MICROSOFT_CLIENT_SECRET`, or `MICROSOFT_CLIENT_CERTIFICATE` with `MICROSOFT_CLIENT_PRIVATE_KEY`, one of the two, in PEM, its line breaks as they are or written `\n`, read apart from the other settings so that a missing credential shows among their problems, each problem on the setting it names, and stops at startup on a key that is not the certificate's or not RSA. With the certificate, each request to the token endpoint carries a client assertion: a JWT signed with PS256, its header naming the certificate by `x5t#S256`, for the endpoint the request goes to, the client id as `iss` and `sub`, valid five minutes. Node's own crypto signs and checks it, without a library, and the simulator checks it in the bridge's process, against the certificate its control surface may replace, for the exact token endpoint of one of its tenants, without a cap on its lifetime. The notification service keeps its client secret.
- Decided by: agent (autonomous run of Lot 7, ticket #236), after the review of its change; spec #234 and ADR 0010 ask for the certificate
- Why: Microsoft documents PS256 and `x5t#S256` alone for an assertion, its audience as the token endpoint, and asks to keep it to five or ten minutes, though Microsoft Entra places no restriction on its expiry (Microsoft identity platform certificate credentials, updated 2026-12-05, read 2026-12-18); PS256 signs with RSA alone. The simulator's token methods answer at once, which Node's crypto allows where jose answers later. The simulator does not know which tenant's endpoint a request reached, so it takes any of its tenants', as a secret is taken at any: a code redeemed for an account of another tenant then meets the bridge's own refusal, not a false alert. The notification service is off the platform for the pilot (decisions, 2026-12-17).
- Scope: Lot 7, #236.

## 2026-12-18, [Product] The Twake Chat tab's changes cover Teams on mobile

- Decision: the Twake Chat client's changes for the Twake Chat tab apply in Teams on mobile too, as in Teams on the web and in Teams for Mac, and the request to the Twake Chat team says so. Spec #188 left Teams on iOS and Android out of its scope, since Microsoft writes that an app's activity notifications show there only for an app on its allow list ([facts of 2026-12-15](research/2026-12-15-teams-tab-facts.md), section 3).
- Decided by: the maintainer on 2026-12-18 ("Ajouter Android à la demande"), as the agent proposed after the run in Teams for Android and Teams for Mac
- Why: in that run, Teams for Android showed each activity notification of the dev platform's Teams app, a custom app the tenant uploaded, as an Android notification and in its activity feed, and a tap opened the Twake Chat tab on a sign-in page, although the dev platform's client lets no one frame it ([run of 2026-12-18](research/2026-12-18-teams-mobile-and-mac-run.md)). A Teams colleague who reads them on the phone lands in the tab there. No run has tried Teams for iOS.
- Scope: Lot 6, #199, #200, #201.

## 2026-12-18, [Product] When a bridge's tenants change on the platform, its allowlist follows them

- Decision: a change of a bridge's tenants through the platform carries over to its allowlist. An entry keeps a name the new tenants still declare, as a tenant declared again under its name with another id; it names a tenant renamed under its id by its new name, so that its links go on; it no longer names a removed tenant, whose links end at the bridge's start with the bridge bot's notice; an entry left without a tenant goes, as the bridge takes no entry without one. The answer gives the allowlist as it then is. A change of the allowlist is taken as it is sent, once checked.
- Decided by: agent (autonomous run of Lot 7, ticket #240), after the review of its change; to confirm by the user
- Why: the bridge refuses an entry that names a tenant it does not declare, and the tenants and the allowlist have a request each: refusing a change of the tenants that an entry still names would make a tenant impossible to rename without ending its links, and removing one a change of every entry first. Spec #234 asks that removing a tenant from the bridge's tenants end the links with it. A name the tenants still declare is the admin's: a mistyped id put right keeps the entries that name it, whose links with the old id then end.
- Scope: Lot 7, #240.

## 2026-12-18, [Tech] A change of a bridge's tenants or allowlist answers once the bridge runs with it

- Decision: `PUT /bridges/<id>/tenants` and `PUT /bridges/<id>/allowlist` apply to a `running` bridge alone, `409` otherwise, `404` for an unknown or deleted one. The platform makes ready what the bridge's start needs, its secrets and its database, then saves the change, stops the bridge's process as a SIGTERM does and starts it again, and answers once it is ready, or `502` with the step `restart` and why: a failure before the save keeps the bridge as it runs, the change stays saved after it for the next start, and a bridge not ready in time keeps its process. A change that changes nothing of a running bridge starts nothing again. The creation, the changes and the start of a bridge with the platform run one after the other in the platform's process, each start of a bridge after the one before, and the platform's start reads each bridge again before it starts it. `GET /bridges` lists the bridges without their tenants and allowlists, which `GET /bridges/<id>` gives. A bridge the platform runs on the simulator, in its tests, gets a loopback address for the simulator's pages, and the log line of its start names the simulator's port.
- Decided by: agent (autonomous run of Lot 7, ticket #240), after the review of its change
- Why: an admin who adds an internal user learns from the answer whether the bridge runs with them, as a creation answers once the bridge is ready. Two starts of a bridge at once would leave a process the platform no longer knows, and the last saved settings must be those it runs. The platform runs as one process (ADR 0009), so that its order is enough. A bridge still `creating` resumes through its creation, which takes its tenants again. A bridge that ended stays down until the platform's supervision (#241) or its next start.
- Scope: Lot 7, #240.

## 2026-12-18, [Tech] The bridge takes its sign-in's redirect URI and a prefix of each state from its settings

- Decision: `SIGN_IN_REDIRECT_URI` names the sign-in's redirect URI, by default the bridge's own callback under `PUBLIC_URL`, which the sign-in sends to Microsoft and the simulator checks; `SIGN_IN_STATE_PREFIX`, up to 64 letters, digits or `. _ ~ -`, none by default, starts each state, which the bridge keeps hashed whole. A bridge without them behaves as before.
- Decided by: agent (autonomous run of Lot 7, ticket #239); spec #234 asks for both settings
- Why: a platform that runs several bridges under one app registration serves one callback for them all and finds each sign-in's bridge by its state. The bridge checks the state whole, so that a forged prefix finds no sign-in.
- Scope: Lot 7, #239.

## 2026-12-18, [Architecture] The platform's public listener serves the bridges' public paths and one sign-in callback, found by the state's prefix

- Decision: the platform listens apart for browsers and Graph, on `PUBLIC_PORT` (8080 by default) under `PLATFORM_PUBLIC_URL`, and forwards there, with the prefix taken away, only each bridge's public paths under `/bridges/<id>/`: its sign-in URLs `/signin/<token>`, `/files`, `/graph/notifications` and `/graph/lifecycle`, read once a URL resolved their dot segments. Anything else answers `404`: the admin API, the homeserver's transactions and the probes stay on the internal listener, a bridge's own callback and a path a URL does not read go nowhere, and each bridge's metrics stay on its own port. It serves one sign-in callback, `/signin/callback`: each bridge gets `SIGN_IN_REDIRECT_URI`, that callback, and `SIGN_IN_STATE_PREFIX`, its id and a dot, and the callback goes on to the bridge whose id starts the state, as it came. A state without a bridge's id gets a page that the sign-in is unknown, logged with the request's id; a bridge that does not run, as while it starts again, gets a browser a page that asks to come back, and Graph a `503`. A forwarded request ends when its bridge sends nothing for a minute, or when its client goes away.
- Decided by: agent (autonomous run of Lot 7, ticket #239), after the review of its change; spec #234 and ADR 0010 ask for one callback for every bridge
- Why: one callback is one redirect URI for every bridge in the LINAGORA app registration, rather than one more at each sponsor. Forwarding only what browsers and Graph reach keeps the transactions, which carry the homeserver's token, and the bridges' probes off the public address; a request that hangs or whose client left would otherwise hold a connection to the bridge.
- Scope: Lot 7, #239.

## 2026-12-18, [Tech] A bridge's process that exits starts again after a pause that doubles, and a bridge that keeps exiting shows as failing

- Decision: a bridge's process that exits, as a crash or a kill ends it, starts again with the settings of its bridge's last start, after a pause of one second at the first exit of a row, doubled at each other exit, five minutes at most; an exit after ten minutes of running starts a new row. From its second exit in a row, a running bridge shows as `failing` in `GET /bridges` and `GET /bridges/<id>`, with `exitsInRow`, until its process has run ten minutes. A stop the platform asks, a failed creation's, a change's or the platform's own, starts nothing again; once the platform stops, it starts no bridge, and a start asked meanwhile fails. A change whose bridge ends before it is ready answers `502` as before, and the bridge then starts again as after any exit, with the change saved. A start that fails before its process runs, as when the bridge's database does not answer as the platform starts, is not tried again until the bridge's next change or the platform's next start: the supervision follows processes.
- Decided by: agent (autonomous run of Lot 7, ticket #241); spec #234 asks for a pause that grows and the state `failing`, the values are the agent's
- Why: a bridge that crashed once is back within seconds, without anyone at night, and one whose fault stays, as a setting the bridge refuses or a message it cannot handle, costs little while its pause grows. Five minutes bounds the wait of a bridge whose fault was mended meanwhile, and ten minutes of running tell a steady process. One exit does not make a bridge failing; a second within ten minutes of a start does. The platform runs each bridge as a process of its own (ADR 0009), so that nothing else starts it again.
- Scope: Lot 7, #241.

## 2026-12-18, [Tech] The admin API reads each bridge's count of links from the bridge's metrics, and the internal listener serves the bridges' metrics and the platform's

- Decision: `GET /bridges` and `GET /bridges/<id>` give `links`, a bridge's links, broken ones included, the sum of its `teams_connect_links`, which the platform reads from the bridge's metrics at each request, or `null` when its process does not run or its metrics do not answer within two seconds. The internal listener forwards `/bridges/<id>/metrics` to the bridge's metrics port, and serves the platform's own at `/metrics`: `teams_connect_platform_bridges`, the bridges by state, `failing` included, read at each scrape, and `teams_connect_platform_bridge_restarts_total`, the starts again of each bridge's process after an exit, by bridge. The public listener serves no metrics. The platform's log carries each line a bridge writes until its output closes, two seconds at most after its process exited, the lines of its stop included; each line of a bridge's standard error goes to the platform's as it came, after `[bridge <id>]`, which replaces "as it is" in the decision of 2026-12-18, "A bridge's output reaches the platform's logs as log lines only".
- Decided by: agent (autonomous run of Lot 7, ticket #241)
- Why: the bridge's gauge is the count its own supervision reads, so that the platform reads no table of a bridge, whose schema stays the bridge's. Spec #234 places the bridges' metrics and the platform's on the internal listener, which Prometheus reaches inside the cluster. A platform that stopped as soon as a bridge's process exited would lose the last lines of that bridge's stop, and a process the bridge left behind holding its output open must not keep its supervision waiting. With several bridges, a crash's trace on the standard error needs its bridge's id; it stays as it came, apart from the log lines.
- Scope: Lot 7, #241.

## 2026-12-19, [Infra] The chart deploys the platform alone, once its values turn the bridge and the notification service off

- Decision: `platform.enabled` deploys the platform, under names and labels of its own, `<release>-platform` and `twake-teams-connect-platform`; the chart refuses to render it while `bridge.enabled` or `notificationService.enabled` is true, and leaves their templates as they were. One Deployment, `Recreate`, one replica, by the image's platform command, as non-root, on a read-only root filesystem, without privileges, its probes on the internal listener, and a grace period of `shutdownDeadlineMs`, 30000 in the values as in the platform, and ten seconds. A Service with the public port, 8080, and the internal one, 8081; `PLATFORM_INTERNAL_URL` is by default that Service's internal port, and `PLATFORM_PUBLIC_URL` `https://` and the Ingress's host. The Ingress routes `/bridges`, by prefix, and `/signin/callback`, exactly, to the public listener. Each key under `platform.config` is its variable's name in camel case. The chart refuses to render without the organizations' namespace, the control plane's address and actor, the bridges' client id or a public address. The platform's secret settings come from `platform.existingSecret`, or from `platform.secretEnv` as a Secret of the chart's, as the bridge's do. The chart sets the bridges' `BRIDGE_TEAMS_ADAPTER` to `graph`, their client id and log level from its values, and their Sentry environment and release as the platform's, and passes them no other setting. Its resources are an estimate: a request of 512 MiB and a limit of 4 GiB.
- Decided by: agent (autonomous run of Lot 7, ticket #245), after the review of its change; spec #234 asks for the mode, its Deployment, Service, Ingress, ServiceAccount and rights, and the bridge and the notification service off in it
- Why: a refusal rather than turning them off quietly keeps a release that moves to the platform from keeping the bridge's values and Secret by mistake, and leaves the bridge's and the notification service's renders unchanged. Two platforms would each run every bridge, as two processes of the same bridge. An Ingress path matches whole segments, not `/bridges/<id>/signin`, so that the public listener sorts the bridges' public paths out of the rest of `/bridges` and answers `404` to it. The platform stops each bridge within its own deadline, then itself, which the pod's grace period must outlast. Without the bridges' client id the platform starts, and each creation then fails as its bridge stops at its start; the chart says so at once. `secretEnv` is how a deployment fills a release's secrets from its secret manager, as for the bridge. A setting passed to every bridge in clear would let a secret reach the Deployment, and none is needed yet. The bridge alone used 234 MiB when idle on 2026-12-06, and each bridge is a process of the platform's pod: the request holds the platform and a bridge, the limit about a dozen, until a run on the development platform measures them.
- Scope: Lot 7, #245.

## 2026-12-19, [Infra] The platform reads, creates and updates every Secret of the organizations' namespace, and its bridges share its container

- Decision: the chart gives the platform its own ServiceAccount, with its token mounted, and a Role and a RoleBinding in `platform.config.organizationsNamespace` that allow `get`, `create` and `update` on its Secrets, and nothing else: the verbs the platform calls, to read and write each organization's `twake-chat-values-<orgId>` and each bridge's two registrations. The deletion (#244) adds `delete` when it comes. The bridges run in the platform's container, as its user, with the token mounted there and the platform's settings in its process: a flaw that lets a bridge run an attacker's code reaches every organization's Secrets and every bridge's, which `docs/deploy.md` says. To weigh in the production readiness review.
- Decided by: agent (autonomous run of Lot 7, ticket #245), after the review of its change; to confirm by the user
- Why: the names of the organizations' Secrets come with the organizations, and Kubernetes restricts no creation to names: "You cannot restrict deletecollection or top-level create requests by resource name" ([Using RBAC Authorization](https://kubernetes.io/docs/reference/access-authn-authz/rbac/), modified 2026-08-26, read 2026-12-19). One pod runs every bridge (ADR 0009), whose processes keep a bridge's fault from the others but not an attack: a container without the token, which the platform would call Kubernetes through, or a pod per bridge, which spec #234 leaves out, would keep them apart.
- Scope: Lot 7, #245.

## 2026-12-19, [Architecture] A platform that starts again leaves a bridge still creating to its next creation

- Decision: completes the decisions of 2026-12-18, "A failed creation names its step and why, and writes nothing on an organization it cannot register on" and "A change of a bridge's tenants or allowlist answers once the bridge runs with it". A platform that starts again starts the bridges that are `running`, and leaves a bridge still `creating`, without a process, to its next creation, which the platform admin asks for. The platform's suite checks that a creation run again after the control plane refused its forced update doubles nothing: one database, two registrations, one entry of each in the organization's values, one process.
- Decided by: agent (autonomous run of Lot 7, ticket #243), after the review of its change; spec #234 asks for steps that run again without harm
- Why: a platform that resumed creations by itself at its start would run again, unasked, a creation whose failure the platform admin may still be mending, as a mistyped address; the admin asks again once it is mended.
- Scope: Lot 7, #243.

## 2026-12-19, [Architecture] A creation asked while another of the same bridge runs takes its request in turn

- Decision: replaces, for the request, "a creation run again takes the request it is given" in the decision of 2026-12-18, "A failed creation names its step and why, and writes nothing on an organization it cannot register on". A creation asked while another of the same bridge runs takes its request only once that one ended, and only if the bridge is still `creating`; once the bridge runs, it answers `409` and saves nothing: the request saved is always the one the creation's steps ran with.
- Decided by: agent (autonomous run of Lot 7, ticket #243), after the review of its change
- Why: the request was saved before the creation waited for the one that ran, so that a second request, sent while the first creation waited for its bridge to be ready, left the bridge's row naming addresses its process did not use.
- Scope: Lot 7, #243.

## 2026-12-19, [Architecture] The bridge keeps each link's period

- Decision: the bridge keeps a period for each link, in `link_periods`: it opens when the link is made, from the link's time, goes on through a break and the relink, which keeps the link's id, and closes in the transaction that ends the link, an unlink or the allowlist at the bridge's start; a link made again after an unlink opens one of its own, and the bridge never deletes one. The migration that adds them opens one for each link that exists, from the time it was made.
- Decided by: agent (autonomous run of Lot 7, ticket #242), after the review of its change; spec #234 asks for the periods
- Why: the platform bills an internal user for the months they had a link, broken or not (GLOSSARY.md), which the links themselves forget once they end.
- Scope: Lot 7, #242.

## 2026-12-19, [Architecture] The platform copies each running bridge's link periods every hour from the bridge's database, and keeps them

- Decision: the platform copies each running bridge's periods into `platform.link_periods` at its start and every `PLATFORM_LINK_PERIODS_COPY_SECONDS`, 3600 by default: it reads them from the bridge's database, as the bridge's role, through the bridge's own query, and upserts them by bridge and period, so that a period copied again takes its end, after which it never opens again; it deletes none, and keeps them once the bridge's own are gone. A copy that fails for a bridge is reported, and the next pass tries again, as for a bridge not yet migrated when the platform starts with the build that brings the periods. The copy turns no probe false.
- Decided by: agent (autonomous run of Lot 7, ticket #242), after the review of its change; spec #234 asks for the hourly copy and its keeping
- Why: the bridge's database holds what a link is, and its migrations its shape; the platform reads its periods with the bridge's own query, in the image they share, rather than through a route of the bridge's, which would serve a list of the organization's internal users, and need a guard of its own. A copy that keeps them lets the statements count a bridge once it is deleted, with its database. A period that opened again, from a bridge's database restored from an older state, would bill every month after it. A copy that hangs on a bridge's database must not restart the platform, which would stop every bridge. The periods hold Matrix accounts, kept as long as the statements need them: how long is a question for the production readiness review.
- Scope: Lot 7, #242.

## 2026-12-19, [Product] A month's billed internal users are those with a link at some instant of it, in UTC

- Decision: a month runs, in UTC, from its first instant until the next month's. A link's period runs from its start until, without it, its end. An internal user is billed for a month when one of their periods overlaps it, once whatever the number of their links and tenants, broken links included: a link that ended at the month's first instant does not count, and one still open counts for every month from its start on, the months to come included. A pure function computes them from the periods and the month. `GET /statements/{month}` gives, for each bridge that is not deleted, and each deleted one that billed internal users that month, its organization, its count of billed internal users and their Matrix accounts, in their order; `GET /bridges/{id}/statements/{month}` one bridge's; a month not written `YYYY-MM` answers `400`. The command line has `statements show <month>` and `bridges statement <id> <month>`. A statement reads the platform's copies, which follow the bridges within the copy's interval.
- Decided by: agent (autonomous run of Lot 7, ticket #242), after the review of its change; the glossary defines a billed internal user, spec #234 the months in UTC
- Why: GLOSSARY.md bills an internal user who had a link, broken or not, on at least one day of a month: an instant of the month is the narrowest reading of it, and a period closed at the month's first instant had none of it. A statement of a month to come counts the links that run now, which shows whom it bills while nothing changes. A year has four digits, from 1000 on, since Date.UTC reads 0 to 99 as 1900 to 1999.
- Scope: Lot 7, #242.

## 2026-12-19, [Infra] The bridges share the platform's container for the pilot

- Decision: confirms, for the pilot, the risk that the decision of 2026-12-19, "The platform reads, creates and updates every Secret of the organizations' namespace, and its bridges share its container", names: the bridges run in the platform's container, as its user, so that a flaw that lets a bridge run an attacker's code reaches the ServiceAccount's token and the platform's settings, and through them every organization's Secrets and every bridge's. The production readiness review weighs it again.
- Decided by: the maintainer, in a session with the agent on 2026-12-19 ("Accepter pour le pilote"), as the agent recommended, over a container that holds the token apart, for the platform to call Kubernetes through, which protects the token and not the platform's settings, and over a pod per bridge, which ADR 0009 and spec #234 leave out
- Why: the pilot starts on 2027-01-04 with few sponsors; a pod per bridge changes ADR 0009 and puts that date at risk, and a container that holds the token apart would protect the token alone.
- Scope: Lot 7, #245.

## 2026-12-19, [Architecture] A deletion ends the links through the bridge, waits for their notices, and each of its steps does what is left of it

- Decision: `DELETE /bridges/{id}` and `bridges delete` delete a bridge in three steps: `links`, `registrations` and `database`. The bridge is `deleting` from the first, with an empty allowlist, and a deletion cannot be undone. `links` stops the bridge's process; while the bridge's database holds a link or a call to the homeserver, and the control plane still deploys the organization's Twake Chat, it starts the bridge again, which ends every link at its start with the bridge bot's notice, and waits until the bridge's outbox is empty, two minutes at most, reading it from the bridge's database through the bridge's own query, then stops the bridge, as it does when a wait fails. It copies the bridge's periods a last time, then ends at the deletion's time the copied periods still open. `registrations` takes the bridge's two entries out of the organization's values, every other value and entry kept, forces the update while the control plane deploys the organization, then deletes the registrations' Secrets; with neither entry nor Secret left, it changes nothing. `database` drops the bridge's database, closing the connections left to it, and its role. The bridge is then `deleted`, with its deletion's time: its row and its copied periods stay, and its secrets, tenants and allowlist are erased. Each step finds what is left of it, so that a deletion run again resumes, after a failure, which answers `502` with the step and why, or after a stop of the platform, which starts no bridge `deleting`; a deleted bridge answers as it is.
- Decided by: agent (autonomous run of Lot 7, ticket #244), after the review of its change; spec #234 asks for the steps, the rows that stay, and the creation and deletion times
- Why: the bridge's own start ends links as an unlink does, with the notice and the subscription's deletion at Graph, so that a deletion needs no other path. A bridge stopped before its outbox emptied would lose the notices with its database, and the outbox's gauge, set at the end of each of its passes, reads nothing yet right after a start. A deletion that cannot reach the homeserver in time fails rather than lose the notices: the platform admin runs it again once the homeserver answers. An organization the control plane no longer deploys has no homeserver, where its bridge would never get ready: its links end with the bridge's database, without notices, and nothing renews their subscriptions any longer. A bridge whose creation stopped before its first start has no tables, so no link. The update goes before the Secrets, where the spec lists it after them: a Secret left shows that the update may not have come, so that a deletion run again after a refused update still forces it. The copied periods still open end with the deletion, so that a deleted bridge bills no month after it.
- Scope: Lot 7, #244.

## 2026-12-19, [Infra] The platform's Role also deletes the Secrets of the organizations' namespace

- Decision: Replaces the decision of 2026-12-19, "The platform reads, creates and updates every Secret of the organizations' namespace, and its bridges share its container", for the Role's verbs: it allows `get`, `create`, `update` and `delete` on the Secrets of `platform.config.organizationsNamespace`, so that a deletion deletes the bridge's two registrations. The rest of that decision stays.
- Decided by: agent (autonomous run of Lot 7, ticket #244), as that decision foresaw
- Why: the registrations' Secrets are named after the bridges' ids, which a Role written at the chart's install cannot list, so that the right covers every Secret of that namespace, as `create` does.
- Scope: Lot 7, #244.

## 2026-12-19, [Infra] On the dev platform, the notification service runs in a release of its own

- Decision: on Twake's development platform, the notification service runs from the product's chart with `bridge.enabled: false`, in a release of its own beside the bridge's, at a build of its own; it has a database of its own, of the bridge's database role, and a public address of its own for its pairing route, which the Twake Chat client's deployment names.
- Decided by: the maintainer, on 2026-12-17 for the release ("as the client's delivery nears", a release of its own with `bridge.enabled=false`) and on 2026-12-19 for the database and the address ("Une base à lui", and the address the agent proposed), as the agent recommended
- Why: the bridge's release, its build and its database stay as they are, for case 1's runs; each release moves to a build on its own; the notification service's database goes with its release.
- Scope: Lot 6, #200.

## 2026-12-19, [Product] The run of #200 uses the agent's changes to the Twake Chat client

- Decision: T14 and T15 are marked on a run where the dev platform's test organization serves a Twake Chat client with the agent's changes: changes 1 to 7 of [the request](twake-chat-client-changes.md) and the Twake SSO kept in the tab's frame, on the prototype's local copy of the client at `a6df548`, never pushed to its repository, whose image the organization's values name. The Twake Chat team's changes must behave as these did in the run; the organization keeps that client until the team's delivery, and its values give back the client of the platform once they no longer name that image.
- Decided by: the maintainer on 2026-12-19 ("Oui, jusqu'à l'essai", "a6df548, celle du prototype", "Le garder jusqu'à la livraison"), as the agent recommended
- Why: the request had reached the Twake Chat team, whose answer might not come over the weekend, and every other part of the run was ready; changes kept on a copy, never pushed, leave the team's repository and its choices, the marker among them, as they are.
- Scope: Lot 6, #200, #201.

## 2026-12-19, [Infra] A script makes the LINAGORA app, and each environment gets a certificate of its own

- Decision: `scripts/setup-linagora-app.ps1`, in PowerShell, runs Azure's and OpenBao's command lines, which the platform admin signed in to in a terminal of their own. It stops unless Azure's is signed in to the tenant given, and unless OpenBao lets the shell read and patch the environment's secret. It creates the multi-tenant app `Twake Teams Connect` in LINAGORA's tenant, or finds it by its name, or by its id when the tenant has more than one of that name; it declares the six delegated permissions of the bridge's sign-in and no other Graph permission, in place of any added by hand, and adds the environment's redirect URI. Each environment, `contract` included for the contract suite's runs with `http://localhost`, gets a certificate of its own, named `Twake Teams Connect <environment>`, RSA of 2048 bits, valid one year, made in memory: its private key goes to the environment's OpenBao through the standard input of OpenBao's command line, then Entra receives the certificate alone, through `az ad app credential reset --append`, which keeps the app's other credentials, tried again for up to a minute while Entra does not find an app it has just made. A run changes nothing once the app, its redirect URI and its permissions are in place, and OpenBao holds, with its private key, the certificate Entra lists, more than thirty days before its end; else it makes a new certificate, and leaves the old one in Entra until a platform admin removes it. The publisher domain and the publisher's verification stay by hand, as `docs/setup-m365.md` gives them.
- Decided by: agent (autonomous run of Lot 7, ticket #246), after the review of its change
- Why: one app keeps one consent per tenant (ADR 0010), and a certificate per environment keeps the production's key out of the development platform's secrets: revoking one environment's certificate touches no other. A tenant admin's consent at the admin consent URL grants what the app declares, so that the two optional permissions stay the tenant admin's choice, as for the partner tenant's script (2026-12-17). Written first, the key never leaves Entra listing a certificate OpenBao lacks the key of; written through the standard input, it reaches no file, no list of processes and no output. RSA is what the bridge signs its client assertions with (#236); a year is Azure's command line's own default for a credential, and the thirty days let the environment take the next certificate before the last one ends. The partner tenant's script uses Microsoft Graph PowerShell over Azure's command line (2026-12-17), for a tenant admin who signs in for the script's own permissions; this one keeps the platform admin's sign-in in a terminal of their own, as the ticket asks, which Azure's command line keeps for the agent's shell, and the platform admin's roles bound what it may do. Microsoft gives no API to set a publisher domain ([Configure an app's publisher domain](https://learn.microsoft.com/en-us/entra/identity-platform/howto-configure-publisher-domain), updated 2026-12-05, read 2026-12-19).
- Scope: Lot 7, #246. The contract suite with a certificate comes apart.

## 2026-12-19, [Tech] The contract suite against Graph authenticates with a certificate as with a client secret

- Decision: the contract suite against Graph reads the app registration as the bridge reads it, `MICROSOFT_CLIENT_ID` and a client secret or a certificate with its private key, checked alike. With a certificate, the test of a refused credential signs with the same certificate and another RSA key, made for the run, which the run checks Entra refuses. With the LINAGORA app, the run takes the `contract` environment's certificate and key from OpenBao in the shell that starts it, the key stays out of `.env.graph`, and the browser the run opens gets none of the app's credentials. The test tenant's tenant admin consents to `Files.Read.All` and `User.ReadBasic.All` at the admin consent endpoint with those scopes, since the app does not declare them.
- Decided by: agent (autonomous run of Lot 7, ticket #246), after the review of its change
- Why: the platform's bridges authenticate with a certificate (ADR 0010), and the suite proves the Graph adapter with the credential the bridges hold. A certificate with another key is the wrong credential a certificate client can hold, as another secret is for a secret client. Settings the shell gives keep their values over those of `.env.graph`, as Node 24 does (checked 2026-12-19), so that no file holds the key.
- Scope: Lot 7, #246.

## 2026-12-19, [Product] The bridge bot opens an unencrypted direct chat with a user whose direct chat with it is encrypted

- Decision: once the bridge bot is in a direct chat a user invited it to, it reads the chat's state, and again when encryption is turned on there later; if the chat is end-to-end encrypted, the bot creates an unencrypted direct chat with the user, with the `private_chat` preset, where the user cannot turn encryption on, records it as their direct chat with it, where it reads their commands, and says so there. The bot stays in the encrypted chat, and says nothing there. A read before the bot joined waits for its next attempt, after a pause that doubles from one second up to 30, until the homeserver outbox's retry time, a day by default, after which the check is given up. A failure between the room's creation and its record, a crash, a database error or an answer the bridge did not read, makes the next attempt create another room, as for a portal room. A homeserver that encrypts the rooms it creates by default, as Synapse's `encryption_enabled_by_default_for_room_type` can, leaves the new chat encrypted too, which the bridge does not handle; neither organization's Synapse on the development platform sets it (2026-12-19). Until the user joins the new chat, the notices that go to their latest direct chat wait there. The direct chats recorded before the change are not checked.
- Decided by: agent (autonomous run of Lot 7, ticket #271, which the maintainer added to the run on 2026-12-19), after the review of its change
- Why: Twake Chat's web client makes a direct chat end-to-end encrypted, and the bridge reads no encrypted message: on the development platform on 2026-12-19, a user who wrote `link` to the bot in such a chat got no answer. The invite, as the bridge reads it, does not tell whether the chat is encrypted, which its creator set before the invite, so the bot reads the room's state once it joined. An unencrypted notice in the encrypted chat would show beside messages the bot cannot read, with a client's warning; the new chat's invite is enough to find it.
- Scope: #271, in the run of Lot 7.

## 2026-12-19, [Infra] The platform takes its bridges' ports from a range of its own, and starts a bridge that finds one taken again on other ports

- Decision: the platform gives each process of a bridge three ports from `PLATFORM_BRIDGE_PORTS_FROM` to `PLATFORM_BRIDGE_PORTS_TO`, 30000 to 32767 by default, which the chart sets as `platformBridgePortsFrom` and `platformBridgePortsTo`, a range that may hold neither `PUBLIC_PORT` nor `INTERNAL_PORT`. It takes them in turn round the range and holds them until the process ended, so that two running processes never share a port; it no longer asks the system for free ports. A bridge whose listen finds a port in use exits with code 98, Linux's `EADDRINUSE`, and the platform starts it again at once on the next ports, five times in a row at most, without counting these exits among its exits in a row, after which it starts it again as after any other exit; a creation or a change that waits for the bridge to be ready waits for the new process. The tests give each Vitest worker's platforms 600 ports of their own from 30000, above the harness's 20000 to 29999.
- Decided by: agent (autonomous run of Lot 7, ticket #272, which the maintainer added to the run on 2026-12-19), after the review of its change
- Why: the platform asked the system for three free ports, closed them, then started the bridge, which listened on them a moment later: the system could give one of them to an outgoing connection meanwhile, as the test harness saw (#270), and the creation or the change then failed with 502 though the bridge started again by itself. Linux gives outgoing connections ports from 32768 to 60999 by default (`net.ipv4.ip_local_port_range`), so that below them only a program the platform does not know of can hold a bridge's port, which the start on other ports gets past. The platform takes no port by listening first: a check by listen would leave the same window.
- Scope: Lot 7, #272.

## 2026-12-19, [Architecture] The platform follows each forced update to the end of the control plane's check of it

- Decision: this extends the forced update of 2026-12-17. The creation's and the deletion's registration steps force the update only once a read of the control plane's status of the organization (`GET .../deployment/<orgId>/status`, its `chat` part) says succeeded, a read that then stands for the deployment before the update; while another operation runs, they read again every two seconds, and a 409 that still comes, another operation having begun after the read, makes them read again. They then read the status every two seconds, until it says succeeded with another `deployedAt`, or failed, or until `PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS`, 1200 by default, ran out; the last two fail the step, naming the control plane's state and step. A deployment failed, deleting or deleted waits for the deployment team, and fails the step at once. A status read that fails is read again within the time. The platform calls none of the control plane's operator routes but the forced update, its retry least of all. The 1200 seconds cover the control plane's check of the organization's releases, which waits ten minutes at most, and its deployment; two seconds keep a status read cheap next to a refused update, which costs the control plane an audit entry and an error.
- Decided by: agent (autonomous run of Lot 7, ticket #278, which the maintainer added to the run on 2026-12-19), after the review of its change
- Why: the control plane deploys a forced update, then checks the organization's releases for up to ten minutes, and rolls the chart back when the check fails. On the development platform on 2026-12-19, a bridge was ready before that check, which a component of the organization failed, and the rollback dropped its registrations while the platform showed it running; a creation asked while the control plane checked a deletion's update met its 409. The same day, the control plane's retry route ran the whole deployment again and, when it failed, uninstalled the organization's Twake Chat and dropped its databases.
- Scope: Lot 7, #278.

## 2026-12-20, [Product] A console for the platform admin and the organization admins, whose first slice comes before the pilot

- Decision: the platform gets a web console with two roles, each within its scope: the platform admin for every organization, the organization admin for their own. Its first slice comes before the pilot of 2027-01-04, which keeps its date. In it, the platform admin creates an organization's bridge by picking the organization among those the chat control plane deploys, the console finding the server name, the homeserver's address in the cluster and the Twake Chat address, and names the organization's admins. The organization admin connects the organization's tenants, home or partners, and disconnects them, which ends the links made in them, keeps a nominal allowlist picked from the organization's directory, and sees, for each person and each tenant, whether their link is made, broken or never made. A person added to the allowlist gets a first message from the bridge bot with their sign-in URLs (#37). The statements, a bridge's deletion and a detailed state come after the pilot. The platform stays on the development platform until the first slice is done: staging (#248) and production (#249) wait.
- Decided by: the maintainer, in a framing session with the agent on 2026-12-20, as the agent recommended
- Why: on 2026-12-20 the platform ran a sponsor's bridge end to end on the development platform, but only through its command line, which needs a terminal in the platform's pod and hand-written JSON files, and spec #234 had left the web console out. An organization admin cannot connect tenants or keep an allowlist that way, and a nominal allowlist bounds both the bill and who reaches Teams chats, which a sponsor will want to keep in hand during the pilot.
- Scope: the console, after Lot 7.

## 2026-12-20, [Architecture] The console is the platform's own, served under its public address

- Decision: one console for both roles, whose screens follow the signed-in person's role, served by the platform under its public address at `/console`, modelled on Twake Pro, Twake Workplace's admin app, and built to Twake's front-end standard (the twake-react-app guidelines), in French and English for the pilot, the other languages after. Its API takes only sessions opened through Twake's single sign-on; the platform's admin API stays on its internal listener, for the command line. See ADR 0011.
- Decided by: the maintainer, in a framing session with the agent on 2026-12-20: "console autonome inspirée de la console twake pro", over the agent's recommendation of a console served by the platform, which it refines, and over a section of Twake Pro
- Why: Twake Pro has no extension point, and a section there would wait for the Twake team's work in its repositories, which the pilot's date cannot; one host and one certificate per environment serve the organization admins, who are outside LINAGORA.
- Scope: the console.

## 2026-12-20, [Security] Who signs in to the console, and the trace of what they change

- Decision: the platform admins sign in through Twake's single sign-on with their LINAGORA accounts, which a setting of the platform lists. For the pilot, the platform admin names each organization's admins by their Twake accounts; the console reads that role from Twake Workplace once Twake Workplace can tell it. Each change made in the console is recorded, who, when and what, by ids, never a message's content, and the platform admin reads that trace.
- Decided by: the maintainer, in a framing session with the agent on 2026-12-20, as the agent recommended
- Why: Twake Workplace tells the platform nothing today of who administers an organization; a console that opens access to Teams chats and changes the bill keeps who changed what.
- Scope: the console.

## 2026-12-20, [Product] A tenant connects through its tenant admin's consent, and the allowlist comes from the organization's directory

- Decision: to connect a tenant, the organization admin says whether it is the home tenant or a partner tenant and gets a link for the tenant admin, who consents to the LINAGORA app through Microsoft's admin consent, then signs in once, so that the platform reads the tenant's name and verified domains (`GET /organization` with the delegated `User.Read`, which needs no admin consent: Microsoft Graph's Get organization and permissions reference, read 2026-12-20); the organization admin can correct the name and domains by hand. The console does not create a partner tenant's guest accounts: it gives the partner's tenant admin the steps and the script of #41. An allowlist entry is a person picked from the organization's directory, with their Twake email address as the address their Teams accounts carry by default, which the organization admin can change, as for a guest account invited with another address, and every connected tenant by default, which the organization admin unticks where the person has no account.
- Decided by: the maintainer, in a framing session with the agent on 2026-12-20, as the agent recommended
- Why: a tenant admin who does not know the platform only follows a link; the admin consent's answer gives the tenant's id alone, and a sign-in of that tenant reads the rest. Writing to a partner's directory would ask that partner for rights it seldom grants.
- Scope: the console.

## 2026-12-20, [Security] The console learns who administers an organization from Twake Workplace's directory

- Decision: this replaces the naming of each organization's admins by the platform admin, in the entry of the same day on who signs in to the console. The organization admins are the people whom Twake Workplace's directory API, ldap-rest, names owner or admin of the organization: it lists the organizations an email address is owner or admin of, as Twake Pro's back end asks it to find the organization its admin manages (`linagora/ldap-rest-client`'s API reference and Twake Pro's back end, read 2026-12-20). The platform reads it, and the organization's users the allowlist picks people from, with an HMAC service credential of its own, through read routes only, since ldap-rest gives a service every right. It keeps an answer a few minutes at most. The link a tenant admin follows is a connection URL.
- Decided by: the maintainer on 2026-12-20, as the agent recommended, once the agent found that the framing's premise was wrong
- Why: the framing assumed that Twake Workplace told nobody who administers an organization; ldap-rest does, for Twake Pro. The directory that the allowlist picks people from needs the same credential, and an admin whom Twake Workplace removes then loses the console without anyone at LINAGORA acting.
- Scope: the console.

## 2026-12-20, [Tech] The admin API tells each allowlisted person's links

- Decision: `GET /api/bridges/{id}/allowlist` and the command `bridges allowlist <bridge id>` answer `{ "allowlist": [...] }`: one item per entry of the bridge's allowlist as the platform keeps it, in its order, with the entry's `matrixUserId` and `email` and its `tenants`, one per tenant the entry names, once and in the entry's order, whatever the case a name is written in, each with the tenant's `id` and `name` and its `link`: `{ "state": "made" }`, `{ "state": "broken", "brokenAt": <time in ISO 8601> }` or `{ "state": "not made" }`. A link is made while the bridge holds one for the account and the tenant that is not broken, broken from when Microsoft stopped letting the bridge act through the account until its user signs in again, and not made when the bridge holds none. The platform reads the states each time it is asked, from the bridge's database, as the bridge's role, through a query of the bridge's own (`fetchLinkSummaries`) that selects each link's account, its tenant and when it broke, and no other column: no token, no Teams account, no direct chat. The bridge's process need not run. An allowlist without entries, as a bridge still `creating`, `deleting` or `deleted` has, reads nothing, since its database may have no table yet or none any longer. An unknown bridge answers `404`; a database that does not answer, or an entry that names a tenant the bridge does not declare, which the platform never saves, the `500` of any unexpected failure. The read does not wait for a change in progress.
- Decided by: agent (autonomous run of the console, ticket #287), to be confirmed by the maintainer
- Why: the console's allowlist screen (#294) shows, for each person and each tenant, whether the link is made, broken since when, or not made, which the bridge's metrics, that count links, and the copied periods, that hold no break, do not tell. The bridge serves no list of its internal users and its process may be starting again, so the platform reads its database, as its copy of link periods does. The shape follows the API's own: states in words, as `not found` and `not running` are, times in ISO 8601 as `createdAt` is, and the entry's keys as the bridge's allowlist format has them, so that a screen maps one to the other. `made` is the ticket's word, where the bridge's metrics and its bridge bot call the same link `active`, and `not made` stands for a link the bridge holds no row of. A bridge that is not running answers `200` with an empty list, where a change of its allowlist answers `409` or `404`: a read of what is there has nothing to refuse.
- Scope: the console, #287.

## 2026-12-20, [Architecture] The platform records each change of its admin API in a trace of ids, which a platform admin reads newest first

- Decision: this settles the form of the trace that the entry of the same day on who signs in to the console, and the trace of what they change, decides, and extends it to the changes of the admin API. Each call of `POST /api/bridges`, `PUT /api/bridges/{id}/tenants`, `PUT /api/bridges/{id}/allowlist` and `DELETE /api/bridges/{id}` that reaches its change writes one record in `platform.trace` once the change ended, whatever its outcome: `done`; a refusal, by the word the API answers it with (`invalid`, `not found`, `not running`, `exists`); or `failed`, with the step and the reason the API answers, whose text names a call and a status and never a value, a failure nobody expected having neither. A call refused before it reaches a change, for its token or for a body that is not JSON, has no record. A record holds its time, which is the database's when the change ended, its author, its organization (null for a call that names none the platform knows), its action (`bridge.create`, `bridge.delete`, `tenants.set`, `allowlist.set`), its targets and its outcome. The targets are ids alone, each with what the change did to it (`added`, `changed`, `removed`, or none): the bridge; the tenants it added, changed (their name, email domains or role) or removed; and the allowlist entries it added, changed (their address, or the tenants they name, compared by id, so that a tenant renamed changes none) or removed, whichever of the two settings changed them, so that a tenant removed shows the entries that went with it. A creation lists its tenants as added, and one run again for a bridge still `creating` lists the same ids as added again, each record telling what its call set. A deletion lists the bridge alone, `removed` only by the call that removed it: it ends every link, and the allowlist goes with the bridge. Nothing but ids enters a record: no name, URL, token or message, and no address but a person author's own, which the SSO gives. The id of a bridge counts only when a URL's gives one. The author is the command line for every change of the admin API, since its token's holder is the command line or a script that calls the API as it does; or a person, by the subject and the address of Twake's single sign-on, for the console's changes, which record through the same calls (`createBridgeAs`, `changeTenantsOrAllowlistAs`, `deleteBridgeAs` or `recordChange`, in `src/platform/trace/`) with their author. A record that cannot be written is reported with its action, and the answer of a change that is made stays what it is; a platform that stops during a change records nothing of it. `GET /api/trace` and `trace list` read it newest first, `limit` records at a time (50 by default, 200 at most), for every organization or the one `organization` names, from the cursor `before`, which the page before gives as `next`; they refuse a parameter they do not know.
- Decided by: agent (autonomous run of the console, ticket #286), to be confirmed by the maintainer
- Why: spec #282 asks to answer "who removed this person?", and a platform that changes a sponsor's bill and who reaches its Teams chats must keep who changed what. A record is written when the change ended since its outcome decides what it says: a restart that fails leaves the change saved, and a creation or a deletion takes minutes across Kubernetes, the control plane and Postgres, with no transaction to join. A change tells the bridge as it was before its own work, because a read before the call misses a change that ran meanwhile and would credit it to this one. Records are ordered by an identity that grows, which gives newest first and a cursor that holds while records come in, where an offset would move; actions and outcomes are text, so that the console's and the connection URLs' changes (#289, #291) need no migration. A refusal is recorded too, since a platform admin asking who tried to change what needs the attempts. Ids alone keep the trace from becoming a second copy of the allowlist, whose names and addresses a bridge's removal erases.
- Scope: the console, #286; #289 and #291 record into it and read it.

## 2026-12-20, [Tech] The suite's Postgres allows 500 connections

- Decision: the Postgres the test suite starts allows 500 connections, where Postgres allows 100 by default. This replaces the 100 connections that the entry of 2026-12-17, "The test suite runs at most four files at a time", names; its limit of four files at a time stays.
- Decided by: agent (session, issue [#219](https://github.com/linagora/twake-teams-connect/issues/219)), to be confirmed by the maintainer
- Why: a CI runner has four CPUs ([GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), GitHub Docs, read 2026-12-20: 4 CPUs and 16 GB of memory for `ubuntu-latest` in a public repository), so that Vitest runs three files at a time there. Three files at a time held 98 of the 100 sessions in two runs of the whole suite, pinned to four CPUs on athena, the sampler's own among them, and one failed in those seconds. A bridge's pool keeps about 16 connections, up to 28, and a file such as `probes.test.ts` keeps four bridges, so that the limit of files at a time kept the suite below Postgres' limit most of the time, not always. At the limit postgres.js does not fail but waits for a slot, so that a bridge never listens, a stop runs past its deadline and a readiness check's `select 1` misses its three seconds, which the same files show with 80 connections held by the test, and with three slots left.
- Scope: the test suite, locally and in CI.

## 2026-12-20, [Architecture] A bridge created without tenants waits for its home tenant, registered nowhere and without a process

- Decision: `POST /api/bridges` and `bridges create` take the bridge's tenants or leave them out. Without them, the platform creates the bridge's role and database, saves the bridge as `waiting for its home tenant`, a state of its own beside `creating` and `running`, and answers `201` once its database exists. The state is that text in `GET /api/bridges`, `GET /api/bridges/{id}`, the command line, which prints the API's answers as they are, and the platform's `teams_connect_platform_bridges`. The bridge holds the tenants `{"partners": []}` and no allowlist, has no registration, no entry in its organization's values and no process, and the creation forces no update of the organization. A creation asked again without tenants for a bridge still `creating` whose request before had a home tenant takes away the registrations that run may have left, so that a waiting bridge holds none; a creation that never had a home tenant reads no Secret of the organization. An organization that has its bridge, waiting included, answers `409` to a creation; an allowlist change answers `409`, as for any bridge that does not run; a creation with tenants goes as before. The creation's body refuses a key it does not know, so that a mistyped `tenants` makes no bridge that waits. A platform that starts again starts the bridges that are `running` alone, so that a waiting bridge stays waiting, and a deletion drops its database and role as any bridge's.
- Decided by: agent (autonomous run of the console, ticket #285), to be confirmed by the maintainer
- Why: spec #282 asks that no internal user meet a bridge bot that cannot link, which a registered bridge without a home tenant would show, and that the platform admin create the bridge before its home tenant's consent, which takes days. The ticket words the state as it reads, and the command line prints the API's answer as it is, so that the text is the state's name, as `not running` and `not found` name the API's answers. The partner tenants `{"partners": []}` are the bridge's tenants without a home tenant, where a bridge's format asks for a home tenant, so that the row has tenants to read at each change and a partner tenant can be connected before the home tenant.
- Scope: the console, #285.

## 2026-12-20, [Architecture] Tenants that name a home tenant register and start a waiting bridge, in the bridge's turn

- Decision: replaces the decision of 2026-12-18, "A change of a bridge's tenants or allowlist answers once the bridge runs with it", for the tenants of a bridge that waits, which answered `409`. `PUT /api/bridges/{id}/tenants` and `bridges set-tenants` take tenants with or without a home tenant for a bridge that waits. They are saved, with the allowlist that follows them as for a running bridge's tenants, leaving the bridge waiting; then the steps of a creation run in the bridge's turn. With a home tenant, `database`, `registrations` and `start` run, which leave the bridge `running`, and the change answers `200` with the bridge once it is ready. Without one, the end of `registrations` runs, which leaves the bridge waiting and takes away what an earlier run registered. A step that fails answers `502` with the step and why, and leaves the bridge waiting with `failedStep` set to it and its tenants saved, so that the same change run again runs the steps again, as a creation run again does. A bridge that waits holds a registration only while such a change runs, after a step of it failed, which `failedStep` says, or after the platform stopped midway, which nothing says: the same change, run again, takes it away or finishes the start. The registering and the unregistering run inside the lock that every change, creation and deletion of a bridge takes (`bridges/locks.ts`), so that none of them runs while the control plane's update is followed.
- Decided by: agent (autonomous run of the console, ticket #285), to be confirmed by the maintainer
- Why: the bridge's start needs a home tenant (its `TENANTS` setting asks for it), and the connection of a home tenant must register the bridge and start it, which the creation's steps already do. The bridge is no longer `creating`, so that its steps run again through the change that gave it its tenants, which is what a console that connects a tenant has at hand. The tenants stay saved after a failed step, as a change's stay saved after a failed restart (2026-12-18), and the bridge stays waiting until it is ready, so that no state says `running` for a bridge without a process, and a platform that starts again starts nothing it has not finished. The control plane's update takes minutes, and a second change could otherwise unregister what the first one registers.
- Scope: the console, #285.

## 2026-12-20, [Product] Tenants without a home tenant end every link, stop the bridge and unregister it

- Decision: completes the decision of 2026-12-18, "A change of a bridge's tenants or allowlist answers once the bridge runs with it", for a running bridge whose tenants lose their home tenant: the change then answers once the bridge waits, not once it runs with them. `PUT /api/bridges/{id}/tenants` on a running bridge with tenants without a home tenant, `home` absent or null and the partner tenants alone, ends every link, stops the bridge, unregisters it and leaves it waiting. A key other than `home` and `partners` is refused with `400`, so that a mistyped `home` ends nothing. The links end as a deletion ends them: the platform stops the bridge and, while its database holds a link or a call to the homeserver and the control plane still deploys the organization's Twake Chat, starts it again with the tenants it had and no entry allowed, so that its start ends each link as an unlink does and its bridge bot tells each internal user; it waits until the bridge's outbox is empty, stops the bridge, copies its link periods a last time and ends those still open. Then it saves the tenants and the allowlist that follows them, with the bridge `waiting for its home tenant`, and takes the registrations away, forcing the organization's update and following it to its end. A failure to end the links answers `502` with the step `links`, saves nothing and starts the bridge again with the settings it had; a failure of the registrations answers `502` with the step `registrations`, leaving the bridge waiting with that step to run again by the same change. The allowlist follows the tenants as for any removed tenant: an entry keeps the names of the partner tenants, and an entry that named the home tenant alone goes. The admin API's read of the allowlist's links (2026-12-20, #287) tells these entries' links of such a bridge `not made`, from its database.
- Decided by: agent (autonomous run of the console, ticket #285), to be confirmed by the maintainer
- Why: the ticket and story 39 of spec #282 ask that a bridge whose home tenant is disconnected end its links, stop, and wait until a home tenant is connected again, so that no link acts in a tenant that is no longer the sponsor's. The links end first, since the bridge bot posts its notices through the bridge's registration, and the tenants are saved once they ended, so that a bridge whose links could not end keeps the tenants its start needs and runs on, and a platform that stops midway starts the bridge as it was. The tenants are saved before the registrations go, so that a platform that restarts after the save does not start a bridge that has no home tenant, and a failed update leaves a waiting bridge to run again, not a running one without a process. The partner tenants stay, so that the organization connects its home tenant again without connecting them again, and a typo in a key is refused rather than read as a disconnection, which cannot be undone.
- Scope: the console, #285.

## 2026-12-20, [Architecture] The platform reads Microsoft's addresses and its app registration to connect tenants itself

- Decision: the platform calls Microsoft's token endpoint and Graph itself, with the platform's app registration, which it reads from the `BRIDGE_MICROSOFT_` settings it gives every bridge, and stops at startup, naming the `BRIDGE_` variable, when that registration is missing or invalid. `MICROSOFT_AUTHORITY_URL` and `MICROSOFT_GRAPH_URL` name where Microsoft's sign-in and Graph are, `https://login.microsoftonline.com` and `https://graph.microsoft.com/v1.0` by default; the Graph client takes them as optional settings, which the bridge's adapter leaves at those defaults.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: a platform that connects a tenant calls Microsoft in its own name, which the console's testing decisions want to reach a fake at the system's edge, over HTTP, never inside the platform. National clouds have addresses of their own (List organizations, updated 2026-05-14, read 2026-12-20, lists them). A registration that is missing or invalid shows at the platform's start, not at a tenant admin's first sign-in.
- Scope: #288; #289 and #293 build on it.

## 2026-12-20, [Architecture] The simulator plays the tenant admin's consent, the token endpoint and Graph's organization over HTTP

- Decision: the Teams simulator answers, over HTTP, the admin consent page, the token endpoint and `GET /v1.0/organization`, as Microsoft documents them with the pages and their dates cited in its code. Its control surface adds a tenant with its verified domains, an administrator (`isAdmin` on a simulated account) and a redirect URI of the app, which the app registration may list besides the bridge's sign-in, whose requests keep asking for all six scopes where any other redirect URI asks for the profile alone. The simulator's state file moves to version 6, since an account and a code gain fields. The platform does not run the simulator: its black-box suite runs it in the test's process (`test/harness/fake-microsoft.ts`), as it runs the fake of Kubernetes and of the control plane.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: a platform that ran the simulator would carry, in its production process, a control surface that mints accounts and tokens, and the requests it sends Microsoft would never meet, in the black-box suite, an answer over HTTP. The consent page follows Microsoft identity platform admin consent protocols (updated 2026-12-05), the token endpoint Microsoft identity platform and OAuth 2.0 authorization code flow (updated 2026-12-05) and Graph's organization List organizations (updated 2026-05-14), all read 2026-12-20; the simulator proves routing only.
- Scope: #288; the console's end-to-end stack of #293 reuses it.

## 2026-12-20, [Architecture] A tenant connected joins the bridge's tenants through a change that reads them under the bridge's lock

- Decision: the change of a bridge's tenants and allowlist gains a third kind, `connection`, with the role and the tenant. Under the bridge's lock it joins the tenant to the tenants as they are then, a partner tenant after the others, checks them as the bridge does, saves them and restarts the bridge as `PUT /tenants` does, and refuses a home tenant while the bridge has one. The allowlist follows as for any change of the tenants (docs/decisions.md, 2026-12-18): a tenant that joins changes no entry.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: a connection reads the tenants, adds one and writes them back: made through `PUT /tenants`, two connections at once, or one and a change by hand, would lose one of them, and the lock the changes already take is where that read belongs.
- Scope: #288; #285, which lets a bridge wait for its home tenant, and #293 give the home tenant's connection its first case.

## 2026-12-20, [Architecture] A connection URL is asked through the admin API, kept as a hash and refused for a home tenant while the bridge has one

- Decision: `POST /api/bridges/{id}/connections`, with `home` or `partner`, and `platform bridges connection-url` give `https://<public address>/connect/<token>` once, a token of 256 random bits that the platform keeps no copy of: it keeps its hash in `platform.connections`, with the bridge, the role and an expiry of seven days, a constant until #289 makes it a setting. A bridge that is not running answers `409`, and so does one that has a home tenant for a home tenant's URL, which is refused again when the URL is used.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: a hash cannot be rebuilt into a URL by whoever reads the database, as for the bridge's sign-in URLs; the URL is the capability to connect a tenant, so that only the platform admin who asked sees it.
- Scope: #288. The expiry as a setting, the revocation and the list of pending URLs are #289's.

## 2026-12-20, [Product] A connection URL sends the tenant admin to Microsoft's admin consent for the app's registered permissions, then has them sign in once to read the tenant

- Decision: the page's button goes to `https://login.microsoftonline.com/organizations/v2.0/adminconsent` with the app's client id, the scope `https://graph.microsoft.com/.default`, the redirect URI `<public address>/connect/consent/callback` and a state of its own: `/.default` asks the permissions the app's registration lists, the six of the bridge's sign-in and no other, which `scripts/setup-linagora-app.ps1` declares; the tenant is `organizations`, since the URL does not know it. Microsoft's answer (`admin_consent=True`, `tenant`, `scope`, `state`, or `error`) takes the tenant admin on to that tenant's sign-in, `/{tenant}/oauth2/v2.0/authorize`, with `scope=User.Read`, PKCE and a state of its own, and the redirect URI `<public address>/connect/signin/callback`. The platform redeems the code as the app, reads `GET /organization?$select=id,displayName,verifiedDomains`, refuses an organization whose id is not the tenant of the consent's answer, and keeps no token. The tenant's name is its display name, trimmed, and its email domains are its verified domains, in lowercase, those the bridge takes as domains; an organization the bridge would refuse, without a name or without such a domain, is refused. The two callbacks join `/signin/callback` as redirect URIs of the app: the script lists them for each environment with an HTTPS address, and the contract environment keeps `/signin/callback` alone.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: "If you've used a static (`/.default`) value, it will function like the v1.0 admin consent endpoint and request consent for all scopes found in the required permissions", and the answer's `tenant` is never to be used "to authenticate or authorize users" (Microsoft identity platform admin consent protocols, updated 2026-12-05, read 2026-12-20), so that the sign-in reads the tenant the consent named. `organizations` "causes the consent to happen in the home tenant of the user you sign in with" (Grant tenant-wide admin consent to an application, updated 2026-12-07, read 2026-12-20, for its v1 URL). A dynamic scope the registration did not list, `User.ReadBasic.All` alone, ended on an error page in the run of 2026-12-14, which is why the consent asks for the registered permissions as a whole: `Files.Read.All` and `User.ReadBasic.All` stay the tenant admin's choice, as for the partner tenant's script. "Applications granted the User.Read permission are able to read only the id, displayName, and verifiedDomains properties of the organization" (List organizations, updated 2026-05-14; Get organization, updated 2026-05-19, both read 2026-12-20), and `User.Read` needs no admin consent (Microsoft Graph permissions reference, updated 2026-12-03, read 2026-12-20). The spec cited these pages as updated 2023-11-08 and 2024-04-04, which are not the dates the pages show today. No run against Microsoft has checked the consent with `/.default`, the sign-in that follows or `GET /organization` yet: the simulator proves routing only.
- Scope: #288.

## 2026-12-20, [Architecture] Each leg Microsoft sends the browser back from is a state that serves once, and a connection URL connects one tenant

- Decision: the consent's leg and the sign-in's are rows of `platform.connection_attempts`, found by their state's hash and deleted as they are read, within 30 minutes; the sign-in's holds the tenant that consented and the PKCE verifier, sealed under the platform's key. A state that no leg holds, or that served, ends on a page that says to open the connection URL again. The page of a connection URL only reads, and opens until the URL is used or expires. A tenant is connected once its connection is claimed, `used_at` and the tenant set where the connection is unused and unexpired, so that a URL connects one tenant, even from two browsers; a claim whose tenant was not saved, because the tenant is refused, the change fails or throws, goes back to its URL, so that the tenant admin tries again once the cause is mended, and one whose tenant was saved stays used, though the bridge's restart failed, since the bridge then starts again by itself. Every failure leaves the bridge's tenants as they were. The page that ends a connection answers once the bridge runs with the tenant, which takes seconds: a bridge slower than the Ingress's timeout leaves the tenant admin on a gateway error, the tenant connected and the URL used, which a page that follows the restart may mend later.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: the page only reads, so that a mail scanner that opens the URL connects nothing, and each state serves once, since Microsoft's answer is an address a browser's history keeps. Claiming before the change rules out two tenants through one URL, and giving the claim back keeps a tenant the bridge refuses, one it has already or one whose name is taken, from costing the organization admin a new URL.
- Scope: #288. The failure pages' own copy, the expiry as a setting and the revocation are #289's.

## 2026-12-20, [UX] The pages a connection URL opens are in French or English as the browser asks, French by default, and say what is left to do in the tenant

- Decision: the platform renders the connection URL's page, the pages Microsoft's callbacks end on and their failures itself, in French or in English by the browser's `Accept-Language`, French when it asks for neither, as the bridge bot is, and names the URL a connection URL (URL de connexion). Each page sets `lang`, `Content-Language` and `Vary`, is not cached, sends no referrer and keeps a content security policy of `default-src 'none'` with the hash of its one stylesheet, `frame-ancestors 'none'` and no form. The page that ends a connection lists what is left in the tenant, from the steps of docs/setup-m365.md: for a home tenant, require assignment and assign the accounts concerned; for a partner tenant, require assignment, invite the guest accounts, add them to a team and assign them, or run the partner tenant's script, whose `-AppId` the page gives. The portal's labels are given in English too, since no run saw their French.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: the tenant admin is not a Twake user and installs nothing: a page the platform renders is all they meet. French follows the product's language, that of the bridge's pages and notices. Assignment comes first because "By default, granting tenant-wide admin consent to an application allows all users to access the application unless otherwise restricted" (Grant tenant-wide admin consent to an application, updated 2026-12-07, read 2026-12-20).
- Scope: #288; each failure's own page is #289's.

## 2026-12-20, [Security] The platform does not prove the consent: what stands between a connection URL and a tenant

- Decision: the platform trusts the connection URL's token to say which organization asked, and the sign-in to say which tenant answered. It does not prove that an administrator consented in that tenant: no signature of Microsoft's attests the consent's answer, an address the browser gives, whose `tenant` is never to be used "to authenticate or authorize users"; it checks that the organization the signed-in account reads is the tenant that answer names. Any account of a tenant, a guest's included, reads its organization with `User.Read` (Get organization, updated 2026-05-19, read 2026-12-20, lists the `User` and `Guest User` roles among those that may). So whoever holds a URL, and no administrator, can have the platform declare a tenant where they have an account, by sending the consent's callback themselves with the state the URL's button gave them. The tenant is then declared in the bridge's tenants, though nobody consented in it for this organization; an internal user links there only with an account the tenant has, which its assignment, where it requires one, lets use the app. The URL is the capability: unguessable, served once for one tenant, expiring, and to be revoked (#289); whoever gives it away gives that. A proof a later ticket may add: an app-only token at the tenant through the client credentials grant, which Microsoft gives only where the app's service principal exists, as the notification service's health check relies on for its own app (docs/microsoft-events.md). It is not added here, since a directory may not show at once what was made seconds before, as it did not for the partner tenant's script (docs/setup-m365.md), and no run tried the grant in a customer's tenant.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: the ticket asks for the check of the organization's id against the consented tenant's, and nothing more; a proof is a flow the simulator does not play yet, and a tenant declared without its consent costs the organization admin a wrong "connected" label and no access.
- Scope: #288, #289.

## 2026-12-20, [Architecture] The use of a connection URL is recorded by the tenants change it makes, as `connection.use`, with the author of its ask

- Decision: the tenants change that a connection URL makes, of the kind `connection`, goes through `changeTenantsOrAllowlistAs` and is recorded in the trace, as `tenants.set` is, under the action `connection.use`: `done` with the bridge changed and the tenant added once the bridge restarts with it, `failed` with the step and the reason when the restart fails, and the refusal the change answers (`invalid`, `not running`, `not found`) when the tenants it finds under the bridge's lock are not those the connection read, as a tenant joined meanwhile. A use refused before the change, which the page's own checks make, such as a consent declined, a state that expired or a tenant already connected, makes no change and no record here: #289 records the asks, the revocations and the uses that end before the change. The author of a use is the author of its ask: a tenant admin has no account the trace could name, and whoever gave the URL answers for the tenant that connects through it. Every URL is asked through the admin API for now, whose author the trace names the command line, so the use is recorded as the command line's; the console's ask (#293) will keep its person on the connection, for the use to record.
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: the spec asks that "for a connection URL, its use is traced with the tenant's id", and the change is where the tenants are checked and saved: its record cannot disagree with it, and no use goes unrecorded. The trace names two kinds of author, the command line and a person, and a third for a tenant admin would reach into the trace's table, its API and the console's screen for a name no account stands behind; the URL's ask is where an account stands.
- Scope: #288; #289 adds the asks, the revocations and the failures, #293 the person.

## 2026-12-20, [Architecture] A connection URL is for a bridge that runs or waits for its home tenant, and the home tenant's connection starts the bridge

- Decision: a connection URL is asked for, opened and used for a bridge that runs or that waits for its home tenant (#285), and for no other state, which replaces the `409` that the entry of the same day on the ask gives a bridge that is not running, for a bridge that waits. A URL for the home tenant is refused while the bridge has a home tenant, when it is asked, when the page opens and again in the change, under the bridge's lock, which is where two URLs for the home tenant meet; a bridge that waits takes it, and the tenants it holds read through `normalizeTenants`, with no home tenant for such a bridge. A partner tenant's connection to a bridge that waits joins its partner tenants, and the bridge keeps waiting. The home tenant's connection saves the tenants with the home tenant and runs the steps that register the bridge with the organization's homeserver and start it, as `PUT /tenants` does for a bridge that waits, and answers when they ended: the page waits for the control plane's update to its end, which takes minutes for a real organization, where a restart takes seconds. A tenant admin whose browser is cut by the Ingress's timeout meanwhile finds the tenant connected and the URL used, and a step that fails after the tenants were saved leaves the bridge waiting with its failed step, the tenant connected and the URL used, as a restart that fails does; another set of the tenants runs the step again. The wait is not shortened here: the console's section follows the bridge's start (#293).
- Decided by: agent (autonomous run of the console, ticket #288), to be confirmed by the maintainer
- Why: the spec asks for the home tenant's connection to make a waiting bridge start, the first connection of every organization, and #285 made the change that does it. The page answers with what the platform did, as for a restart, rather than before it did it: a page that said "connected" before the change checked the tenants could be wrong, and an early answer needs a page that follows the start, which the console's screens are for. A partner tenant is not refused while the bridge waits, since the tenants change takes partners then and nothing in the spec orders the two connections.
- Scope: #288; #293 tests the console's use of it.

## 2026-12-20, [Security] The console API takes only the access tokens that Twake's SSO vouches for

- Decision: the console's API, `/console/api` on the platform's public listener, takes an access token as a bearer token and no other credential: a request without one gets 401, and so does one the SSO does not vouch for. The platform, as the confidential client `teams-connect-platform`, asks the SSO's introspection and its userinfo about the token at once, as Twake Pro's back end does with `admin-backend` (`admin-panel-backend/src/modules/auth/oidc.ts`, read 2026-12-20), and accepts it when introspection says it is active and not ended and its audience holds the console's public client, `teams-connect-console`, and userinfo gives a `sid`, an email address and a `sub` equal to introspection's, whenever introspection tells one. It trusts that for a minute at most, or until the token ends, and asks the SSO once for the calls that come together with one token. An SSO that does not answer gives 503, which the console does not take for a refusal. `GET /console/api/me` tells the person's roles: a platform admin when their address, in lowercase, is in the `PLATFORM_ADMINS` setting, and no role otherwise, which is 200 and not 403, so that the console can tell the person. The two clients' ids are settings whose defaults are those names, `SSO_CONSOLE_CLIENT_ID` and `SSO_PLATFORM_CLIENT_ID`, the confidential client's secret is a secret setting, `SSO_PLATFORM_CLIENT_SECRET`, and `SSO_ISSUER` turns the console on: the platform stops at startup on a secret without an issuer, an issuer without a secret, an issuer that is neither HTTPS nor on the machine itself, or a confidential client's id or secret that holds a percent sign or a colon. It sends the confidential client's credentials in Basic form as they are, not percent-encoded as the standard has them, since LemonLDAP decodes them only from 2.23; a colon would split them and a percent sign would be read as an escape by the versions that decode.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: Twake Pro's back end is the Twake team's pattern for an admin app on the same SSO, and the coordinator read both of its clients in the development SSO (config 181, 2026-12-20): the public client's access tokens are JWTs that carry their claims, its `sub` is the person's mail, and the confidential client only introspects. The platform keeps to the SSO's own checks, so that a token the SSO revokes is refused within the minute the platform trusts it. The console is off until its issuer is set, so that the deployments that have no clients in the SSO yet, staging and production, run as before.
- Scope: the console, #284.

## 2026-12-20, [Security] A session that the SSO ends and a token that the person signs out with are refused at once, whatever the SSO says of the token

- Decision: the SSO's back-channel logout, `POST /console/api/backchannel-logout` with a form's `logout_token`, revokes the session's id, `sid`, for 24 hours, so that every access token of that session is refused although the SSO takes it for active. The person's own sign-out, `POST /console/api/logout` with their access token, revokes that token alone, by its hash, until it expires, and leaves the session to the SSO. The API reads the token's revocation first, before it asks the SSO, and the session's once the SSO has vouched for the token. The platform accepts a logout token that the SSO's keys sign, with the SSO as issuer, the console's public client `teams-connect-console` as audience, an `iat`, a `sid`, the back-channel logout event and no `nonce`, as Twake Pro's back end does (`admin-panel-backend/src/modules/auth/oidc.ts`, read 2026-12-20); one that fails a check gets 400 and revokes nothing. The revocations are kept in the platform's database, `platform.console_revocations`, so that a platform that starts again keeps them, and the platform drops the expired ones as it adds others. A request the platform refuses ends on a page that says the session ended and offers to sign in again: the console does not send the person to the SSO by itself, which would loop for as long as the SSO's session gives the token the platform refuses. The public client must have "Bypass logout confirmation" set at the SSO (`docs/deploy.md`).
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: LemonLDAP's access tokens are stand-alone and outlive its sessions, so that only the back-channel logout tells the platform that a session ended, which is what Twake Pro's back end relies on too. The coordinator read on 2026-12-20 that the development SSO sets the back-channel logout on the public client, not on the confidential one, so that the logout token names `teams-connect-console`. The console's own sign-out tells the platform as well, whatever the SSO's configuration in an environment: a person who signs out on a shared computer has no token left that works. It revokes the token and not the session because the SSO's logout may stay unfinished, as a person who closes LemonLDAP's confirmation page leaves it: the session then lives on at the SSO, the console signs in again with it, and a session revoked for a day would refuse every token of it, locking the person out until the day ends. The next sign-in gives another token, which no revocation names. 24 hours is longer than any access token of a session can live, the SSO's lasting an hour.
- Scope: the console, #284.

## 2026-12-20, [Security] The platform serves the console's pages with framing forbidden, a strict content security policy and its settings at runtime

- Decision: the public listener serves the built console, `CONSOLE_DIR` (the image's `console`), under `/console/`, and nothing of it on the internal listener, as the admin API stays there. The platform reads the build once as it starts and serves it from memory, which no request's path reaches into, and stops at startup when it finds no `index.html` with a place for the nonce, `__CSP_NONCE__`, in it. Every page and file carries `X-Frame-Options: DENY`, `nosniff` and a referrer policy of none; the page also carries a content security policy of its own for each request: `default-src 'none'`, scripts and fonts from the console's origin alone, images from it and from `data:`, connections to it and to the SSO's origin alone, styles from it and from the nonce the page carries, and no framing, form, object or base URI. Hashed files are cached for a year, the page and the settings not at all. A path that is none of the console's files, nor the API's, is the page of the console's router, `/console/callback` among them, whatever its last segment looks like, an organization's domain being one, unless it ends as a file of a web page does, in `.js` or `.css` for instance: that is a file the console does not have, and not found. `/console/env.js` gives the browser the SSO's issuer, the console's client, its scopes and its redirect and post-logout redirect URIs, built from the platform's settings, `window.SSO_*` as the standard asks, so that one build runs in every environment, and no secret. The platform reports itself ready only once its public listener accepts connections, which it opens after it has read the console: its probes are on the internal listener, which listens first, and a probe that said ready sooner would send the console's people, and Microsoft's callback, to a port nobody listens on yet.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: the console runs the platform admin's rights and shows nobody else's, so that a page that cannot be framed, runs only its own scripts and talks only to the platform and the SSO leaves a flaw in one of its dependencies little to reach. A nonce lets the styles that MUI injects in, with no `unsafe-inline` for styles or scripts. The console and its API share the platform's origin, which also leaves the API no cross-origin caller.
- Scope: the console, #284.

## 2026-12-20, [Tech] The console is a package of its own in `console/`, its journeys another in `console/e2e/`, to the twake-react-app standard

- Decision: the console's front end lives in `console/`, a package with its own `package.json` and lockfile, and its journeys in `console/e2e/`, another, as the standard lays an application out (`<app>/e2e`). Neither is a workspace of the platform's package: the platform's lint, type check, tests and build leave them out (`eslint.config.js` ignores `console`), while its Prettier check reads them with the repository's own settings. The sign-in is the shared package `@linagora/twake-oidc`, which linagora/twake-libs published on npm (1.4.2, 2026-11-26) and which Twake Pro's front end, cozy-admin, already takes: authorization code with PKCE through `openid-client`, the tokens in memory alone, ky's hooks, a sign-out that hands the ID token to the SSO. The standard allows a copy of `oidcAuth.ts` only until that package exists. The console leaves out the package's sign-in through a hidden frame, since it forbids framing: a page that starts without tokens goes to the SSO, which sends it back at once while its session lasts. ky is at 2, whose hooks take a state where the package's take a request, which a small hook of the HTTP adapter bridges. The package's hook that goes back to the SSO on a 401 stays unused: a platform that refuses a token the SSO still gives would send the page round the SSO for ever, so the console shows a page that says the session ended and offers to sign in again. The lint is the repository's own rules plus the standard's (the hexagonal layers, MUI, `sx`, `style` and `styled` kept to `ds/`, jsx-a11y strict, TanStack Query's), not `eslint-config-cozy-app`, whose Prettier rule (no semicolons, two spaces) formats code as the repository's Prettier does not. The console's tests are its journeys, Playwright with axe in French and English on a desktop, a tablet and a phone of 320 CSS px, and the platform's black-box suite, the seams the maintainer agreed, with no Jest or Testing Library; the two dictionaries having the same keys is a type check. The journeys' stack is `test/e2e-stack/main.ts`, not the Docker Compose file that the standard describes: it starts Postgres in Docker, the fake SSO and the fake of Twake Workplace of the platform's harness, and the platform, from its sources or as its image runs it (`E2E_APP_IMAGE`), the way the black-box suite starts them. What the standard asks of a stack it keeps: everything listens on `127.0.0.1` only, and the stack is ready when a person signed in at the SSO gets the platform's API to answer, not when a port opens. Twake's own SSO, which the standard has in the stack, is for the development platform's first deployment to try. The gaps of twake-mui, twake-icons and twake-oidc that the console works around, the primary color's contrast, an unnonced style element and a sign-in that does not refresh its tokens among them, are recorded in `console/docs/twake-mui-gaps.md`.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: a separate package keeps the platform's checks from needing the console's hundreds of dependencies, and the console's from needing the platform's. The standard names its layout and its shared sign-in, and a copy of a flow that exists as a package is the kind of drift it asks to avoid. The platform's own ESLint rules already hold the repository's conventions (named exports, no enums, no console), which the console shares. The platform's harness already starts Postgres, the fakes and the platform from code, and its fake SSO reproduces what Twake's SSO does that Dex does not, back-channel logouts, access tokens that outlive their session and credentials that are not percent-encoded, so that a compose file would repeat them in a second place that nothing keeps in step. The first run of the journeys found what a strict policy and axe find in a first screen: a button whose color makes a contrast of 3.4 to 1 with its page, and a library that writes its styles in an element the policy blocks, which a console that only passed its own lint would have shipped.
- Scope: the console, #284.

## 2026-12-20, [Product] The console's analytics are a port with a silent adapter, and PostHog comes with its first project key

- Decision: the console reports what its people do through an `Analytics` port, with a typed catalogue of events that name an action and how it ended, never a name, an address or an id, and runs on an adapter that sends nothing and loads no analytics code. The PostHog adapter, behind the same port, and the consent it asks of a person before it opts in (the standard's `opt_out_capturing_by_default`), come with the first PostHog project key and host of an environment; the platform will then write them at `/console/env.js` and let the host into the content security policy's connections. The journeys check that the console asks no address but the platform's and the SSO's. Nothing calls `identify`, since the SSO's `sub` is the person's address, which the standard forbids as an analytics id: a person is identified when the SSO gives an id that is not one, and the events carry none until then. No test asserts the events yet: the journeys cannot read an adapter in the browser, so that they will read what crosses the wire, at a fake PostHog of the stack, when the adapter comes.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: the ticket asks for the port and for nothing sent while no key is set, and no environment has a project key or a host of Twake's self-hosted PostHog, so that a PostHog adapter and its consent banner could not be tried against anything; shipped untested, they would be code that handles a person's consent without a journey. The port and the catalogue are the part the sections need now, to report each action as they are written.
- Scope: the console, #284.

## 2026-12-20, [Infra] The image builds the console in a stage of its own and carries it

- Decision: the Dockerfile builds `console/` in a stage of its own, from its own package and lockfile (`npm ci`, `npm run build`), checks that the page it built holds the place for the nonce, and the final image carries the build at `./console`, where the platform reads it (`CONSOLE_DIR`'s default); the console's dependencies stay in the build stage. `.dockerignore` leaves out every `node_modules` and `dist`, and the console's journeys and notes. The platform's tests start the platform from its sources and read a small fixture of a console, so that they need no build of the console.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: a stage of its own keeps the console's hundreds of dependencies out of the platform's image and its cache, and a change of the platform's code from rebuilding the console. The check that the page holds the nonce's place fails the build, where a platform that stops at startup would fail a deployment.
- Scope: the console, #284.

## 2026-12-20, [Infra] CI lints the console's packages in `check` and runs its journeys on the image in `image`

- Decision: the `check` workflow gets a `console` job: lint, types and build of the console and of its journeys' package, and the audits, `npm audit --omit=dev` and `--audit-level=high`, as the platform's. The `image` workflow runs the journeys on the image it just built, once the development stack has run it and is down, with `E2E_APP_IMAGE` and Docker's host network on the runner, before anything is pushed, so that a failing journey keeps main from publishing the image as a failing stack does.
- Decided by: agent (autonomous run of the console, ticket #284), to be confirmed by the maintainer
- Why: the image is what a deployment runs, and the console's place in it, the rights its files give the non-root user, the read-only root filesystem and the compiled platform are what the sources do not show, so the journeys run there, as the standard asks ("tested as its production image"), in the workflow that already builds the image once. The journeys are light enough for a runner, whatever the black-box suite's Synapse containers already ask of one: Postgres, a few Node processes and Chromium, and the 60 journeys ran in 29 seconds against the image on a shared machine with 20 cores (2026-12-20); their cost is installing Chromium and its system libraries, about a minute, in the `image` workflow.
- Scope: the console, #284.
