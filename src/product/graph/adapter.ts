import { z } from 'zod';

import { makeShownName } from '../../infra/shown-name.js';
import { callSpaced, makeSpacing } from '../../infra/spacing.js';
import {
	EDIT_SCOPES,
	FILE_SCOPES,
	MAX_READ_IMAGE_BYTES,
	MAX_READ_PHOTO_BYTES,
	PHOTO_SCOPES,
	SIGN_IN_SCOPES,
	isChatType,
	isMemberChangeEventDetail,
	isTopicChangeEventDetail,
	makeAuthorizeUrlAt,
	makeUnverifiedIdentity,
	type AdapterResult,
	type Capability,
	type ChatMember,
	type LinkAccess,
	type LinkedAccount,
	type ListedMessage,
	type MessageFile,
	type RefreshedAccess,
	type Subscription,
	type TeamsAdapter,
	type TeamsMessage,
	type TeamsUser
} from '../port.js';
import {
	AUTHORITY_URL,
	fetchGraph,
	fetchGraphContent,
	fetchGraphDownload,
	fetchGraphItems,
	fetchTokens,
	type MicrosoftDeps,
	type Operation
} from './client.js';
import {
	IMAGE_READ_SPACING_MS,
	checkDeletion,
	checkEdit,
	computeOtherImageSourceKinds,
	computeUnshownAttachmentCount,
	getAttachedFiles,
	getHostedImages,
	makeShareId,
	findMembershipId,
	getQuotedMessageIds,
	makeChatCreation,
	makeFileUrlMessageCreation,
	makeGroupChatCreation,
	makeImageMessageCreation,
	makeMessageCreation,
	makeMessageEdit,
	makePersonMember,
	makeReplyCreation,
	makeSubscriptionCreation,
	toAdapterFailure,
	toApartAccessFailure,
	toChatCreationFailure,
	toGroupChatCreationFailure,
	toRefreshFailure,
	toSendFailure,
	toSubscriptionCreationFailure,
	toTokenFailure,
	type CallFailure,
	type CallResult,
	type ChatMembership,
	type MessageToChange
} from './protocol.js';

// Graph offers these to every link: in the contract runs against Graph of 2026-12-06, signed in
// with the sign-in's scopes alone, a guest account sent in a 1:1, subscribed to its chat messages
// and listed a chat's members, as it did in the guest account run of 2026-12-05 (feasibility
// study, §8.5) under Chat.ReadWrite. That run's guest account also created a 1:1 with a member of
// its tenant by their user principal name (I3); the sign-in asks for Chat.Create, the permission
// Create chat names (§4.2), and create chat answered with the sign-in's scopes alone in the
// contract run against Graph of 2026-12-07. Resolving an address calls nothing. Add member and
// Remove member name ChatMember.ReadWrite as their least privileged delegated permission, which
// the sign-in asks for (Add member to a chat and Remove member from a chat, updated 2025-07-23,
// read 2026-12-24). Whether Graph lets a guest account change a chat's members is for the contract
// run to tell: a link that Teams refuses a change of members, with a 403, gets UNSUPPORTED at the
// call.
const GRAPH_CAPABILITIES: readonly Capability[] = [
	'sendMessage',
	'receiveEvents',
	'resolveIdentity',
	'createChat',
	'listMembers',
	'addMember',
	'removeMember'
];

// A tenant's OpenID Connect discovery document needs no token ("a publicly accessible endpoint",
// OpenID Connect on the Microsoft identity platform, 2026-12-05). The readiness check waits 3
// seconds; the timeout frees the request after them.
const DISCOVERY_URL = `${AUTHORITY_URL}/organizations/v2.0/.well-known/openid-configuration`;
const HEALTH_TIMEOUT_MS = 3_000;

const UNSUPPORTED = { ok: false, failure: 'UNSUPPORTED' } as const;
const NOT_FOUND = { ok: false, failure: 'NOT_FOUND' } as const;

// A guest account's user principal name is its address followed by #EXT# and the tenant's
// domain (User properties, 2026-12-01): the address it carries is in mail, when set.
const addressSchema = z.object({ mail: z.string().nullish(), userPrincipalName: z.string() });
const meSchema = addressSchema.extend({
	id: z.string().min(1),
	userType: z.string().nullish()
});

function getEmail({ mail, userPrincipalName }: z.infer<typeof addressSchema>): string {
	return mail === null || mail === undefined || mail === '' ? userPrincipalName : mail;
}

// With User.Read, Graph gives the organization's id, display name and verified domains (feasibility
// study, §8.3, from Get organization).
const organizationSchema = z
	.object({ value: z.tuple([z.object({ id: z.string().min(1) })]) })
	.transform(({ value: [organization] }) => organization);

