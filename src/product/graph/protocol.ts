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

// How a call to Microsoft failed: an answer with a status other than a success, and the wait its
// Retry-After header asked for; an answer the bridge did not expect; or none, for a request that
// never left the bridge or one whose answer did not come.
export type CallFailure =
	| { readonly kind: 'answered'; readonly status: number; readonly retryAfterMs: number | null }
	| { readonly kind: 'unexpected' }
	| { readonly kind: 'unsent' }
	| { readonly kind: 'unanswered' };

export type CallResult<T> =
	{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CallFailure };

// Graph answers 404 for a subscription that expired or was deleted (feasibility study, §8.3, from
// Update subscription), and for a message it does not hold, as the contract suite checks. A request
// it throttles gets "429 Too Many Requests and the requests fail", to be tried again after "the
// number of seconds specified in the Retry-After header" (Throttling, updated 2025-08-06, read
// 2026-12-07); a 503's "request after a delay, the length of which can be specified in a
// Retry-After header" (Microsoft Graph error responses, updated 2025-08-06, read 2026-12-07). Any
// failure of Microsoft's, or no answer, leaves the operation to a later attempt; an unexpected
// answer, like any other status, would come again.
export function toAdapterFailure(failure: CallFailure): AdapterResult<never> {
	if (failure.kind === 'unsent' || failure.kind === 'unanswered') {
		return { ok: false, failure: 'TRANSIENT' };
	}
	if (failure.kind === 'unexpected') return { ok: false, failure: 'REFUSED' };
	const { status, retryAfterMs } = failure;
	const wait = retryAfterMs === null ? {} : { retryAfterMs };
	if (status === 429) return { ok: false, failure: 'RATE_LIMITED', ...wait };
	if (status >= 500) return { ok: false, failure: 'TRANSIENT', ...wait };
	return { ok: false, failure: status === 404 ? 'NOT_FOUND' : 'REFUSED' };
}

// A message sent twice shows twice in the chat: a send that Microsoft failed, or whose answer did
// not come or was unexpected, may have reached it, and is not made again (#9). A throttled send,
// or one that never left the bridge, took no effect.
export function toSendFailure(failure: CallFailure): AdapterResult<never> {
	const mayHaveReached =
		failure.kind === 'unanswered' ||
		failure.kind === 'unexpected' ||
		(failure.kind === 'answered' && failure.status >= 500);
	return mayHaveReached ? { ok: false, failure: 'UNKNOWN' } : toAdapterFailure(failure);
}

// Create chat's 403 says the account may not open that chat, which no later attempt would change,
// whether a tenant's policy or a consent withholds it: UNSUPPORTED, so that the bridge bot advises
// to start the chat from Teams (#39); no run has met one yet. Graph answers 404 for a user
// principal name that names no one (contract run against Graph, 2026-12-07). Creating a 1:1 again
// gives the same chat (feasibility study, §8.4, E3, and the same run), so a creation may be made
// again.
export function toChatCreationFailure(failure: CallFailure): AdapterResult<never> {
	return failure.kind === 'answered' && failure.status === 403
		? { ok: false, failure: 'UNSUPPORTED' }
		: toAdapterFailure(failure);
}
