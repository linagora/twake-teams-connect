import { z } from 'zod';

import type {
	CallingOperation,
	EntraRole,
	ScriptedFault,
	SetupCall
} from '../../src/product/simulator/microsoft.js';

// The simulator's control surface, as tests play Microsoft: tenants' accounts, health, the tokens
// it issued, Graph's subscriptions with their notifications and lifecycle events, Teams chats with
// their messages, and the faults calls meet on their way.

export type TeamsUserType = 'Member' | 'Guest';

export type LifecycleEvent = 'reauthorizationRequired' | 'subscriptionRemoved';

export type ChatType = 'oneOnOne' | 'group';

// An image a member pastes in a message, which the simulator hosts. Without an id, the simulator
// makes one up; one it cannot read gets Graph's 400.
export interface PastedImage {
	readonly id?: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly width?: number;
	readonly height?: number;
	readonly readable?: boolean;
}

// A file a member attaches to a message, which the simulator keeps in their OneDrive, or elsewhere,
// with who made it and who opens it there.
export interface AttachedFile {
	readonly name: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly elsewhere?: { readonly creatorId: string | null; readonly readerIds: readonly string[] };
}

const issuedTokens = z.object({ tokens: z.array(z.string()) });
const addedUser = z.object({ id: z.string() });
const externalUserState = z.object({
	externalUserState: z.enum(['PendingAcceptance', 'Accepted']).nullable()
});
const consentState = z.object({ consented: z.boolean() });
const heldApplications = z.object({
	applications: z.array(
		z.object({
			id: z.string(),
			appId: z.string(),
			displayName: z.string(),
			assignmentRequired: z.boolean(),
			tags: z.array(z.string()),
			assignedAccountIds: z.array(z.string()),
			grants: z.array(
				z.object({
					consentType: z.enum(['AllPrincipals', 'Principal']),
					principalId: z.string().nullable(),
					resource: z.string().nullable(),
					scope: z.string()
				})
			)
		})
	)
});

// An enterprise application a tenant holds, with the delegated permission grants it is the client of
// and the accounts assigned to it.
export type HeldApplication = z.infer<typeof heldApplications>['applications'][number];

const heldInvitations = z.object({
	invitations: z.array(
		z.object({
			id: z.string(),
			invitedUserId: z.string(),
			address: z.string(),
			displayName: z.string().nullable(),
			sendInvitationMessage: z.boolean(),
			redirectUrl: z.string(),
			status: z.enum(['PendingAcceptance', 'Completed'])
		})
	)
});

// An invitation of a guest account that a session made in a tenant.
export type HeldInvitation = z.infer<typeof heldInvitations>['invitations'][number];

const heldAccounts = z.object({
	accounts: z.array(
		z.object({
			id: z.string(),
			address: z.string(),
			type: z.enum(['Member', 'Guest']),
			isDeleted: z.boolean()
		})
	)
});

// An account of a tenant, and whether a tenant admin, or a session, deleted it.
export type HeldAccount = z.infer<typeof heldAccounts>['accounts'][number];

// What makes a tenant's settings refuse every invitation: a setting that Microsoft's pages name, or a
// refusal that its message attributes to none.
export type InvitationBlock =
	'guest invite settings' | 'cross-tenant access settings' | 'unrecognized';

const subscription = z.object({
	id: z.string(),
	tenantId: z.string(),
	userId: z.string(),
	resource: z.string(),
	changeType: z.string(),
	includeResourceData: z.boolean(),
	notificationUrl: z.string(),
	lifecycleNotificationUrl: z.string(),
	clientState: z.string(),
	expirationDateTime: z.string(),
	renewals: z.number(),
	validations: z.number(),
	accessTokenCount: z.number()
});
const subscriptions = z.object({ subscriptions: z.array(subscription) });

export type SimulatedSubscription = z.infer<typeof subscription>;

const delivery = z.object({ status: z.number().nullable(), durationMs: z.number() });

export type Delivery = z.infer<typeof delivery>;

const postedMessage = z.object({ messageId: z.string(), deliveries: z.array(delivery) });

// A message the simulator posted, and how each subscription's notification of it went.
export type PostedMessage = z.infer<typeof postedMessage>;

const createdChat = postedMessage.extend({ id: z.string() });

