import {
	CHANGE_TYPES,
	type AdapterResult,
	type LinkAccess,
	type MessageBody,
	type NotificationUrls,
	type SubscriptionRequest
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

// Graph answers 404 for a subscription that expired or was deleted (feasibility study, §8.3, from
// Update subscription), and for a message it does not hold, as the contract suite checks. Any other
// failure, no answer included, is refused until #9 and #10 tell transient and broken links apart.
export function toAdapterFailure(status: number | null): AdapterResult<never> {
	return { ok: false, failure: status === 404 ? 'NOT_FOUND' : 'REFUSED' };
}