const dateTimeSchema = z
	.string()
	.refine((value) => !Number.isNaN(Date.parse(value)))
	.transform((value) => new Date(value));

// What a creation gives back, of which the bridge keeps the id. Sending "returns a 201 Created
// response code and a new chatMessage object" (Send message in a chat, read 2026-12-06); creating a
// chat answers 201 Created with the chat (feasibility study, §4.2, from Create chat, updated
// 2025-12-03), and 201 again with the chat that exists (§8.4, E3, run of 2026-11-14).
const createdSchema = z.object({ id: z.string().min(1) });

const subscriptionSchema = z
	.object({ id: z.string().min(1), expirationDateTime: dateTimeSchema })
	.transform((subscription): Subscription => ({
		id: subscription.id,
		expiresAt: subscription.expirationDateTime
	}));

// A sender is a teamworkUserIdentity, whose tenant id Graph may leave out (feasibility study,
// §4.5). A system event has no sender and an eventDetail (§8.4).
const messageSchema = z.object({
	id: z.string().min(1),
	from: z
		.object({
			user: z.object({ id: z.string().min(1), tenantId: z.string().nullish() }).nullish()
		})
		.nullish(),
	body: z.object({ contentType: z.enum(['html', 'text']), content: z.string() }),
	attachments: z
		.array(
			z.object({
				id: z.string().nullish(),
				contentType: z.string().nullish(),
				contentUrl: z.string().nullish(),
				name: z.string().nullish()
			})
		)
		.nullish(),
	reactions: z
		.array(
			z.object({
				reactionType: z.string(),
				user: z
					.object({
						user: z.object({ id: z.string().min(1), tenantId: z.string().nullish() }).nullish()
					})
					.nullish(),
				createdDateTime: dateTimeSchema
			})
		)
		.nullish(),
	eventDetail: z.record(z.string(), z.unknown()).nullish(),
	createdDateTime: dateTimeSchema,
	deletedDateTime: dateTimeSchema.nullish(),
	lastEditedDateTime: dateTimeSchema.nullish()
});

// A message as an edit or a deletion reads it first: its writer, whether it was deleted, its body,
// and its attachments whole, which the schema above would leave the parts of out: an edit sends
// them back as they were read (run R18).
const messageToChangeSchema = z
	.object({
		from: z.object({ user: z.object({ id: z.string().min(1) }).nullish() }).nullish(),
		body: z.object({ contentType: z.enum(['html', 'text']), content: z.string() }),
		attachments: z.array(z.record(z.string(), z.unknown())).nullish(),
		deletedDateTime: z.string().nullish()
	})
	.transform((message): MessageToChange => ({
		senderId: message.from?.user?.id ?? null,
		isDeleted: message.deletedDateTime !== null && message.deletedDateTime !== undefined,
		body: message.body,
		attachments: message.attachments ?? []
	}));

// A chat's type, and its topic, which Get chat's examples give as a string for a group chat and as
// null for a 1:1 (updated 2026-06-19, read 2026-12-12), as one line of what shows. A missing topic,
// or one that shows nothing, counts as none.
const chatSchema = z.object({
	chatType: z.string(),
	topic: z
		.string()
		.nullish()
		.transform((topic) => {
			const shown = makeShownName(topic ?? '');
			return shown === '' ? null : shown;
		})
});

// A drive item's size, in bytes (run R3, 2026-12-12), and who made it, an identity set whose user may
// be absent (driveItem and identitySet resource types). No run read `createdBy` of a file attached
// in a chat: without it, the bridge takes the file for one its sender did not make.
const driveItemSchema = z.object({
	size: z.number().int().nonnegative(),
	createdBy: z
		.object({ user: z.object({ id: z.string().nullish() }).nullish() })
		.nullish()
		.transform((createdBy) => createdBy?.user?.id ?? null)
});

// What tells that an account opens a drive item.
const foundItemSchema = z.object({ id: z.string() });

// The drive item of a file attached to a message, by the file's URL.
function makeDriveItemPath(file: MessageFile): string {
	return `/shares/${makeShareId(file.location)}/driveItem`;
}

// An aadUserConversationMember names the user and their tenant (feasibility study, §4.5), with
// their address and roles (aadUserConversationMember, updated 2025-11-04, read 2026-12-06).
const memberSchema = z.object({
	userId: z.string().nullish(),
	tenantId: z.string().nullish(),
	displayName: z.string().nullish(),
	email: z.string().nullish(),
	roles: z.array(z.string()).nullish()
});