// A chat the simulator created; its messageId is the system event of its creation.
export type CreatedChat = z.infer<typeof createdChat>;

const chatMessage = z.object({
	id: z.string(),
	fromId: z.string().nullable(),
	body: z.object({ contentType: z.enum(['html', 'text']), content: z.string() }),
	images: z.array(z.object({ contentType: z.string(), base64: z.string() })),
	quotedMessageIds: z.array(z.string()),
	reactions: z.array(z.object({ reactionType: z.string(), fromId: z.string() })),
	isSystemEvent: z.boolean(),
	createdDateTime: z.iso.datetime()
});
const chatMessages = z.object({ messages: z.array(chatMessage) });

// A chat's message as the simulator holds it: system events have no writer.
export type ChatMessage = z.infer<typeof chatMessage>;

// When a message was deleted, and when it was last edited, which the other reads of a message leave
// out, so that the tests that compare a whole message are left as they were.
const messageTimes = z.object({
	id: z.string(),
	deletedDateTime: z.iso.datetime().nullable(),
	lastEditedDateTime: z.iso.datetime().nullable()
});
const messageTimeList = z.object({ messages: z.array(messageTimes) });

export type MessageTimes = Omit<z.infer<typeof messageTimes>, 'id'>;

const listedChat = z.object({
	id: z.string(),
	chatType: z.enum(['oneOnOne', 'group']),
	memberIds: z.array(z.string()),
	topic: z.string().nullable(),
	guestIds: z.array(z.string())
});
const listedChats = z.object({ chats: z.array(listedChat) });

// A chat the simulator holds, with its members' ids, its topic, and the ids of those who hold the
// role guest in it.
export type ListedChat = z.infer<typeof listedChat>;

const repeated = z.object({ deliveries: z.array(delivery) });
const read = z.object({
	operation: z.enum([
		'readMessage',
		'readImage',
		'readFile',
		'readUserPhoto',
		'listMembers',
		'listChatsSince',
		'listMessagesModified',
		'listRecentMessages'
	]),
	chatId: z.string().nullable(),
	messageId: z.string().nullable()
});
const reads = z.object({ reads: z.array(read) });
const accountRead = read.extend({ accountId: z.string().nullable() });
const accountReads = z.object({ reads: z.array(accountRead) });

// A read the bridge made at Graph, under the port's operation that made it. Listing the link's
// chats names no chat.
export type GraphRead = z.infer<typeof read>;

// A read with the Teams account whose access token made it, which tells the link it went through.
export type AccountRead = z.infer<typeof accountRead>;

export class SimulatorControl {
	readonly #url: string;

	constructor(url: string) {
		this.#url = url;
	}

