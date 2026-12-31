import { createHash } from 'node:crypto';

import { makeUrlUnder } from '../infra/url.js';

// The TeamsAdapter, the brief's product port: what the bridge asks of Microsoft Teams. Two
// adapters implement it: the simulator, and Graph (#19).

// The delegated permissions the bridge asks for at sign-in, and no other.
export const SIGN_IN_SCOPES = [
	'User.Read',
	'offline_access',
	'Chat.Read',
	'ChatMessage.Send',
	'Chat.Create',
	'ChatMember.ReadWrite'
] as const;

// The delegated permission the bridge asks for apart, to read the files that messages of a link's
// chats attach, with offline_access for the refresh token that replaces the one the refresh used
// (docs/decisions.md, 2026-12-12). With it, a guest account read a file a member attached in their
// 1:1 (run R3, 2026-12-12). The sign-in leaves it out, so that a tenant whose tenant admin does not
// consent to it still links: a refresh for a scope the tenant never consented to fails, and leaves
// the refresh token to serve (run R11, 2026-12-12, with another scope).
export const FILE_SCOPES = ['Files.Read.All', 'offline_access'] as const;

// The delegated permission the bridge asks for apart, as it does for files, to read the profile
// photos of the Teams users its ghosts stand for (decisions, 2026-12-14). A guest account read a
// member's photo with it, and not with the sign-in's scopes alone, which Graph answered 403
// ForbiddenByPolicy (run R12, 2026-12-13 and 2026-12-14: docs/research/2026-12-07-beyond-plain-text.md,
// section 10).
export const PHOTO_SCOPES = ['User.ReadBasic.All', 'offline_access'] as const;

// The delegated permission the bridge asks for apart, as it does for files and photos, to edit and
// delete in Teams the messages that an internal user edits and deletes in Twake Chat (decisions,
// 2026-12-24 and 2026-12-25). Update chatMessage and chatMessage: softDelete name it alone for a
// chat (updated 2026-04-03 and 2025-07-23, read 2026-12-25). The sign-in leaves it out, so that a
// tenant whose tenant admin does not consent to it still links and sends: a refresh for it then
// fails alone, and the bridge bot answers the edit or the deletion with the notice of one that did
// not reach Teams. With it, a guest account edited and deleted its own messages in a 1:1, in a
// group and in a group with a member of another tenant (run R18, 2026-12-25:
// docs/research/2026-12-07-beyond-plain-text.md, "Result of R18, 2026-12-25"). The page that names
// it for the update says "This method doesn't support federation", which the run's group with a
// member of another tenant did not bear out. Microsoft words the permission widely: "Allows an app
// to read and write 1 on 1 or group chats threads, on behalf of the signed-in user" (permissions
// reference, updated 2026-12-24, read 2026-12-25).
export const EDIT_SCOPES = ['Chat.ReadWrite', 'offline_access'] as const;