// The same member with the id of their membership, which Remove member takes and which "must be
// treated as opaque strings" (List members of a chat, updated 2026-06-19, read 2026-12-24).
const membershipSchema = memberSchema.extend({ id: z.string().min(1) });

// A chat as List chats gives it, with the time of its last message, null for a chat without one.
interface ListedChat {
	readonly chatId: string;
	readonly lastMessageAt: Date | null;
}

// List chats expands the preview of a chat's last message and sorts on it. Its page says nothing
// of a chat without a message (List chats, updated 2026-04-13, read 2026-12-05).
const listedChatSchema = z
	.object({
		id: z.string().min(1),
		lastMessagePreview: z.object({ createdDateTime: dateTimeSchema }).nullish()
	})
	.transform(({ id, lastMessagePreview }): ListedChat => ({
		chatId: id,
		lastMessageAt: lastMessagePreview?.createdDateTime ?? null
	}));

// A deleted message has its deletion time, "or null if not deleted" (chatMessage, updated
// 2026-08-05, read 2026-12-05). Whether List messages gives one, and with what body, its page does
// not say: a deleted message is told apart before its body is read, and comes out null.
const recentMessageSchema = z.union([
	z.object({ deletedDateTime: z.string().min(1) }).transform(() => null),
	messageSchema
]);

// The page does not say either whether a deleted message then has its last modification: the time of
// its deletion stands for one it lacks.
const listedMessageSchema = z.union([
	z
		.object({
			id: z.string().min(1),
			createdDateTime: dateTimeSchema,
			lastModifiedDateTime: dateTimeSchema.nullish(),
			deletedDateTime: dateTimeSchema
		})
		.transform(({ id, createdDateTime, lastModifiedDateTime, deletedDateTime }): ListedMessage => ({
			id,
			createdAt: createdDateTime,
			lastModifiedAt: lastModifiedDateTime ?? deletedDateTime,
			deletedAt: deletedDateTime
		})),
	z
		.object({
			id: z.string().min(1),
			createdDateTime: dateTimeSchema,
			lastModifiedDateTime: dateTimeSchema
		})
		.transform(({ id, createdDateTime, lastModifiedDateTime }): ListedMessage => ({
			id,
			createdAt: createdDateTime,
			lastModifiedAt: lastModifiedDateTime,
			deletedAt: null
		}))
]);

// Graph sorts a link's chats by their last message, and a chat's messages by their last
// modification, newest first only, at most 50 a page (List chats, updated 2026-04-13; List
// messages in a chat, updated 2025-07-23; both read 2026-12-05).
const PAGE_SIZE = 50;

// Graph lets a user list their chats, and anyone list a chat's messages, once a second, and
// "approximately 83 percent" of that over a longer window (feasibility study, §4.10): the pages of
// one list come further apart.
const PAGE_INTERVAL_MS = 1_250;

// The scopes a refresh asks for, and how it reads a failure.
interface TokenRefreshing {
	readonly operation: Operation;
	readonly scopes: readonly string[];
	readonly readFailure: (failure: CallFailure) => AdapterResult<never>;
}

const ACCESS_REFRESH: TokenRefreshing = {
	operation: 'refreshAccess',
	scopes: SIGN_IN_SCOPES,
	readFailure: toRefreshFailure
};

const FILE_ACCESS_REFRESH: TokenRefreshing = {
	operation: 'refreshFileAccess',
	scopes: FILE_SCOPES,
	readFailure: toApartAccessFailure
};

const PHOTO_ACCESS_REFRESH: TokenRefreshing = {
	operation: 'refreshPhotoAccess',
	scopes: PHOTO_SCOPES,
	readFailure: toApartAccessFailure
};

const EDIT_ACCESS_REFRESH: TokenRefreshing = {
	operation: 'refreshEditAccess',
	scopes: EDIT_SCOPES,
	readFailure: toApartAccessFailure
};

// A refresh of the link's tokens, at the authority of the link's tenant.
async function refreshLinkTokens(
	deps: MicrosoftDeps,
	{ operation, scopes, readFailure }: TokenRefreshing,
	link: LinkedAccount,
	refreshToken: string
): Promise<AdapterResult<RefreshedAccess>> {
	const tokens = await fetchTokens(deps, operation, link.tenantId, scopes, {
		grant_type: 'refresh_token',
		refresh_token: refreshToken
	});
	if (!tokens.ok) return readFailure(tokens.failure);
	return {
		ok: true,
		value: {
			access: {
				tenantId: link.tenantId,
				teamsUserId: link.teamsUserId,
				accessToken: tokens.value.accessToken
			},
			refreshToken: tokens.value.refreshToken
		}
	};
}

