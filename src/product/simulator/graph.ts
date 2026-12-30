import { randomBytes, randomUUID } from 'node:crypto';

import type { SubscriptionCreation } from '../graph/protocol.js';
import type { ChangeType, LifecycleEvent, NotificationUrls } from '../port.js';
import type { SimulatedMicrosoft } from './microsoft.js';
import { replaceEntries, replaceItems } from './replace.js';

// Microsoft's limits for a Teams chatMessage subscription: an expiry under 45 minutes is raised
// to 45 minutes, and one beyond three days is refused (feasibility study, §4.4).
const MIN_SUBSCRIPTION_MS = 45 * 60_000;
const MAX_SUBSCRIPTION_MS = 3 * 24 * 60 * 60_000;
// Graph waits 10 seconds for the answer to a validation request, and 3 seconds for the answer to a
// notification, after which it counts the notification as failed (feasibility study, §4.4).
const VALIDATION_TIMEOUT_MS = 10_000;
const DELIVERY_TIMEOUT_MS = 3_000;

export interface SimulatedSubscription extends SubscriptionCreation {
	readonly id: string;
	readonly tenantId: string;
	readonly userId: string;
	readonly renewals: number;
	readonly validations: number;
	// The access tokens that created and renewed it.
	readonly accessTokens: readonly string[];
}

// Graph's answer: its status, with the subscription when it has one.
export type GraphAnswer<T> =
	| { readonly status: 200 | 201 | 204; readonly value: T }
	| { readonly status: 400 | 401 | 403 | 404 | 429 };

export interface Delivery {
	// The bridge's status, or null when it did not answer in time.
	readonly status: number | null;
	readonly durationMs: number;
}

// A change notification of a message, to the subscription it was meant for when Graph made it,
// which Graph may send late.
export interface MessageNotification {
	readonly subscription: SimulatedSubscription;
	readonly chatId: string;
	readonly messageId: string;
	readonly changeType: ChangeType;
}

// What Graph holds, which outlasts the bridge's process when the simulator keeps a state file.
export interface GraphState {
	readonly subscriptions: ReadonlyMap<string, SimulatedSubscription>;
	readonly validationTokens: readonly string[];
	readonly held: readonly MessageNotification[];
}

// Graph's change notification subscriptions as the simulator plays them, in memory: it validates
// both URLs at creation and at each renewal, and posts notifications and lifecycle events to them.
export class SimulatedGraph {
	readonly #microsoft: SimulatedMicrosoft;
	readonly #subscriptions = new Map<string, SimulatedSubscription>();
	readonly #validationTokens: string[] = [];
	#dropsLeft = 0;
	#holdsLeft = 0;
	readonly #held: MessageNotification[] = [];

	constructor(microsoft: SimulatedMicrosoft) {
		this.#microsoft = microsoft;
	}

