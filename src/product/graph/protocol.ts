import {
	CHANGE_TYPES,
	type AdapterResult,
	type LinkAccess,
	type MessageBody,
	type NotificationUrls,
	type ResolvedIdentity,
	type SubscriptionRequest,
	type TeamsUserType
} from '../port.js';

// What the bridge sends Graph and how it reads Graph's statuses, which the simulator plays as Graph
// does: both adapters build their requests and map their failures here.

// The body of a message the bridge sends, as Graph receives it: plain text, which Graph gives
// back as sent (contract run against Graph, 2026-12-06).
export interface MessageCreation {
	readonly body: MessageBody;
}

export function makeMessageCreation(text: string): MessageCreation {
	return { body: { contentType: 'text', content: text } };
}

// The body of a subscription request, as Graph receives it.
export interface SubscriptionCreation extends NotificationUrls {
	readonly changeType: string;
	readonly resource: string;
	readonly expirationDateTime: string;
	readonly clientState: string;
	readonly includeResourceData: boolean;
}

// A subscription to the chat messages of the link's account, without resource data (ADR 0005).
export function makeSubscriptionCreation(
	access: LinkAccess,
	request: SubscriptionRequest
): SubscriptionCreation {
	return {
		changeType: CHANGE_TYPES.join(','),
		notificationUrl: request.notificationUrl,
		lifecycleNotificationUrl: request.lifecycleNotificationUrl,
		resource: `/users/${access.teamsUserId}/chats/getAllMessages`,
		expirationDateTime: request.expiresAt.toISOString(),
		clientState: request.clientState,
		includeResourceData: false
	};
}

// A chat member's role at its creation: "Each member must be assigned a role of owner or guest",
// and "In-tenant guest users must be assigned the guest role" (Create chat, updated 2025-12-03,
// read 2026-12-06).
export type CreationRole = 'owner' | 'guest';

export interface MemberCreation {
	readonly '@odata.type': '#microsoft.graph.aadUserConversationMember';
	readonly roles: readonly CreationRole[];
	// The user, bound by id or by user principal name, as the page's examples bind them.
	readonly 'user@odata.bind': string;
}

// The body of a 1:1 chat's creation, as Graph receives it: the link's account and the person.
export interface ChatCreation {
	readonly chatType: 'oneOnOne';
	readonly members: readonly MemberCreation[];
}

// Graph's users, which a member's binding names whatever adapter sends it.
export const GRAPH_USERS_URL = 'https://graph.microsoft.com/v1.0/users';

export function makeChatCreation(
	access: LinkAccess,
	accountType: TeamsUserType,
	person: ResolvedIdentity
): ChatCreation {
	return {
		chatType: 'oneOnOne',
		members: [
			makeMemberCreation(access.teamsUserId, computeCreationRole(accountType)),
			makeMemberCreation(person.userReference, computeCreationRole(person.type))
		]
	};
}

function computeCreationRole(type: TeamsUserType): CreationRole {
	return type === 'Guest' ? 'guest' : 'owner';
}

// The binding puts the reference between single quotes, where a quote is written twice: "if any
// parameter values also contain single quotes, they should be double escaped" (Use query
// parameters, updated 2026-03-07, read 2026-12-06), which the page shows in a $filter.
function makeMemberCreation(userReference: string, role: CreationRole): MemberCreation {
	return {
		'@odata.type': '#microsoft.graph.aadUserConversationMember',
		roles: [role],
		'user@odata.bind': `${GRAPH_USERS_URL}('${userReference.replaceAll("'", "''")}')`
	};
}

// Graph answers 404 for a subscription that expired or was deleted (feasibility study, §8.3, from
// Update subscription), and for a message it does not hold, as the contract suite checks. Any other
// failure, no answer included, is refused until #9 and #10 tell transient and broken links apart.
export function toAdapterFailure(status: number | null): AdapterResult<never> {
	return { ok: false, failure: status === 404 ? 'NOT_FOUND' : 'REFUSED' };
}

// Create chat's 403 says the account may not open that chat, which no later attempt would change,
// whether a tenant's policy or a consent withholds it: UNSUPPORTED, so that the bridge bot advises
// to start the chat from Teams (#39). No run has met one yet, nor shown which status Graph gives
// for a user principal name that names no one: until then, only a 404 is not found.
export function toChatCreationFailure(status: number | null): AdapterResult<never> {
	return status === 403 ? { ok: false, failure: 'UNSUPPORTED' } : toAdapterFailure(status);
}