// The operations an adapter may lack for a link. Each answers UNSUPPORTED when it does, never a
// simulated success.
export const CAPABILITIES = [
	'sendMessage',
	'receiveEvents',
	'resolveIdentity',
	'createChat',
	'listMembers',
	'addMember',
	'removeMember'
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type TeamsUserType = 'Member' | 'Guest';

// The Teams account a sign-in gave, with the email address it carries.
export interface TeamsAccount {
	readonly id: string;
	readonly tenantId: string;
	readonly type: TeamsUserType;
	readonly email: string;
}

// The address an account carries now, which its tenant may change.
export interface AccountAddress {
	readonly email: string;
}

export interface SignInRequest {
	readonly tenantId: string;
	readonly state: string;
	readonly codeChallenge: string;
	readonly loginHint: string;
	readonly redirectUri: string;
}

export interface CompletedSignIn {
	readonly tenantId: string;
	readonly code: string;
	readonly codeVerifier: string;
	readonly redirectUri: string;
}

export interface Connection {
	readonly account: TeamsAccount;
	readonly refreshToken: string;
}

export interface LinkedAccount {
	readonly tenantId: string;
	readonly teamsUserId: string;
}

// A link's access token, which stays in memory.
export interface LinkAccess extends LinkedAccount {
	readonly accessToken: string;
}

// The refresh token replaces the one the refresh used: the bridge stores it before it uses the
// access token.
export interface RefreshedAccess {
	readonly access: LinkAccess;
	readonly refreshToken: string;
}

// Where Microsoft posts a subscription's change notifications and lifecycle events. It validates
// both before it creates or renews the subscription.
export interface NotificationUrls {
	readonly notificationUrl: string;
	readonly lifecycleNotificationUrl: string;
}

// A change notification subscription to the chat messages of a link's account, without resource
// data.
export interface SubscriptionRequest extends NotificationUrls {
	readonly clientState: string;
	readonly expiresAt: Date;
}

export interface Subscription {
	readonly id: string;
	readonly expiresAt: Date;
}

// The change types a subscription asks for: a chat message's creation, edit and deletion.
export const CHANGE_TYPES = ['created', 'updated', 'deleted'] as const;

export type ChangeType = (typeof CHANGE_TYPES)[number];

// The lifecycle events Microsoft sends about a subscription to Teams chat messages.
export const LIFECYCLE_EVENTS = ['reauthorizationRequired', 'subscriptionRemoved'] as const;

export type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number];

export function isLifecycleEvent(event: string): event is LifecycleEvent {
	return (LIFECYCLE_EVENTS as readonly string[]).includes(event);
}

// The Teams chats the bridge reads: 1:1 and group chats. Graph also accepts a group of two members
// (feasibility study, §8.4), so only the type tells a 1:1 apart.
export const CHAT_TYPES = ['oneOnOne', 'group'] as const;

export type ChatType = (typeof CHAT_TYPES)[number];

export function isChatType(chatType: string): chatType is ChatType {
	return (CHAT_TYPES as readonly string[]).includes(chatType);
}

export interface TeamsUser {
	readonly tenantId: string;
	readonly teamsUserId: string;
}

// Tenant and Entra object ids are GUIDs, whatever their case.
export function isSameTenant(one: string, other: string): boolean {
	return one.toLowerCase() === other.toLowerCase();
}

export function isSameTeamsUser(one: TeamsUser, other: TeamsUser): boolean {
	return (
		isSameTenant(one.tenantId, other.tenantId) &&
		one.teamsUserId.toLowerCase() === other.teamsUserId.toLowerCase()
	);
}

// A chat member's display name, as one line of what shows, their address, null when Graph gives none,
// and roles: "The roles of the user such as
// owner, member, or guest" (aadUserConversationMember, updated 2025-11-04, read 2026-12-06), none
// for "a basic member" (conversationMember, updated 2024-12-23, read 2026-12-06). The runs listed a
// member as an owner and a guest account as a guest (feasibility study, §8.4, E5, and §8.5, I5).
export interface ChatMember extends TeamsUser {
	readonly displayName: string;
	readonly email: string | null;
	readonly roles: readonly string[];
}

export interface ChatMembers {
	readonly chatType: ChatType;
	// The subject a group chat's members may give it, as one line of what shows; null for a 1:1, and
	// for a group without one.
	readonly topic: string | null;
	readonly members: readonly ChatMember[];
}

// A Teams user a link's account can open a 1:1 with, as create chat names them: by a Teams user
// id, or by the address the internal user gave, taken as a user principal name in the link's
// tenant without a call, so that only the chat's creation tells whether Teams knows it
// (docs/decisions.md, 2026-12-06).
export interface ResolvedIdentity {
	readonly tenantId: string;
	// A Teams user id or a user principal name.
	readonly userReference: string;
	// A guest of the link's tenant takes the role guest in the chat, and a person of another tenant
	// the role owner whatever their type (Create chat, updated 2025-12-03, read 2026-12-24). An
	// address names a member: a B2B guest's user principal name holds #EXT# (User properties,
	// updated 2026-12-01, read 2026-12-06).
	readonly type: TeamsUserType;
	// Whether Teams showed the person in the tenant, such as among a chat's members.
	readonly isVerified: boolean;
}