// The TeamsAdapter on Microsoft Graph: the sponsor's multi-tenant app signs each account in as a
// confidential client, at the authority of the link's tenant, and calls Graph with the link's
// delegated token.
export function makeGraphAdapter(deps: MicrosoftDeps): TeamsAdapter {
	const imageReads = makeSpacing(IMAGE_READ_SPACING_MS);
	return {
		makeAuthorizeUrl: (request) => makeAuthorizeUrlAt(AUTHORITY_URL, deps.client.clientId, request),
		connect: async (signIn) => {
			const tokens = await fetchTokens(deps, 'connect', signIn.tenantId, SIGN_IN_SCOPES, {
				grant_type: 'authorization_code',
				code: signIn.code,
				redirect_uri: signIn.redirectUri,
				code_verifier: signIn.codeVerifier
			});
			if (!tokens.ok) return toTokenFailure(tokens.failure);
			const { accessToken, refreshToken } = tokens.value;
			const me = await fetchGraph(
				deps,
				'connect',
				accessToken,
				{ method: 'GET', path: '/me', query: { $select: 'id,userType,mail,userPrincipalName' } },
				meSchema
			);
			if (!me.ok) return toAdapterFailure(me.failure);
			const organization = await fetchGraph(
				deps,
				'connect',
				accessToken,
				{ method: 'GET', path: '/organization', query: { $select: 'id' } },
				organizationSchema
			);
			if (!organization.ok) return toAdapterFailure(organization.failure);
			const { id, userType } = me.value;
			return {
				ok: true,
				value: {
					account: {
						id,
						tenantId: organization.value.id,
						type: userType === 'Guest' ? 'Guest' : 'Member',
						email: getEmail(me.value)
					},
					refreshToken
				}
			};
		},
		refreshAccess: (link, refreshToken) =>
			refreshLinkTokens(deps, ACCESS_REFRESH, link, refreshToken),
		refreshFileAccess: (link, refreshToken) =>
			refreshLinkTokens(deps, FILE_ACCESS_REFRESH, link, refreshToken),
		refreshPhotoAccess: (link, refreshToken) =>
			refreshLinkTokens(deps, PHOTO_ACCESS_REFRESH, link, refreshToken),
		refreshEditAccess: (link, refreshToken) =>
			refreshLinkTokens(deps, EDIT_ACCESS_REFRESH, link, refreshToken),
		listCapabilities: async () => ({ ok: true, value: GRAPH_CAPABILITIES }),
		resolveIdentity: async (link, email) => ({
			ok: true,
			value: makeUnverifiedIdentity(link, email)
		}),
		createChat: async (access, accountType, person) => {
			const created = await fetchGraph(
				deps,
				'createChat',
				access.accessToken,
				{ method: 'POST', path: '/chats', body: makeChatCreation(access, accountType, person) },
				createdSchema
			);
			return created.ok
				? { ok: true, value: { chatId: created.value.id } }
				: toChatCreationFailure(created.failure);
		},
		// The same POST with chatType group: "Every user who will participate in the chat, including
		// the user who initiates the create request, must be specified in this list" (Create chat,
		// updated 2025-12-03, read 2026-12-24).
		createGroupChat: async (access, accountType, people) => {
			const created = await fetchGraph(
				deps,
				'createGroupChat',
				access.accessToken,
				{
					method: 'POST',
					path: '/chats',
					body: makeGroupChatCreation(access, accountType, people)
				},
				createdSchema
			);
			return created.ok
				? { ok: true, value: { chatId: created.value.id } }
				: toGroupChatCreationFailure(created.failure);
		},
		// "If successful, this method returns a 201 Created response code and a Location header that
		// provides a URL path to the newly created member object": the answer has no body to read. The
		// member leaves visibleHistoryStartDateTime out, so that no chat history is shared, as in
		// Example 2 (Add member to a chat, updated 2025-07-23, read 2026-12-24).
		addMember: async (access, chatId, person) => {
			const added = await fetchGraph(
				deps,
				'addMember',
				access.accessToken,
				{
					method: 'POST',
					path: `/chats/${encodeURIComponent(chatId)}/members`,
					body: makePersonMember(access, person)
				},
				z.unknown()
			);
			return added.ok ? { ok: true, value: null } : toChatCreationFailure(added.failure);
		},
		// Remove member takes a membership id, which is no user id: the chat's members tell it, then
		// DELETE answers 204 No Content (Remove member from a chat, updated 2025-07-23, and List members
		// of a chat, updated 2026-06-19, read 2026-12-24).
		removeMember: async (access, chatId, user) => {
			const path = `/chats/${encodeURIComponent(chatId)}/members`;
			const members = await fetchGraphItems(
				deps,
				'removeMember',
				access.accessToken,
				{ method: 'GET', path },
				membershipSchema
			);
			if (!members.ok) return toChatCreationFailure(members.failure);
			const membershipId = findMembershipId(members.value.flatMap(toChatMembership), user);
			if (membershipId === null) return NOT_FOUND;
			const removed = await fetchGraph(
				deps,
				'removeMember',
				access.accessToken,
				{ method: 'DELETE', path: `${path}/${encodeURIComponent(membershipId)}` },
				z.unknown()
			);
			return removed.ok ? { ok: true, value: null } : toChatCreationFailure(removed.failure);
		},
		sendMessage: async (access, chatId, text) => {
			const sent = await fetchGraph(
				deps,
				'sendMessage',
				access.accessToken,
				{
					method: 'POST',
					path: `/chats/${encodeURIComponent(chatId)}/messages`,
					body: makeMessageCreation(text)
				},
				createdSchema
			);
			return sent.ok ? { ok: true, value: { id: sent.value.id } } : toSendFailure(sent.failure);
		},
		// ChatMessage.Send sends a message with hosted contents, as Send message in a chat lists it;
		// Send chatMessage's examples page lists other permissions, which run R5 settles
		// (docs/research/2026-12-06-media-both-ways.md, B.1).
		sendImage: async (access, chatId, image, caption) => {
			const sent = await fetchGraph(
				deps,
				'sendImage',
				access.accessToken,
				{
					method: 'POST',
					path: `/chats/${encodeURIComponent(chatId)}/messages`,
					body: makeImageMessageCreation(caption, image)
				},
				createdSchema
			);
			return sent.ok ? { ok: true, value: { id: sent.value.id } } : toSendFailure(sent.failure);
		},
		sendFileUrl: async (access, chatId, file, caption) => {
			const sent = await fetchGraph(
				deps,
				'sendFileUrl',
				access.accessToken,
				{
					method: 'POST',
					path: `/chats/${encodeURIComponent(chatId)}/messages`,
					body: makeFileUrlMessageCreation(caption, file)
				},
				createdSchema
			);
			return sent.ok ? { ok: true, value: { id: sent.value.id } } : toSendFailure(sent.failure);
		},
		// replyWithQuote names ChatMessage.Send as its least privileged delegated permission, and no
		// higher one (chatMessage: replyWithQuote, updated 2026-05-12, read 2026-12-07); "If
		// successful, this method returns a 201 Created response code and a new chatMessage object".
		sendReply: async (access, chatId, quotedMessageId, text) => {
			const sent = await fetchGraph(
				deps,
				'sendReply',
				access.accessToken,
				{
					method: 'POST',
					path: `/chats/${encodeURIComponent(chatId)}/messages/replyWithQuote`,
					body: makeReplyCreation(quotedMessageId, text)
				},
				createdSchema
			);
			return sent.ok ? { ok: true, value: { id: sent.value.id } } : toSendFailure(sent.failure);
		},
		setReaction: (access, chatId, messageId, reactionType) =>
			changeReaction(deps, 'setReaction', access, { chatId, messageId, reactionType }),
		unsetReaction: (access, chatId, messageId, reactionType) =>
			changeReaction(deps, 'unsetReaction', access, { chatId, messageId, reactionType }),
		// The message is read first: an edit replaces the whole of it, so that what it does not send
		// is lost with a 204 all the same, and the read gives the quote, the attachments and the
		// images' tags it sends back, and who wrote the message, which an edit of another member's
		// answers 403 with the code of a message deleted (run R18, 2026-12-25). PATCH answers "204 No
		// Content" (Update chatMessage, updated 2026-04-03, read 2026-12-25). An edit sent again leaves
		// the message with the same text: a lost answer reads as any read's.
		editMessage: async (access, chatId, messageId, text) => {
			const path = makeMessagePath(chatId, messageId);
			const read = await fetchGraph(
				deps,
				'editMessage',
				access.accessToken,
				{ method: 'GET', path },
				messageToChangeSchema
			);
			if (!read.ok) return toAdapterFailure(read.failure);
			const refusal = checkEdit(read.value, access);
			if (refusal !== null) return refusal;
			const edited = await fetchGraph(
				deps,
				'editMessage',
				access.accessToken,
				{ method: 'PATCH', path, body: makeMessageEdit(read.value, text) },
				z.unknown()
			);
			return edited.ok ? { ok: true, value: null } : toAdapterFailure(edited.failure);
		},
		// softDelete takes the account's own id in its path and no body, and answers "204 No Content"
		// (chatMessage: softDelete, updated 2025-07-23, read 2026-12-25). The message is read first,
		// for who wrote it: run R18 deleted none of another member's, and the page says nothing of who
		// may. A second deletion answered 204 too.
		deleteMessage: async (access, chatId, messageId) => {
			const path = makeMessagePath(chatId, messageId);
			const read = await fetchGraph(
				deps,
				'deleteMessage',
				access.accessToken,
				{ method: 'GET', path },
				messageToChangeSchema
			);
			if (!read.ok) return toAdapterFailure(read.failure);
			const checked = checkDeletion(read.value, access);
			if (checked === 'done') return { ok: true, value: null };
			if (checked !== null) return checked;
			const deleted = await fetchGraph(
				deps,
				'deleteMessage',
				access.accessToken,
				{
					method: 'POST',
					path: `/users/${encodeURIComponent(access.teamsUserId)}${path}/softDelete`
				},
				z.unknown()
			);
			return deleted.ok ? { ok: true, value: null } : toAdapterFailure(deleted.failure);
		},
		createSubscription: async (access, request) => {
			const created = await fetchGraph(
				deps,
				'createSubscription',
				access.accessToken,
				{
					method: 'POST',
					path: '/subscriptions',
					body: makeSubscriptionCreation(access, request)
				},
				subscriptionSchema
			);
			return created.ok ? created : toSubscriptionCreationFailure(created.failure);
		},
		renewSubscription: async (access, subscriptionId, expiresAt) =>
			toSubscriptionResult(
				await fetchGraph(
					deps,
					'renewSubscription',
					access.accessToken,
					{
						method: 'PATCH',
						path: `/subscriptions/${encodeURIComponent(subscriptionId)}`,
						body: { expirationDateTime: expiresAt.toISOString() }
					},
					subscriptionSchema
				)
			),
		deleteSubscription: async (access, subscriptionId) => {
			const deleted = await fetchGraph(
				deps,
				'deleteSubscription',
				access.accessToken,
				{ method: 'DELETE', path: `/subscriptions/${encodeURIComponent(subscriptionId)}` },
				z.unknown()
			);
			return deleted.ok ? { ok: true, value: null } : toAdapterFailure(deleted.failure);
		},
		readMessage: async (access, chatId, messageId) => {
			const message = await fetchGraph(
				deps,
				'readMessage',
				access.accessToken,
				{
					method: 'GET',
					path: `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`
				},
				messageSchema
			);
			if (!message.ok) return toAdapterFailure(message.failure);
			// What a pasted image looks like as Graph serves it to a guest account is for runs to tell
			// (docs/research/2026-12-06-media-both-ways.md, R1): an img the bridge takes for no hosted
			// content leaves the kind of its source in the logs.
			const otherImages = computeOtherImageSourceKinds(message.value.body);
			if (otherImages.length > 0) {
				deps.logger.info({ operation: 'readMessage', otherImages }, 'message shows other images');
			}
			return { ok: true, value: normalizeMessage(message.value, chatId, access) };
		},
		// Chat.Read reads a hosted content (Get chatMessageHostedContent, updated 2026-08-05, read
		// 2026-12-06: docs/research/2026-12-06-media-both-ways.md, A.2).
		readImage: async (access, chatId, messageId, imageId) => {
			const path = `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/hostedContents/${encodeURIComponent(imageId)}/$value`;
			const content = await callSpaced(imageReads, chatId, () =>
				fetchGraphContent(
					deps,
					'readImage',
					access.accessToken,
					{ method: 'GET', path },
					MAX_READ_IMAGE_BYTES
				)
			);
			return content.ok ? content : toAdapterFailure(content.failure);
		},
		// The drive item's size comes first, so that a file too large is never downloaded.
		readFile: async (access, file, maxBytes) => {
			const path = makeDriveItemPath(file);
			const item = await fetchGraph(
				deps,
				'readFile',
				access.accessToken,
				{ method: 'GET', path, query: { $select: 'size,createdBy' } },
				driveItemSchema
			);
			if (!item.ok) return toAdapterFailure(item.failure);
			if (item.value.size > maxBytes) return UNSUPPORTED;
			const content = await fetchGraphDownload(
				deps,
				'readFile',
				access.accessToken,
				{ method: 'GET', path: `${path}/content` },
				maxBytes
			);
			return content.ok
				? { ok: true, value: { ...content.value, creatorId: item.value.createdBy } }
				: toAdapterFailure(content.failure);
		},
		findFile: async (access, file) => {
			const item = await fetchGraph(
				deps,
				'findFile',
				access.accessToken,
				{ method: 'GET', path: makeDriveItemPath(file), query: { $select: 'id' } },
				foundItemSchema
			);
			return item.ok ? { ok: true, value: null } : toAdapterFailure(item.failure);
		},
		// GET /users/{id}/photo/$value answers the photo's bytes, or 404 for a user without one: "If no
		// photo exists, the operation returns 404 Not Found." (Get profilePhoto, updated 2025-11-24,
		// read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, A.1). A guest account read a
		// member's with User.ReadBasic.All, a JPEG (run R12, 2026-12-14).
		readUserPhoto: async (access, user) => {
			const content = await fetchGraphContent(
				deps,
				'readUserPhoto',
				access.accessToken,
				{ method: 'GET', path: `/users/${encodeURIComponent(user.teamsUserId)}/photo/$value` },
				MAX_READ_PHOTO_BYTES
			);
			return content.ok ? content : toAdapterFailure(content.failure);
		},
		readAccountEmail: async (access) => {
			const me = await fetchGraph(
				deps,
				'readAccountEmail',
				access.accessToken,
				{ method: 'GET', path: '/me', query: { $select: 'mail,userPrincipalName' } },
				addressSchema
			);
			return me.ok
				? { ok: true, value: { email: getEmail(me.value) } }
				: toAdapterFailure(me.failure);
		},
		listMembers: async (access, chatId) => {
			const path = `/chats/${encodeURIComponent(chatId)}`;
			const chat = await fetchGraph(
				deps,
				'listMembers',
				access.accessToken,
				{ method: 'GET', path },
				chatSchema
			);
			if (!chat.ok) return toAdapterFailure(chat.failure);
			// A meeting's chat is not one the bridge reads.
			const { chatType, topic } = chat.value;
			if (!isChatType(chatType)) return UNSUPPORTED;
			const members = await fetchGraphItems(
				deps,
				'listMembers',
				access.accessToken,
				{ method: 'GET', path: `${path}/members` },
				memberSchema
			);
			if (!members.ok) return toAdapterFailure(members.failure);
			// Without each member's user id and tenant, the bridge could not tell whether it bridges
			// the chat.
			const named = members.value.flatMap(toChatMember);
			if (named.length < members.value.length) return UNSUPPORTED;
			return { ok: true, value: { chatType, topic, members: named } };
		},
		listChatsSince: async (access, since) => {
			const chats = await fetchGraphItems(
				deps,
				'listChatsSince',
				access.accessToken,
				{
					method: 'GET',
					path: '/me/chats',
					query: {
						$expand: 'lastMessagePreview',
						$orderby: 'lastMessagePreview/createdDateTime desc',
						$top: String(PAGE_SIZE)
					}
				},
				listedChatSchema,
				{
					isPastRange: ({ lastMessageAt }) => lastMessageAt !== null && lastMessageAt <= since,
					intervalMs: PAGE_INTERVAL_MS
				}
			);
			if (!chats.ok) return toAdapterFailure(chats.failure);
			// A chat of any type is kept, a meeting's included: the catch-up then finds it unsupported
			// when it lists its members, as a notification from it does.
			const active = chats.value.flatMap(({ chatId, lastMessageAt }) =>
				lastMessageAt !== null && lastMessageAt > since ? [{ chatId, lastMessageAt }] : []
			);
			return { ok: true, value: active };
		},
		listMessagesModified: async (access, chatId, { after, before }) => {
			// Without $orderby on the filter's property, "the $filter query option is ignored", and
			// the page's example leaves the date-times unquoted (List messages in a chat, updated
			// 2025-07-23, read 2026-12-05).
			const messages = await fetchGraphItems(
				deps,
				'listMessagesModified',
				access.accessToken,
				{
					method: 'GET',
					path: `/chats/${encodeURIComponent(chatId)}/messages`,
					query: {
						$top: String(PAGE_SIZE),
						$orderby: 'lastModifiedDateTime desc',
						$filter: `lastModifiedDateTime gt ${after.toISOString()} and lastModifiedDateTime lt ${before.toISOString()}`
					}
				},
				listedMessageSchema,
				{ intervalMs: PAGE_INTERVAL_MS }
			);
			if (!messages.ok) return toAdapterFailure(messages.failure);
			return { ok: true, value: messages.value.toReversed() };
		},
		listRecentMessages: async (access, chatId, before, count) => {
			// "The createdDateTime property supports the lt operator", with $orderby on the same
			// property, which takes descending order only (List messages in a chat, updated 2025-07-23,
			// read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, A.2). The first page holds
			// the latest messages: the adapter reads no other.
			const messages = await fetchGraphItems(
				deps,
				'listRecentMessages',
				access.accessToken,
				{
					method: 'GET',
					path: `/chats/${encodeURIComponent(chatId)}/messages`,
					query: {
						$top: String(Math.min(count, PAGE_SIZE)),
						$orderby: 'createdDateTime desc',
						$filter: `createdDateTime lt ${before.toISOString()}`
					}
				},
				recentMessageSchema,
				{ isPastRange: () => true }
			);
			if (!messages.ok) return toAdapterFailure(messages.failure);
			const listed = messages.value.flatMap((message): TeamsMessage[] =>
				message === null ? [] : [normalizeMessage(message, chatId, access)]
			);
			return { ok: true, value: listed.slice(0, count) };
		},
		isHealthy: async () => {
			try {
				const response = await fetch(DISCOVERY_URL, {
					signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
				});
				return response.ok;
			} catch {
				return false;
			}
		}
	};
}

