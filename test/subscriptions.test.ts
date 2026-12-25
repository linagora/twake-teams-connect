import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { fetchMetric, fetchNotificationCount } from './harness/metrics.js';
import { linkGuestWithSubscription } from './harness/portal-rooms.js';
import { dumpDatabase } from './harness/postgres.js';
import { useStack, type Stack } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkPartnerGuest,
	waitForSubscription,
	waitForSubscriptionState
} from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

const DAY_MS = 24 * 60 * 60_000;

describe('the subscription of each link', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi']
	});
	// The validation tokens of a test join the canaries before its logs are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('answers each validation request with its token, in plain text', async () => {
		const token = `${stack().logGuard.makeCanary()} +/=&?`;

		for (const path of ['graph/notifications', 'graph/lifecycle']) {
			const url = new URL(path, `${stack().bridge.httpUrl}/`);
			url.searchParams.set('validationToken', token);
			const response = await fetch(url, { method: 'POST' });

			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
			expect(await response.text()).toBe(token);
		}
	});

	it('subscribes to the chat messages of an account once it is linked, for 24 hours, after both of its URLs pass validation', async () => {
		const linkedAt = Date.now();

		const { teamsUserId } = await linkPartnerGuest(stack(), 'alice');
		const subscription = await waitForSubscription(stack(), teamsUserId);

		expect(subscription).toMatchObject({
			tenantId: stack().teams.partner.id,
			resource: `/users/${teamsUserId}/chats/getAllMessages`,
			changeType: 'created,updated,deleted',
			includeResourceData: false,
			notificationUrl: `${stack().bridge.httpUrl}/graph/notifications`,
			lifecycleNotificationUrl: `${stack().bridge.httpUrl}/graph/lifecycle`,
			renewals: 0,
			validations: 2
		});
		expect(subscription.clientState.length).toBeGreaterThanOrEqual(32);
		const expiresIn = Date.parse(subscription.expirationDateTime) - linkedAt;
		expect(expiresIn).toBeGreaterThan(DAY_MS - 60_000);
		expect(expiresIn).toBeLessThan(DAY_MS + 60_000);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_subscriptions', {
				state: 'active'
			})
		).toBeGreaterThanOrEqual(1);
	});

	it('stores a notification its subscription sent and answers 202 within three seconds, and drops one with another clientState or subscription, logging ids only', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'bob');
		const subscription = await waitForSubscription(stack(), teamsUserId);
		const { metricsUrl } = stack().bridge;
		// The simulator notifies a message of a chat it does not hold: the inbox worker finds nothing.
		const notFound = (await fetchNotificationCount(metricsUrl, 'not_found')) + 1;
		const rejected = (await fetchNotificationCount(metricsUrl, 'rejected')) + 2;

		const delivered = await stack().simulator.notify(subscription.id);
		const forged = await stack().simulator.notify(subscription.id, stack().logGuard.makeCanary());
		const unknown = await postNotification(stack(), randomUUID(), subscription.clientState);

		expect(delivered.status).toBe(202);
		expect(delivered.durationMs).toBeLessThan(3_000);
		expect(forged.status).toBe(202);
		expect(unknown).toBe(202);
		await waitUntil(
			async () =>
				(await fetchNotificationCount(metricsUrl, 'not_found')) === notFound &&
				(await fetchNotificationCount(metricsUrl, 'rejected')) === rejected,
			'the inbox worker to take one notification, and two to be rejected'
		);
		const dropped = stack().bridge.process.stdout.filter((line) =>
			line.includes('"msg":"notification dropped"')
		);
		expect(dropped.some((line) => line.includes(subscription.id))).toBe(true);
	});

	it('renews the subscription at once, with a fresh token, on reauthorizationRequired', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'carol');
		const subscription = await waitForSubscription(stack(), teamsUserId);

		const delivery = await stack().simulator.sendLifecycleEvent(
			subscription.id,
			'reauthorizationRequired'
		);
		const renewed = await waitForSubscriptionState(
			stack(),
			subscription.id,
			({ renewals }) => renewals === 1,
			'the renewal of the subscription'
		);

		expect(delivery.status).toBe(202);
		expect(renewed).toMatchObject({ validations: 4, accessTokenCount: 2 });
		expect(Date.parse(renewed.expirationDateTime)).toBeGreaterThan(
			Date.parse(subscription.expirationDateTime)
		);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_lifecycle_events_total', {
				event: 'reauthorizationRequired',
				result: 'applied'
			})
		).toBe(1);
	});

	it('creates a new subscription, with a clientState of its own, once Graph says it removed the old one', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'dave');
		const removed = await waitForSubscription(stack(), teamsUserId);

		const delivery = await stack().simulator.sendLifecycleEvent(removed.id, 'subscriptionRemoved');
		const created = await waitForSubscription(stack(), teamsUserId, removed.id);

		expect(delivery.status).toBe(202);
		expect(created).toMatchObject({ renewals: 0, validations: 2 });
		expect(created.clientState).not.toBe(removed.clientState);
		expect(await fetchSubscriptions(stack(), teamsUserId)).toHaveLength(1);
	});

	it('deletes the subscription at once when its link ends', async () => {
		// After the link's first catch-up, which refreshes the link's access. The simulator takes each
		// refresh token once, where Microsoft keeps a used one valid (docs/architecture.md): an
		// unlink that read the token meanwhile deletes the subscription with one the catch-up used up,
		// and leaves it to expire, as the bridge accepts of a subscription it cannot delete.
		const { user, teamsUserId, roomId } = await linkGuestWithSubscription(stack(), 'erin');

		expect(await askBot(stack(), user, roomId, 'unlink')).toBe(
			`Liaison supprimée : ${stack().teams.partner.name}. Vous quittez les salons de ce tenant.`
		);
		await waitUntil(
			async () => (await fetchSubscriptions(stack(), teamsUserId)).length === 0,
			'the subscription to be deleted'
		);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_subscription_calls_total', {
				operation: 'delete',
				result: 'done'
			})
		).toBe(1);
	});

	// Without the members of a chat, the bridge cannot tell whether it relays its messages.
	it.each([
		{ capability: 'receiveEvents', internalUser: 'frank' },
		{ capability: 'listMembers', internalUser: 'heidi' }
	] as const)(
		'makes no subscription for a link without $capability, tells the user once where the link was made that Teams messages will not arrive, and shows it in status',
		async ({ capability, internalUser }) => {
			const { metricsUrl } = stack().bridge;
			const labels = { state: 'unsupported' };
			const unsupported =
				(await fetchMetric(metricsUrl, 'teams_connect_subscriptions', labels)) ?? 0;
			const { user, teamsUserId, roomId } = await linkPartnerGuest(stack(), internalUser, [
				capability
			]);
			const { name } = stack().teams.partner;
			const limitation = /ne permet pas de recevoir les messages Teams/;

			const notice = await waitForBotMessage(stack(), user, roomId, limitation);
			const status = await askBot(stack(), user, roomId, 'status');

			expect(notice.body).toBe(
				`${name} : ce compte Teams ne permet pas de recevoir les messages Teams ; ils n’arriveront pas dans Twake Chat.`
			);
			expect(status).toContain(
				`• ${name} : active (compte invité), sans réception des messages Teams`
			);
			const messages = await user.matrix.fetchMessages(roomId, stack().botUserId);
			expect(messages.filter((message) => limitation.test(message.body ?? ''))).toHaveLength(1);
			await waitUntil(
				async () =>
					(await fetchMetric(metricsUrl, 'teams_connect_subscriptions', labels)) ===
					unsupported + 1,
				'the subscription to count as unsupported'
			);
			expect(await fetchSubscriptions(stack(), teamsUserId)).toEqual([]);
		}
	);

	it('keeps no clientState, token or validation token in its database', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'grace');
		await waitForSubscription(stack(), teamsUserId);

		// The relay finishes a notice just after the homeserver shows it.
		await waitUntil(async () => {
			const dump = await dumpDatabase(stack().databaseUrl);
			return stack().logGuard.canaries.every((secret) => !dump.includes(secret));
		}, 'a database dump without any secret');
	});
});

// Posts a notification to the bridge as Graph would, for a subscription the simulator never made.
async function postNotification(
	stack: Stack,
	subscriptionId: string,
	clientState: string
): Promise<number> {
	const response = await fetch(`${stack.bridge.httpUrl}/graph/notifications`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			value: [
				{
					subscriptionId,
					changeType: 'created',
					resource: "chats('19:x@unq.gbl.spaces')/messages('1')",
					clientState,
					tenantId: randomUUID()
				}
			]
		})
	});
	return response.status;
}