// The person an address names in the link's tenant, unchecked, as every adapter resolves it
// (docs/decisions.md, "An address names a partner by user principal name, unchecked").
export function makeUnverifiedIdentity(link: LinkedAccount, email: string): ResolvedIdentity {
	return { tenantId: link.tenantId, userReference: email, type: 'Member', isVerified: false };
}

// A 1:1 chat that create chat opened, or found open: "Only one one-on-one chat can exist between
// two members" (Create chat, updated 2025-12-03, read 2026-12-06).
export interface OpenedChat {
	readonly chatId: string;
}

// HTML for what the Teams client writes, text for what Graph sends without a content type
// (feasibility study, §8.4).
export interface MessageBody {
	readonly contentType: 'html' | 'text';
	readonly content: string;
}

// An image pasted in a message, which Teams hosts: the id the bridge reads it by, a key that stands
// for the image whatever the edits of its message, and the size the message shows it at, when its
// body gives one. Each edit that sends an image's tag back gives the image another id, which only
// the adapter can tell from a new image: a message edited by anyone, the bridge included, would
// otherwise show its image again (run R18, 2026-12-25, and the runs that followed it:
// docs/research/2026-12-07-beyond-plain-text.md, "Result of R18, 2026-12-25"). The key is the id
// of the image's first version, which the adapter works out from a form that Microsoft does not
// promise: an id it does not know the form of is its own key, as before.
export interface MessageImage {
	readonly id: string;
	readonly key: string;
	readonly width: number | null;
	readonly height: number | null;
}

// An image's bytes, with the media type Teams serves them as.
export interface ImageContent {
	readonly bytes: Uint8Array;
	readonly contentType: string;
}

// A file the bridge serves at its file URL, as a message gives it: the file's name, which opens the
// URL, and the file details that follow it, such as its size and the day the URL expires
// (ADR 0008).
export interface ServedFile {
	readonly name: string;
	readonly url: string;
	readonly details: string;
}

// A file attached to a message, which Teams keeps in its sender's OneDrive and shares with the
// chat's members: the message names it in an attachment of contentType reference, "and the
// contentUrl property contains the file URL" (Working with Microsoft Teams messaging APIs in
// Microsoft Graph, updated 2026-05-02, read 2026-12-06: docs/research/2026-12-06-media-both-ways.md,
// A.3; run R3, 2026-12-12). Its id in the message, its name, as one line of what shows, and where it
// is kept, for the adapter to read it.
export interface MessageFile {
	readonly id: string;
	readonly name: string;
	readonly location: string;
}

// A file's bytes, with their media type, and the id of the Teams user who made the file, null where
// Teams names none.
export interface FileContent {
	readonly bytes: Uint8Array;
	readonly contentType: string;
	readonly creatorId: string | null;
}

// The largest image an adapter sends. "The maximum possible size of hosted content is 4 MB", a
// sentence Send chatMessage writes under Example 7, a card with inline images, so that it governs
// Example 6 too is an inference; whether it counts bytes or base64, and in decimal or binary
// megabytes, the page does not say (updated 2026-05-19, read 2026-12-06:
// docs/research/2026-12-06-media-both-ways.md, B.1). An image of 3,000,000 bytes is 4,000,000
// characters of base64, under it every way.
export const MAX_SENT_IMAGE_BYTES = 3_000_000;