function normalizeMessage(
	message: z.output<typeof messageSchema>,
	chatId: string,
	access: LinkAccess
): TeamsMessage {
	const {
		id,
		from,
		body,
		attachments,
		reactions,
		eventDetail,
		createdDateTime,
		deletedDateTime,
		lastEditedDateTime
	} = message;
	const listedAttachments = attachments ?? [];
	// Without the tenant of a user, a message or a reaction is taken to come from the tenant the
	// link reads it in.
	const toTeamsUser = (
		user: { readonly id: string; readonly tenantId?: string | null | undefined } | null | undefined
	): TeamsUser | null =>
		user === null || user === undefined
			? null
			: { tenantId: user.tenantId ?? access.tenantId, teamsUserId: user.id };
	return {
		id,
		chatId,
		sender: toTeamsUser(from?.user),
		isSystemEvent: eventDetail !== null && eventDetail !== undefined,
		isMemberChange: isMemberChangeEventDetail(eventDetail?.['@odata.type']),
		isTopicChange: isTopicChangeEventDetail(eventDetail?.['@odata.type']),
		body,
		images: getHostedImages(body),
		files: getAttachedFiles(listedAttachments),
		unshownAttachments: computeUnshownAttachmentCount(listedAttachments),
		quotedMessageIds: getQuotedMessageIds(listedAttachments),
		reactions: (reactions ?? []).map((reaction) => ({
			reactionType: reaction.reactionType,
			user: toTeamsUser(reaction.user?.user),
			createdAt: reaction.createdDateTime
		})),
		createdAt: createdDateTime,
		deletedAt: deletedDateTime ?? null,
		editedAt: lastEditedDateTime ?? null
	};
}