	// Adds an account and returns its Teams user id. Without a display name, the account gets the
	// local part of its address. An administrator may consent for their tenant.
	async addUser(
		tenantId: string,
		email: string,
		type: TeamsUserType,
		lacks: readonly string[] = [],
		displayName: string | null = null,
		isAdmin = false,
		roles: readonly EntraRole[] | null = null
	): Promise<string> {
		const response = await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/users`,
			{
				email,
				type,
				lacks,
				isAdmin,
				...(displayName === null ? {} : { displayName }),
				...(roles === null ? {} : { roles })
			}
		);
		return addedUser.parse(await response.json()).id;
	}

	// A tenant admin gives an account other Entra roles, or takes them away: its next sign-in has them.
	async setRoles(userId: string, roles: readonly EntraRole[]): Promise<void> {
		await this.#send('POST', `/_control/users/${encodeURIComponent(userId)}/roles`, { roles });
	}

	// A tenant admin takes an account's Teams licence away, or gives it back.
	async setTeamsLicence(userId: string, licensed: boolean): Promise<void> {
		await this.#send('PUT', `/_control/users/${encodeURIComponent(userId)}/teams-licence`, {
			licensed
		});
	}

	// A tenant admin gives an account another address: the account stays the same.
	async setEmail(userId: string, email: string): Promise<void> {
		await this.#send('PUT', `/_control/users/${encodeURIComponent(userId)}/email`, { email });
	}

	// Adds a guest account whose invitation is pending, as one a tenant admin invited: its person's
	// sign-in at the bridge's app accepts the invitation. Returns its Teams user id.
	async addPendingGuest(
		tenantId: string,
		email: string,
		displayName: string | null = null
	): Promise<string> {
		const response = await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/users`,
			{
				email,
				type: 'Guest',
				invitationPending: true,
				...(displayName === null ? {} : { displayName })
			}
		);
		return addedUser.parse(await response.json()).id;
	}

	// How the account's invitation stands: `PendingAcceptance` until its person signs in, then
	// `Accepted`, and none for a member, whom nobody invited.
	async fetchExternalUserState(userId: string): Promise<'PendingAcceptance' | 'Accepted' | null> {
		const response = await fetch(`${this.#url}/_control/users/${encodeURIComponent(userId)}`);
		if (!response.ok) throw new Error(`Reading the account failed with ${response.status}`);
		return externalUserState.parse(await response.json()).externalUserState;
	}

	// Microsoft plays one more tenant, with the verified domains its organization lists.
	async addTenant(id: string, name: string, verifiedDomains: readonly string[]): Promise<void> {
		await this.#send('POST', '/_control/tenants', { id, name, verifiedDomains });
	}

	// The app registration lists one more redirect URI.
	async registerRedirectUri(uri: string): Promise<void> {
		await this.#send('POST', '/_control/redirect-uris', { uri });
	}

	// Whether the tenant's administrator consented to the app's permissions.
	async hasConsented(tenantId: string): Promise<boolean> {
		const response = await fetch(
			`${this.#url}/_control/tenants/${encodeURIComponent(tenantId)}/consent`
		);
		if (!response.ok) throw new Error(`Reading the consent failed with ${response.status}`);
		return consentState.parse(await response.json()).consented;
	}

	// The next call of a tenant setup is refused with the status, as Microsoft refuses one for a role
	// or a setting of the tenant, or fails: the call that follows the given number of calls that go
	// through, none by default.
	async scriptSetupFault(call: SetupCall, status: number, passes = 0): Promise<void> {
		await this.#send('POST', '/_control/setup-faults', { call, status, passes });
	}

	// Accounts of the tenant consent to the app each for themselves alone, which gives the app a grant
	// for each.
	async consentIndividually(tenantId: string, appId: string, count: number): Promise<void> {
		await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/individual-grants`,
			{ appId, count }
		);
	}

	// A tenant admin gives an app permissions of Graph for every account of the tenant by hand, in the Entra
	// admin center, which adds them to the grant the app holds for every account, or makes it.
	async grantToAllByHand(
		tenantId: string,
		appId: string,
		scopes: readonly string[]
	): Promise<void> {
		await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/all-accounts-grants`,
			{ appId, scopes }
		);
	}

	// A tenant admin takes permissions back from the grant, by hand: Revoke permission.
	async revokeFromAllByHand(
		tenantId: string,
		appId: string,
		scopes: readonly string[]
	): Promise<void> {
		await this.#send(
			'DELETE',
			`/_control/tenants/${encodeURIComponent(tenantId)}/all-accounts-grants`,
			{ appId, scopes }
		);
	}

	// The next call of a tenant setup is not answered until `releaseSetupCalls`: the setup stands at
	// that step. The call that waits is the one after the given number of calls that go through, none by
	// default.
	async holdSetupCall(call: SetupCall, passes = 0): Promise<void> {
		await this.#send('POST', '/_control/setup-holds', { call, passes });
	}

	async releaseSetupCalls(): Promise<void> {
		await this.#send('POST', '/_control/setup-holds/release', {});
	}

	// A tenant admin who assigned an account to an app by hand, in the Entra admin center.
	async assignByHand(tenantId: string, appId: string, userId: string): Promise<void> {
		await this.#send('POST', `/_control/tenants/${encodeURIComponent(tenantId)}/assignments`, {
			appId,
			userId
		});
	}

	// A tenant admin who has an app require assignment, or not, by hand.
	async requireAssignmentByHand(
		tenantId: string,
		appId: string,
		isRequired: boolean
	): Promise<void> {
		await this.#send(
			'POST',
			`/_control/tenants/${encodeURIComponent(tenantId)}/assignment-required`,
			{ appId, isRequired }
		);
	}

	// What the tenant holds of the apps that act in it: their enterprise applications, with their
	// grants, Microsoft Graph's own included.
	async listApplications(tenantId: string): Promise<readonly HeldApplication[]> {
		const response = await fetch(
			`${this.#url}/_control/tenants/${encodeURIComponent(tenantId)}/applications`
		);
		if (!response.ok) throw new Error(`Reading the applications failed with ${response.status}`);
		return heldApplications.parse(await response.json()).applications;
	}

	// The accounts of the tenant, the deleted ones among them, in the order they were made.
	async listAccounts(tenantId: string): Promise<readonly HeldAccount[]> {
		const response = await fetch(
			`${this.#url}/_control/tenants/${encodeURIComponent(tenantId)}/accounts`
		);
		if (!response.ok) throw new Error(`Reading the accounts failed with ${response.status}`);
		return heldAccounts.parse(await response.json()).accounts;
	}

	// The invitations of guest accounts that sessions made in the tenant, in order.
	async listInvitations(tenantId: string): Promise<readonly HeldInvitation[]> {
		const response = await fetch(
			`${this.#url}/_control/tenants/${encodeURIComponent(tenantId)}/invitations`
		);
		if (!response.ok) throw new Error(`Reading the invitations failed with ${response.status}`);
		return heldInvitations.parse(await response.json()).invitations;
	}

	// The tenant's settings refuse every invitation as the block says, or no longer do.
	async blockInvitations(tenantId: string, blockedBy: InvitationBlock | null): Promise<void> {
		await this.#send('POST', `/_control/tenants/${encodeURIComponent(tenantId)}/invitation-block`, {
			blockedBy
		});
	}

	// An account of the tenant carries one more address, which the lookups by its mail and its user
	// principal name do not find, as a guest account may carry one in `otherMails`.
	async addAlias(tenantId: string, userId: string, address: string): Promise<void> {
		await this.#send('POST', `/_control/tenants/${encodeURIComponent(tenantId)}/aliases`, {
			userId,
			address
		});
	}

	// How long after its invitation a guest account stays unseen by the assignments of an app.
	async setGuestVisibleAfter(milliseconds: number): Promise<void> {
		await this.#send('POST', '/_control/guest-visible-after', { milliseconds });
	}

	// The first member creates the chat, which notifies the system event of its creation. A group
	// chat may have a topic; a chat created days before is dated then.
	async createChat(
		chatType: ChatType,
		memberIds: readonly string[],
		topic: string | null = null,
		createdAt: Date | null = null
	): Promise<CreatedChat> {
		const response = await this.#send('POST', '/_control/chats', {
			chatType,
			members: memberIds,
			topic,
			createdAt: createdAt?.toISOString() ?? null
		});
		return createdChat.parse(await response.json());
	}

	// A member wrote in the chat days before, as a test may need before it links another member.
	async postMessageAt(
		chatId: string,
		fromId: string,
		html: string,
		createdAt: Date
	): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/messages`,
			{ from: fromId, content: html, createdAt: createdAt.toISOString() }
		);
		return postedMessage.parse(await response.json());
	}

	// A member writes in the chat, in HTML as the Teams client does, pastes the images after it and
	// attaches the files to it.
	async postMessage(
		chatId: string,
		fromId: string,
		html: string,
		images: readonly PastedImage[] = [],
		files: readonly AttachedFile[] = [],
		cards = 0
	): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/messages`,
			{
				from: fromId,
				content: html,
				images: images.map(({ bytes, ...image }) => ({
					...image,
					base64: Buffer.from(bytes).toString('base64')
				})),
				files: files.map(({ bytes, ...file }) => ({
					...file,
					base64: Buffer.from(bytes).toString('base64')
				})),
				cards
			}
		);
		return postedMessage.parse(await response.json());
	}

	// The tenant admin consents to the bridge reading files, or takes the consent back.
	async setFileConsent(tenantId: string, granted: boolean): Promise<void> {
		await this.#send('PUT', `/_control/tenants/${encodeURIComponent(tenantId)}/file-consent`, {
			granted
		});
	}

	// The tenant admin consents to the bridge reading profile photos, or takes the consent back.
	async setPhotoConsent(tenantId: string, granted: boolean): Promise<void> {
		await this.#send('PUT', `/_control/tenants/${encodeURIComponent(tenantId)}/photo-consent`, {
			granted
		});
	}

	// The tenant admin consents to the bridge editing and deleting its accounts' messages, or takes
	// the consent back.
	async setEditConsent(tenantId: string, granted: boolean): Promise<void> {
		await this.#send('PUT', `/_control/tenants/${encodeURIComponent(tenantId)}/edit-consent`, {
			granted
		});
	}

	// The user is given a profile photo, in place of the one they had.
	async setPhoto(userId: string, bytes: Uint8Array, contentType: string): Promise<void> {
		await this.#send('PUT', `/_control/users/${encodeURIComponent(userId)}/photo`, {
			contentType,
			base64: Buffer.from(bytes).toString('base64')
		});
	}

	// The user removes their profile photo.
	async removePhoto(userId: string): Promise<void> {
		await this.#send('DELETE', `/_control/users/${encodeURIComponent(userId)}/photo`, {});
	}

	// A member replies in the chat with a quote of each of the messages, as the Teams client does,
	// and pastes the images after its text.
	async postReply(
		chatId: string,
		fromId: string,
		quotedMessageIds: readonly string[],
		html: string,
		images: readonly PastedImage[] = []
	): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/messages`,
			{
				from: fromId,
				content: html,
				images: images.map(({ bytes, ...image }) => ({
					...image,
					base64: Buffer.from(bytes).toString('base64')
				})),
				quotedMessageIds
			}
		);
		return postedMessage.parse(await response.json());
	}

	// The writer changes the message, as Teams did when a pasted image came after its message: Graph
	// notifies it again, as updated.
	async updateMessage(
		chatId: string,
		messageId: string,
		html: string,
		images: readonly PastedImage[] = [],
		files: readonly AttachedFile[] = []
	): Promise<PostedMessage> {
		const response = await this.#send(
			'PATCH',
			`/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`,
			{
				content: html,
				images: images.map(({ bytes, ...image }) => ({
					...image,
					base64: Buffer.from(bytes).toString('base64')
				})),
				files: files.map(({ bytes, ...file }) => ({
					...file,
					base64: Buffer.from(bytes).toString('base64')
				}))
			}
		);
		return postedMessage.parse(await response.json());
	}

	// The writer deletes the message: the simulator notifies it, deleted, as Graph did in run R16.
	async deleteMessage(chatId: string, messageId: string): Promise<PostedMessage> {
		const path = makeDeletionPath(chatId, messageId);
		const response = await fetch(`${this.#url}${path}`, { method: 'POST' });
		if (response.status !== 201) throw new Error(`POST ${path} answered ${response.status}`);
		return postedMessage.parse(await response.json());
	}

	// The writer undoes the deletion: the simulator serves the message whole again, a hypothesis, and
	// notifies it, updated, as Graph did in run R16.
	async undoMessageDeletion(chatId: string, messageId: string): Promise<PostedMessage> {
		const path = makeDeletionPath(chatId, messageId);
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`DELETE ${path} answered ${response.status}`);
		return postedMessage.parse(await response.json());
	}

	// A retention rule erases the message: the simulator serves and lists it no more, and notifies it,
	// deleted, a hypothesis (#574).
	async eraseMessage(chatId: string, messageId: string): Promise<PostedMessage> {
		const path = `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`DELETE ${path} answered ${response.status}`);
		return postedMessage.parse(await response.json());
	}

	// The writer edits the message's text: the simulator sets when it was edited and notifies it,
	// updated, as the research note infers Graph does.
	async editMessage(chatId: string, messageId: string, html: string): Promise<PostedMessage> {
		const path = `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/edits`;
		const response = await this.#send('POST', path, { html });
		return postedMessage.parse(await response.json());
	}

	// Another application edits the message through Graph, as the bridge does: the new text around
	// the quote, the attachments and the images' tags of the message as it read them, which gives each
	// image another id. The simulator notifies it, updated.
	async patchMessage(chatId: string, messageId: string, text: string): Promise<PostedMessage> {
		const path = `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/patches`;
		const response = await this.#send('POST', path, { text });
		return postedMessage.parse(await response.json());
	}

	// A member reacts to a message of the chat, as the Teams client does: the simulator notifies it,
	// updated, as the research note infers Graph does.
	async addReaction(
		chatId: string,
		messageId: string,
		fromId: string,
		reactionType: string
	): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/reactions`,
			{ from: fromId, reactionType }
		);
		return postedMessage.parse(await response.json());
	}

	// The member takes the reaction back: the simulator notifies the message, updated.
	async removeReaction(
		chatId: string,
		messageId: string,
		fromId: string,
		reactionType: string
	): Promise<PostedMessage> {
		const [chat, message, from, type] = [chatId, messageId, fromId, reactionType].map((part) =>
			encodeURIComponent(part)
		);
		const path = `/_control/chats/${chat}/messages/${message}/reactions/${from}/${type}`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`Removing the reaction failed with ${response.status}`);
		return postedMessage.parse(await response.json());
	}

	// A read of the message lists its reactions as they are now, until released: a read that comes
	// just after a reaction was set, which Teams may not list yet.
	async holdReactionsListing(chatId: string, messageId: string): Promise<void> {
		await this.#send('PUT', makeListingPath(chatId, messageId), { held: true });
	}

	async releaseReactionsListing(chatId: string, messageId: string): Promise<void> {
		await this.#send('PUT', makeListingPath(chatId, messageId), { held: false });
	}

	async postSystemEvent(chatId: string, eventDetail: string): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/events`,
			{ eventDetail }
		);
		return postedMessage.parse(await response.json());
	}

	// Adds members to a group chat or removes them, as someone in Teams does, which posts and
	// notifies a system event.
	async changeMembers(
		chatId: string,
		change: { readonly added?: readonly string[]; readonly removed?: readonly string[] }
	): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/members`,
			change
		);
		return postedMessage.parse(await response.json());
	}

	// Gives a group chat the topic, or takes it away for null, as someone in Teams does, which posts
	// and notifies a system event.
	async changeTopic(chatId: string, topic: string | null): Promise<PostedMessage> {
		const response = await this.#send(
			'POST',
			`/_control/chats/${encodeURIComponent(chatId)}/topic`,
			{ topic }
		);
		return postedMessage.parse(await response.json());
	}

	// The chat's messages, oldest first, system events included.
	async listMessages(chatId: string): Promise<ChatMessage[]> {
		const response = await fetch(
			`${this.#url}/_control/chats/${encodeURIComponent(chatId)}/messages`
		);
		if (!response.ok) throw new Error(`Listing the chat's messages failed with ${response.status}`);
		return chatMessages.parse(await response.json()).messages;
	}

	// When each of the chat's messages was deleted and last edited, or null, by the message's id.
	async listMessageTimes(chatId: string): Promise<Map<string, MessageTimes>> {
		const response = await fetch(
			`${this.#url}/_control/chats/${encodeURIComponent(chatId)}/messages`
		);
		if (!response.ok) throw new Error(`Listing the chat's messages failed with ${response.status}`);
		const { messages } = messageTimeList.parse(await response.json());
		return new Map(messages.map(({ id, ...times }) => [id, times]));
	}

	// The chats the user is a member of, such as one the bridge created.
	async listChatsOf(userId: string): Promise<ListedChat[]> {
		const response = await fetch(`${this.#url}/_control/users/${encodeURIComponent(userId)}/chats`);
		if (!response.ok) throw new Error(`Listing the user's chats failed with ${response.status}`);
		return listedChats.parse(await response.json()).chats;
	}

	// Notifies the message again, as Graph does when a notification went unanswered.
	async repeatNotification(chatId: string, messageId: string): Promise<Delivery[]> {
		const path = `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/notifications`;
		const response = await this.#send('POST', path, {});
		return repeated.parse(await response.json()).deliveries;
	}

	// Every read the bridge made at Graph, in order.
	async listReads(): Promise<GraphRead[]> {
		const response = await fetch(`${this.#url}/_control/reads`);
		return reads.parse(await response.json()).reads;
	}

	// The same reads, each with the account it was made as.
	async listAccountReads(): Promise<AccountRead[]> {
		const response = await fetch(`${this.#url}/_control/reads`);
		return accountReads.parse(await response.json()).reads;
	}

	async setHealthy(healthy: boolean): Promise<void> {
		await this.#send('PUT', '/_control/health', { healthy });
	}

	// Microsoft rejects the bridge's own client credentials, as when its secret expired, or takes
	// them again.
	async setClientRejected(rejected: boolean): Promise<void> {
		await this.#send('PUT', '/_control/client-rejected', { rejected });
	}

	// The certificate Microsoft knows for the bridge's app registration, as when its tenant admin
	// replaced it: an assertion signed with another key is refused.
	async setClientCertificate(certificatePem: string): Promise<void> {
		await this.#send('PUT', '/_control/client-certificate', { certificate: certificatePem });
	}

	// How long Microsoft takes to answer the bridge's calls.
	async setDelay(ms: number): Promise<void> {
		await this.#send('PUT', '/_control/delay', { ms });
	}

	// The next change notifications of messages, one per subscription they go to, are lost, as ones
	// Graph never sends.
	async dropNextNotifications(count: number): Promise<void> {
		await this.#send('PUT', '/_control/notifications/drops', { count });
	}

	// The next change notifications of messages, one per subscription they go to, wait for
	// releaseHeldNotifications, as ones Graph sends late.
	async holdNextNotifications(count: number): Promise<void> {
		await this.#send('PUT', '/_control/notifications/holds', { count });
	}

	async releaseHeldNotifications(): Promise<Delivery[]> {
		const response = await this.#send('POST', '/_control/notifications/release', {});
		return repeated.parse(await response.json()).deliveries;
	}

	// The faults the next calls of an operation meet on their way to Microsoft, one per call.
	async scriptFaults(operation: CallingOperation, faults: readonly ScriptedFault[]): Promise<void> {
		await this.#send('POST', '/_control/faults', { operation, faults });
	}

	// The account's refresh tokens no longer serve, as when its sessions are revoked.
	async revokeRefreshTokens(userId: string): Promise<void> {
		const path = `/_control/users/${encodeURIComponent(userId)}/refresh-tokens`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (response.status !== 204) throw new Error(`DELETE ${path} answered ${response.status}`);
	}

	async deleteAccount(userId: string): Promise<void> {
		const path = `/_control/users/${encodeURIComponent(userId)}`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (response.status !== 204) throw new Error(`DELETE ${path} answered ${response.status}`);
	}

	// Drops the faults no call met, so that none befalls a later test.
	async clearFaults(): Promise<void> {
		const response = await fetch(`${this.#url}/_control/faults`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`DELETE /_control/faults answered ${response.status}`);
	}

	async listIssuedTokens(): Promise<string[]> {
		const response = await fetch(`${this.#url}/_control/tokens`);
		return issuedTokens.parse(await response.json()).tokens;
	}

	async listSubscriptions(): Promise<SimulatedSubscription[]> {
		const response = await fetch(`${this.#url}/_control/subscriptions`);
		return subscriptions.parse(await response.json()).subscriptions;
	}

	// Posts a change notification for a new message, with another client state if given.
	async notify(subscriptionId: string, clientState: string | null = null): Promise<Delivery> {
		const response = await this.#send(
			'POST',
			`/_control/subscriptions/${encodeURIComponent(subscriptionId)}/notifications`,
			{ clientState }
		);
		return delivery.parse(await response.json());
	}

	async sendLifecycleEvent(subscriptionId: string, event: LifecycleEvent): Promise<Delivery> {
		const response = await this.#send(
			'POST',
			`/_control/subscriptions/${encodeURIComponent(subscriptionId)}/lifecycle`,
			{ event }
		);
		return delivery.parse(await response.json());
	}

	// Drops the subscription without telling the bridge: its next renewal gets 404.
	async forgetSubscription(subscriptionId: string): Promise<void> {
		const path = `/_control/subscriptions/${encodeURIComponent(subscriptionId)}`;
		const response = await fetch(`${this.#url}${path}`, { method: 'DELETE' });
		if (!response.ok) throw new Error(`DELETE ${path} answered ${response.status}`);
	}

	async #send(method: string, path: string, body: object): Promise<Response> {
		const response = await fetch(`${this.#url}${path}`, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
		return response;
	}
}

function makeListingPath(chatId: string, messageId: string): string {
	return `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/reactions-listing`;
}

function makeDeletionPath(chatId: string, messageId: string): string {
	return `/_control/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/deletion`;
}