// The largest image an adapter reads, a hosted content of a message, and the largest profile photo.
// Microsoft documents no size for either read: Send chatMessage gives the 4 MB above for a hosted
// content sent, and Get profilePhoto gives none (updated 2026-05-19 and 2025-11-24, read again
// 2026-12-31). The bounds are the bridge's: several times what a client sends, since the bridge
// holds each in memory, and a fraction of the 100 MiB a file takes. An adapter answers UNSUPPORTED
// for one past its bound, which it does not read further than that.
export const MAX_READ_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_READ_PHOTO_BYTES = 10 * 1024 * 1024;

// A chat message as Teams stores it, with the images pasted in it. A system event, such as a
// chat's creation or a member added, comes like a message, without a sender and with an
// eventDetail (feasibility study, §8.4).
export interface TeamsMessage {
	readonly id: string;
	readonly chatId: string;
	readonly sender: TeamsUser | null;
	readonly isSystemEvent: boolean;
	// Whether it is a system event that reports members added to the chat or removed from it (#16).
	readonly isMemberChange: boolean;
	// Whether it is a system event that reports the chat's topic changed (#403).
	readonly isTopicChange: boolean;
	readonly body: MessageBody;
	readonly images: readonly MessageImage[];
	readonly files: readonly MessageFile[];
	// How many of its attachments the bridge shows nothing of, as a card (#11).
	readonly unshownAttachments: number;
	// The messages it replies to with a quote, in the order Teams lists them; empty for a message
	// that replies to none.
	readonly quotedMessageIds: readonly string[];
	readonly reactions: readonly MessageReaction[];
	readonly createdAt: Date;
	// When its writer deleted it, "or null if not deleted" (chatMessage, updated 2026-08-05, read
	// 2026-12-05); read again, a deleted message had an empty body and no attachment, and its
	// writer could undo the deletion (run R16, 2026-12-13,
	// docs/research/2026-12-07-beyond-plain-text.md).
	readonly deletedAt: Date | null;
	// When its writer last edited it: "Timestamp when edits to the chat message were made"
	// (chatMessage, updated 2026-08-05, read 2026-12-07); null when never edited. That a read then
	// returns the new body is inferred (docs/research/2026-12-07-beyond-plain-text.md).
	readonly editedAt: Date | null;
}

// The system events that report members added to a chat or removed from it, by the type of their
// eventDetail: "This message is generated when members are added to a chat, a channel, or a team",
// and "when members are removed from" one (eventMessageDetail and its member types, updated
// 2024-11-21, read 2026-12-13). The feasibility study's run saw the first one at a chat's creation
// (§8.4). A meeting's chat, whose members join or leave it, is no chat the bridge carries.
export const MEMBER_CHANGE_EVENT_DETAILS = [
	'membersAddedEventMessageDetail',
	'membersDeletedEventMessageDetail'
] as const;