// A chat's message, which a read, an edit and a deletion address.
function makeMessagePath(chatId: string, messageId: string): string {
	return `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
}

// A reaction of the link's account to a message of the chat.
interface ReactionChange {
	readonly chatId: string;
	readonly messageId: string;
	readonly reactionType: string;
}

// setReaction and unsetReaction take "the reactionType as unicode" and answer 204 No Content, under
// the permissions "Chat.ReadWrite, ChatMessage.Send" (chatMessage: setReaction and unsetReaction,
// updated 2024-11-27 and 2024-11-23, read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md,
// B.3), which run R17 checks with ChatMessage.Send alone. Setting a reaction again leaves one, and
// taking back one that is gone leaves none (INFERENCE): a call whose answer was lost may be made
// again, so its failures read as a read's do, not as a send's.
async function changeReaction(
	deps: MicrosoftDeps,
	operation: 'setReaction' | 'unsetReaction',
	access: LinkAccess,
	{ chatId, messageId, reactionType }: ReactionChange
): Promise<AdapterResult<null>> {
	const changed = await fetchGraph(
		deps,
		operation,
		access.accessToken,
		{
			method: 'POST',
			path: `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/${operation}`,
			body: { reactionType }
		},
		z.unknown()
	);
	return changed.ok ? { ok: true, value: null } : toAdapterFailure(changed.failure);
}

function toChatMember(member: z.output<typeof memberSchema>): ChatMember[] {
	const { userId, tenantId, displayName, email, roles } = member;
	if (userId === null || userId === undefined || tenantId === null || tenantId === undefined) {
		return [];
	}
	return [
		{
			tenantId,
			teamsUserId: userId,
			displayName: makeShownName(displayName ?? ''),
			email: email ?? null,
			roles: roles ?? []
		}
	];
}

function toChatMembership(member: z.output<typeof membershipSchema>): ChatMembership[] {
	return toChatMember(member).map(({ tenantId, teamsUserId }) => ({
		membershipId: member.id,
		user: { tenantId, teamsUserId }
	}));
}

function toSubscriptionResult(answer: CallResult<Subscription>): AdapterResult<Subscription> {
	return answer.ok ? answer : toAdapterFailure(answer.failure);
}