	// POST /subscriptions, for a user's own chat messages, once both URLs pass validation.
	async createSubscription(
		accessToken: string,
		creation: SubscriptionCreation
	): Promise<GraphAnswer<SimulatedSubscription>> {
		await this.#microsoft.waitToAnswer();
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const { user } = caller;
		if (creation.resource !== `/users/${user.id}/chats/getAllMessages`) return { status: 403 };
		const expiry = this.#acceptExpiry(creation.expirationDateTime);
		if (expiry === null || creation.includeResourceData) return { status: 400 };
		if (!(await this.#areValidated(creation))) return { status: 400 };
		const subscription = {
			...creation,
			id: randomUUID(),
			tenantId: user.tenantId,
			userId: user.id,
			expirationDateTime: expiry,
			renewals: 0,
			validations: 2,
			accessTokens: [accessToken]
		};
		this.#subscriptions.set(subscription.id, subscription);
		return { status: 201, value: subscription };
	}

	// PATCH /subscriptions/{id}: a new expiry, once both URLs pass validation again.
	async renewSubscription(
		accessToken: string,
		subscriptionId: string,
		expirationDateTime: string
	): Promise<GraphAnswer<SimulatedSubscription>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findOwnSubscription(accessToken, subscriptionId);
		if (!('subscription' in found)) return found;
		const expiry = this.#acceptExpiry(expirationDateTime);
		if (expiry === null) return { status: 400 };
		if (!(await this.#areValidated(found.subscription))) return { status: 400 };
		const renewed = {
			...found.subscription,
			expirationDateTime: expiry,
			renewals: found.subscription.renewals + 1,
			validations: found.subscription.validations + 2,
			accessTokens: [...found.subscription.accessTokens, accessToken]
		};
		this.#subscriptions.set(subscriptionId, renewed);
		return { status: 200, value: renewed };
	}

	// DELETE /subscriptions/{id}.
	async deleteSubscription(
		accessToken: string,
		subscriptionId: string
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findOwnSubscription(accessToken, subscriptionId);
		if (!('subscription' in found)) return found;
		this.#subscriptions.delete(subscriptionId);
		return { status: 204, value: null };
	}

	listSubscriptions(): readonly SimulatedSubscription[] {
		return [...this.#subscriptions.values()];
	}

	// Drops a subscription without telling the bridge, as an expiry does: its next renewal gets 404.
	forgetSubscription(subscriptionId: string): boolean {
		return this.#subscriptions.delete(subscriptionId);
	}

	// Posts a change notification for a message of a chat Graph does not hold. The clientState
	// defaults to the subscription's.
	async notify(subscriptionId: string, clientState: string | null): Promise<Delivery | null> {
		const subscription = this.#subscriptions.get(subscriptionId);
		if (subscription === undefined) return null;
		const chatId = `19:${randomUUID()}@unq.gbl.spaces`;
		const messageId = String(Date.now());
		return this.#postChange(
			subscription,
			chatId,
			messageId,
			clientState ?? subscription.clientState
		);
	}

	// Posts a change notification for a new or changed message of the chat to each subscription of
	// the given users: a subscription to a user's chat messages reports their own messages too
	// (feasibility study, §8.4).
	async notifyMessage(
		userIds: readonly string[],
		chatId: string,
		messageId: string,
		changeType: ChangeType = 'created'
	): Promise<Delivery[]> {
		const notifications: MessageNotification[] = [];
		for (const subscription of this.#subscriptions.values()) {
			if (!userIds.includes(subscription.userId)) continue;
			const notification = { subscription, chatId, messageId, changeType };
			if (this.#dropsLeft > 0) {
				this.#dropsLeft -= 1;
			} else if (this.#holdsLeft > 0) {
				this.#holdsLeft -= 1;
				this.#held.push(notification);
			} else {
				notifications.push(notification);
			}
		}
		return Promise.all(notifications.map((notification) => this.#postNotification(notification)));
	}

	// The next change notifications of messages, one per subscription they go to, are lost, as ones
	// Graph never sends.
	dropNextNotifications(count: number): void {
		this.#dropsLeft = count;
	}

	// The next change notifications of messages, one per subscription they go to, wait until they
	// are released, as ones Graph sends late.
	holdNextNotifications(count: number): void {
		this.#holdsLeft = count;
	}

	async releaseHeldNotifications(): Promise<Delivery[]> {
		const held = this.#held.splice(0);
		return Promise.all(held.map((notification) => this.#postNotification(notification)));
	}

	// What a test scripts for the next notifications, drops and holds, is left out.
	getState(): GraphState {
		return {
			subscriptions: this.#subscriptions,
			validationTokens: this.#validationTokens,
			held: this.#held
		};
	}

	restoreState(state: GraphState): void {
		replaceEntries(this.#subscriptions, state.subscriptions);
		replaceItems(this.#validationTokens, state.validationTokens);
		replaceItems(this.#held, state.held);
	}

	// Posts a lifecycle event. Graph removes a subscription before it says so.
	async sendLifecycleEvent(
		subscriptionId: string,
		event: LifecycleEvent
	): Promise<Delivery | null> {
		const subscription = this.#subscriptions.get(subscriptionId);
		if (subscription === undefined) return null;
		if (event === 'subscriptionRemoved') this.#subscriptions.delete(subscriptionId);
		return this.#post(subscription.lifecycleNotificationUrl, {
			value: [
				{
					subscriptionId,
					subscriptionExpirationDateTime: subscription.expirationDateTime,
					tenantId: subscription.tenantId,
					clientState: subscription.clientState,
					lifecycleEvent: event
				}
			]
		});
	}

	// Every validation token sent, for tests to hide them as canaries.
	listValidationTokens(): string[] {
		return [...this.#validationTokens];
	}

	#findOwnSubscription(
		accessToken: string,
		subscriptionId: string
	): { readonly subscription: SimulatedSubscription } | { readonly status: 401 | 403 | 404 } {
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const { user } = caller;
		const subscription = this.#subscriptions.get(subscriptionId);
		if (subscription === undefined) return { status: 404 };
		if (subscription.userId !== user.id) return { status: 403 };
		return { subscription };
	}

	#acceptExpiry(expirationDateTime: string): string | null {
		const requested = Date.parse(expirationDateTime);
		const now = Date.now();
		if (Number.isNaN(requested) || requested <= now || requested > now + MAX_SUBSCRIPTION_MS) {
			return null;
		}
		return new Date(Math.max(requested, now + MIN_SUBSCRIPTION_MS)).toISOString();
	}

	async #areValidated(urls: NotificationUrls): Promise<boolean> {
		for (const url of [urls.notificationUrl, urls.lifecycleNotificationUrl]) {
			if (!(await this.#isValidated(url))) return false;
		}
		return true;
	}

	// Graph's token is opaque and arrives URL-encoded: this one needs decoding to match.
	async #isValidated(url: string): Promise<boolean> {
		const token = `Validation: ${randomBytes(24).toString('base64')}`;
		this.#validationTokens.push(token);
		const target = new URL(url);
		target.searchParams.set('validationToken', token);
		try {
			const response = await fetch(target, {
				method: 'POST',
				signal: AbortSignal.timeout(VALIDATION_TIMEOUT_MS)
			});
			const type = response.headers.get('content-type') ?? '';
			return (
				response.status === 200 &&
				type.startsWith('text/plain') &&
				(await response.text()) === token
			);
		} catch {
			return false;
		}
	}

	async #postNotification(notification: MessageNotification): Promise<Delivery> {
		const { subscription, chatId, messageId, changeType } = notification;
		return this.#postChange(subscription, chatId, messageId, subscription.clientState, changeType);
	}

	// As Graph posts it without resource data: the resource names the chat and the message.
	async #postChange(
		subscription: SimulatedSubscription,
		chatId: string,
		messageId: string,
		clientState: string,
		changeType: ChangeType = 'created'
	): Promise<Delivery> {
		const resource = `chats('${chatId}')/messages('${messageId}')`;
		return this.#post(subscription.notificationUrl, {
			value: [
				{
					subscriptionId: subscription.id,
					subscriptionExpirationDateTime: subscription.expirationDateTime,
					changeType,
					resource,
					resourceData: {
						id: messageId,
						'@odata.type': '#Microsoft.Graph.chatMessage',
						'@odata.id': resource
					},
					clientState,
					tenantId: subscription.tenantId
				}
			]
		});
	}

	async #post(url: string, payload: object): Promise<Delivery> {
		const startedAt = Date.now();
		try {
			const response = await fetch(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json; charset=utf-8' },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS)
			});
			return { status: response.status, durationMs: Date.now() - startedAt };
		} catch {
			return { status: null, durationMs: Date.now() - startedAt };
		}
	}
}