// An eventDetail's type without Graph's namespace before it; null for a type that is no string.
function getEventDetailName(eventDetailType: unknown): string | null {
	return typeof eventDetailType === 'string'
		? eventDetailType.replace(/^#microsoft\.graph\./, '')
		: null;
}

// Whether an eventDetail's type, with or without Graph's namespace before it, reports a change of
// members; a type that is no string reports none.
export function isMemberChangeEventDetail(eventDetailType: unknown): boolean {
	const name = getEventDetailName(eventDetailType);
	return name !== null && (MEMBER_CHANGE_EVENT_DETAILS as readonly string[]).includes(name);
}

// The system event that reports a chat's topic changed, by the type of its eventDetail:
// chatRenamedEventMessageDetail "Represents the details of an event message about a renamed chat.
// This message is generated when a group or a meeting chat topic is updated" (updated 2024-12-06,
// read 2026-12-24). The feasibility study's run saw it when a group was named, notified like a
// message (§8.4). Its chatDisplayName is "The updated name of the chat", and the page says nothing
// of what it holds once a topic is taken away: the bridge reads the topic from the chat itself, and
// takes the event only as the sign that it changed. A meeting's chat is no chat the bridge carries.
export const TOPIC_CHANGE_EVENT_DETAIL = 'chatRenamedEventMessageDetail';

// Whether an eventDetail's type, with or without Graph's namespace before it, reports a change of
// topic; a type that is no string reports none.
export function isTopicChangeEventDetail(eventDetailType: unknown): boolean {
	return getEventDetailName(eventDetailType) === TOPIC_CHANGE_EVENT_DETAIL;
}

// A reaction to a message, as Graph lists it: its type, "Unicode characters, custom, and some
// backward-compatible reaction types, such as like, angry, sad, laugh, heart, and surprised", who
// set it, when Teams names them, and when (chatMessageReaction, updated 2024-11-27, read
// 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, A.3).
export interface MessageReaction {
	readonly reactionType: string;
	readonly user: TeamsUser | null;
	readonly createdAt: Date;
}

// The id Teams gave a message the bridge sent. Graph notifies that message too (feasibility study,
// §8.4): the bridge tells its own sends apart by this id.
export interface SentMessage {
	readonly id: string;
}

// A chat as a link's chat list shows it, with the time its last message came. That last message
// may be a system event or a deleted message, as Graph's preview of it (List chats, updated
// 2026-04-13, read 2026-12-05). Null for a chat that the list shows without a last message, as one
// that a retention rule emptied may be (#574).
export interface ChatActivity {
	readonly chatId: string;
	readonly lastMessageAt: Date | null;
}

// A message as a chat's message list gives it: when it was created, when Teams last modified it,
// which is its creation or a change since, "including when a reaction is added or removed"
// (chatMessage, updated 2026-08-05, read 2026-12-05), and when its writer deleted it, or null. What it
// says is read apart, with readMessage.
export interface ListedMessage {
	readonly id: string;
	readonly createdAt: Date;
	readonly lastModifiedAt: Date;
	readonly deletedAt: Date | null;
}

// A period of time without its two ends, as Graph's gt and lt take them on a message's last
// modification (List messages in a chat, updated 2025-07-23, read 2026-12-05).
export interface Period {
	readonly after: Date;
	readonly before: Date;
}

// REFUSED: Teams refused the operation, and would again. UNSUPPORTED: the link lacks it.
// NOT_FOUND: what the operation names, such as a subscription, no longer exists, or the link's
// account does not see it, such as a chat it is not in when it lists the chat's members.
// RATE_LIMITED: Teams throttled the operation, which took no effect. TRANSIENT: the request did not
// reach Teams, or Teams failed or did not answer an operation the bridge may make again. UNKNOWN: a
// send that may have reached the chat unheard, or a group chat's creation that may have opened one,
// Teams having failed or its answer not having come.
// SIGN_IN_REQUIRED: Microsoft no longer lets the bridge act through the link's account until its
// user signs in again, as when it refuses the link's refresh token, or a call's access token.
// CREDENTIALS_REJECTED: Microsoft rejected the bridge's own client credentials, or refuses its app,
// disabled or absent from the tenant, so that no link's refresh or sign-in passes there until the
// bridge admin mends it. QUOTA_REACHED: Teams refused to create a subscription, as it does past a
// quota of subscriptions, the account's or the tenant's.
export type AdapterFailure =
	| 'REFUSED'
	| 'UNSUPPORTED'
	| 'NOT_FOUND'
	| 'RATE_LIMITED'
	| 'TRANSIENT'
	| 'UNKNOWN'
	| 'SIGN_IN_REQUIRED'
	| 'CREDENTIALS_REJECTED'
	| 'QUOTA_REACHED';

// retryAfterMs: the wait Teams asked for before another attempt, in its Retry-After header.
// isForbidden: Teams answered `403`, as it did to the account removed from a group chat that read a
// message of it (#17), or `402`, where REFUSED also covers any other answer the adapter does not
// classify, and UNSUPPORTED what the bridge does not even ask. namesLicence: the words of that
// refusal name a licence, as they did for an account whose Teams licence was taken back (run of T11,
// 2026-12-30).
export type AdapterResult<T> =
	| { readonly ok: true; readonly value: T }
	| {
			readonly ok: false;
			readonly failure: AdapterFailure;
			readonly retryAfterMs?: number;
			readonly isForbidden?: boolean;
			readonly namesLicence?: boolean;
	  };

export interface TeamsAdapter {
	// The address of the tenant's sign-in page for this authorization code request.
	makeAuthorizeUrl(request: SignInRequest): string;
	// Redeems the code of a completed sign-in and reads the account that signed in.
	connect(signIn: CompletedSignIn): Promise<AdapterResult<Connection>>;
	refreshAccess(link: LinkedAccount, refreshToken: string): Promise<AdapterResult<RefreshedAccess>>;
	// The link's access to the files attached in its chats, which a refresh asks for with
	// FILE_SCOPES, apart from the access of its chats; its refresh token replaces the one it used.
	refreshFileAccess(
		link: LinkedAccount,
		refreshToken: string
	): Promise<AdapterResult<RefreshedAccess>>;
	// The link's access to the profile photos of the Teams users, which a refresh asks for with
	// PHOTO_SCOPES, apart, as for files.
	refreshPhotoAccess(
		link: LinkedAccount,
		refreshToken: string
	): Promise<AdapterResult<RefreshedAccess>>;
	// The link's access to edit and delete its account's messages, which a refresh asks for with
	// EDIT_SCOPES, apart, as for files: UNSUPPORTED where the tenant admin did not consent to it.
	refreshEditAccess(
		link: LinkedAccount,
		refreshToken: string
	): Promise<AdapterResult<RefreshedAccess>>;
	listCapabilities(link: LinkedAccount): Promise<AdapterResult<readonly Capability[]>>;
	// resolveIdentity: the Teams user an address names in the link's tenant.
	resolveIdentity(link: LinkedAccount, email: string): Promise<AdapterResult<ResolvedIdentity>>;
	// createChat: the 1:1 between the link's account, of the given type, and the person, which
	// Teams opens once and gives back after: "If a one-on-one chat already exists, this operation
	// returns the existing chat" (Create chat, updated 2025-12-03, read 2026-12-06). NOT_FOUND when
	// Teams does not know the person.
	createChat(
		access: LinkAccess,
		accountType: TeamsUserType,
		person: ResolvedIdentity
	): Promise<AdapterResult<OpenedChat>>;
	// createGroupChat: the group chat between the link's account, of the given type, and the people.
	// Teams opens another chat at each call, where it gives a 1:1 back, so a creation whose answer was
	// lost may have opened one: UNKNOWN says so, and no second call should answer it. A person of
	// another tenant than the link's takes the role owner, whatever their type, and an in-tenant guest
	// the role guest (Create chat, updated 2025-12-03, read 2026-12-24). NOT_FOUND when Teams does not
	// know one of the people, UNSUPPORTED when it refuses the account such a chat.
	createGroupChat(
		access: LinkAccess,
		accountType: TeamsUserType,
		people: readonly ResolvedIdentity[]
	): Promise<AdapterResult<OpenedChat>>;
	// addMember: the person joins the group chat, which the link's account adds them to, sharing no
	// chat history with them. UNSUPPORTED when Teams refuses the account a change of the chat's
	// members, NOT_FOUND when it does not know the chat or the person. A lost answer is TRANSIENT,
	// though the addition may have taken effect: a caller reads the chat's members before it repeats
	// the call, which Teams may refuse for a person who is a member already.
	addMember(
		access: LinkAccess,
		chatId: string,
		person: ResolvedIdentity
	): Promise<AdapterResult<null>>;
	// removeMember: the Teams user leaves the group chat, which the link's account removes them from,
	// by the id of their membership, which Graph reads from the chat's members. NOT_FOUND when the
	// chat does not list them, as when it never did, or a removal whose answer was lost took effect.
	removeMember(access: LinkAccess, chatId: string, user: TeamsUser): Promise<AdapterResult<null>>;
	// sendMessage: a message from the link's account in the chat, as plain text.
	sendMessage(
		access: LinkAccess,
		chatId: string,
		text: string
	): Promise<AdapterResult<SentMessage>>;
	// sendMessage: a message from the link's account in the chat that shows the image, which Teams
	// hosts, after its caption, when it has one.
	sendImage(
		access: LinkAccess,
		chatId: string,
		image: ImageContent,
		caption: string
	): Promise<AdapterResult<SentMessage>>;
	// sendMessage: a message from the link's account in the chat that gives a file at its file URL,
	// after its caption, when it has one: a guest account attaches no file in Teams (ADR 0008).
	sendFileUrl(
		access: LinkAccess,
		chatId: string,
		file: ServedFile,
		caption: string
	): Promise<AdapterResult<SentMessage>>;
	// sendMessage: a message from the link's account in the chat that replies to one of the chat's
	// messages with a quote of it, its text as plain text.
	sendReply(
		access: LinkAccess,
		chatId: string,
		quotedMessageId: string,
		text: string
	): Promise<AdapterResult<SentMessage>>;
	// sendMessage: the link's account's reaction to one of the chat's messages, an emoji, set, or
	// taken back.
	setReaction(
		access: LinkAccess,
		chatId: string,
		messageId: string,
		reactionType: string
	): Promise<AdapterResult<null>>;
	unsetReaction(
		access: LinkAccess,
		chatId: string,
		messageId: string,
		reactionType: string
	): Promise<AdapterResult<null>>;
	// editMessage: replaces the text of one of the chat's messages that the link's account wrote, with
	// the access refreshEditAccess gave. An edit replaces the whole message, so that what it does not
	// send, a quote, an image, a mention, is lost with a 204 all the same (run R18): the adapter reads
	// the message first, and sends the new text around the quote's attachments, the attachments
	// themselves and the images' tags as it read them; a mention and the text's formatting go. A
	// message the account did not write is REFUSED, with isForbidden, and a message deleted in Teams
	// NOT_FOUND, neither of which makes the edit call, where Graph answers 403 with the same code for
	// both. An edit may be made again, as it leaves the message with the same text: a lost answer is
	// TRANSIENT.
	editMessage(
		access: LinkAccess,
		chatId: string,
		messageId: string,
		text: string
	): Promise<AdapterResult<null>>;
	// deleteMessage: deletes one of the chat's messages that the link's account wrote, which Teams
	// keeps as a message deleted. A message the account did not write is REFUSED, with isForbidden,
	// without the call, and one deleted already is done, as Graph answered a second deletion 204
	// (run R18). NOT_FOUND for a message Teams does not hold.
	deleteMessage(
		access: LinkAccess,
		chatId: string,
		messageId: string
	): Promise<AdapterResult<null>>;
	// receiveEvents: the subscription operations.
	createSubscription(
		access: LinkAccess,
		request: SubscriptionRequest
	): Promise<AdapterResult<Subscription>>;
	renewSubscription(
		access: LinkAccess,
		subscriptionId: string,
		expiresAt: Date
	): Promise<AdapterResult<Subscription>>;
	deleteSubscription(access: LinkAccess, subscriptionId: string): Promise<AdapterResult<null>>;
	// receiveEvents: the message a notification names, read with the access of a link whose account
	// is in the chat.
	readMessage(
		access: LinkAccess,
		chatId: string,
		messageId: string
	): Promise<AdapterResult<TeamsMessage>>;
	// receiveEvents: an image of the message, read as readMessage reads the message. Graph serves a
	// chat's images at a limited rate, which the adapter keeps to. UNSUPPORTED for an image larger
	// than MAX_READ_IMAGE_BYTES, which the adapter does not read further than that.
	readImage(
		access: LinkAccess,
		chatId: string,
		messageId: string,
		imageId: string
	): Promise<AdapterResult<ImageContent>>;
	// A file attached to a message, read with the access refreshFileAccess gave. UNSUPPORTED for a
	// file larger than maxBytes, which the adapter does not download, and does not read further than
	// that whatever size its drive item gave.
	readFile(
		access: LinkAccess,
		file: MessageFile,
		maxBytes: number
	): Promise<AdapterResult<FileContent>>;
	// Whether the link's account opens a file attached to a message, asked with the access
	// refreshFileAccess gave, without reading the file: a message may name a file that only some of
	// the chat's members open.
	findFile(access: LinkAccess, file: MessageFile): Promise<AdapterResult<null>>;
	// A Teams user's profile photo, read with the access refreshPhotoAccess gave. NOT_FOUND for a
	// Teams user without one, which Graph answered 404 ImageNotFound (run R12, 2026-12-14). What
	// Graph answers for a Teams user out of the link account's directory, as a partner of another
	// tenant, no run checked: the caller takes any failure for a photo it cannot show, UNSUPPORTED
	// for one larger than MAX_READ_PHOTO_BYTES included.
	readUserPhoto(access: LinkAccess, user: TeamsUser): Promise<AdapterResult<ImageContent>>;
	// The address the link's account carries now, as connect gave it when it signed in.
	readAccountEmail(access: LinkAccess): Promise<AdapterResult<AccountAddress>>;
	listMembers(access: LinkAccess, chatId: string): Promise<AdapterResult<ChatMembers>>;
	// receiveEvents: the catch-up read, when notifications may have been lost (#8) and when a link
	// starts (#38). The link's chats, of any type, whose last message came after the date, newest
	// first, and those without a last message.
	listChatsSince(access: LinkAccess, since: Date): Promise<AdapterResult<readonly ChatActivity[]>>;
	// receiveEvents: the chat's messages last modified within the period, oldest modification
	// first, system events and deleted messages included. That Graph lists a deleted message, and that
	// its deletion moves its last modification, no Microsoft page says (searched 2026-12-30), and the
	// contract suite checks: were it not so, a deletion would reach the bridge through its notification
	// only.
	listMessagesModified(
		access: LinkAccess,
		chatId: string,
		period: Period
	): Promise<AdapterResult<readonly ListedMessage[]>>;
	// receiveEvents: the history a portal room opens with (#98). The chat's latest messages created
	// before the date, newest first, at most count of them, in one read, system events included and
	// deleted messages left out.
	listRecentMessages(
		access: LinkAccess,
		chatId: string,
		before: Date,
		count: number
	): Promise<AdapterResult<readonly TeamsMessage[]>>;
	// Whether the adapter reaches Microsoft, whatever the state of each link: readiness depends on it.
	isHealthy(): Promise<boolean>;
}

// The authorization endpoint's address and parameters under the OAuth 2.0 authorization code flow
// with PKCE (RFC 7636), at the given authority. The Graph adapter's contract run (#19) checks them
// against the Microsoft identity platform.
export function makeAuthorizeUrlAt(
	authority: string,
	clientId: string,
	request: SignInRequest
): string {
	const url = makeUrlUnder(
		authority,
		`${encodeURIComponent(request.tenantId)}/oauth2/v2.0/authorize`
	);
	url.search = new URLSearchParams({
		client_id: clientId,
		response_type: 'code',
		redirect_uri: request.redirectUri,
		response_mode: 'query',
		scope: SIGN_IN_SCOPES.join(' '),
		state: request.state,
		code_challenge: request.codeChallenge,
		code_challenge_method: 'S256',
		login_hint: request.loginHint
	}).toString();
	return url.toString();
}

// The S256 code challenge of a PKCE verifier (RFC 7636).
export function makeCodeChallenge(codeVerifier: string): string {
	return createHash('sha256').update(codeVerifier).digest('base64url');
}
