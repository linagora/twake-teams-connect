import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { fetchMetric } from './harness/metrics.js';
import { isLive, useStack } from './harness/stack.js';
import {
	linkPartnerGuest,
	waitForSubscription,
	waitForSubscriptionState
} from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

// Short enough to wait for several renewals, and for a stuck pass.
const RENEWAL_SECONDS = 2;
const STUCK_SECONDS = 1;

describe('the renewal of each subscription', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol'],
		env: {
			SUBSCRIPTION_RENEWAL_SECONDS: String(RENEWAL_SECONDS),
			WORKER_STUCK_SECONDS: String(STUCK_SECONDS)
		}
	});
	// The validation tokens of a test join the canaries before its logs are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('renews the subscription at each renewal interval, each time with a freshly refreshed token', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'alice');
		const subscription = await waitForSubscription(stack(), teamsUserId);

		// Each refresh needs the refresh token the previous one returned: the simulator takes each
		// one once.
		const renewed = await waitForSubscriptionState(
			stack(),
			subscription.id,
			({ renewals }) => renewals >= 2,
			'two renewals of the subscription'
		);

		expect(renewed.accessTokenCount).toBe(renewed.renewals + 1);
		expect(renewed.validations).toBe(2 * (renewed.renewals + 1));
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_subscription_calls_total', {
				operation: 'renew',
				result: 'done'
			})
		).toBeGreaterThanOrEqual(2);
	});

	it('creates a new subscription, with a clientState of its own, when Graph answers 404 to a renewal', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'bob');
		const lost = await waitForSubscription(stack(), teamsUserId);

		await stack().simulator.forgetSubscription(lost.id);
		const created = await waitForSubscription(stack(), teamsUserId, lost.id);

		expect(created.clientState).not.toBe(lost.clientState);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_subscription_calls_total', {
				operation: 'renew',
				result: 'not_found'
			})
		).toBeGreaterThanOrEqual(1);
	});

	it('is not live while a pass of the subscription manager runs too long, and live again once it ends', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'carol');
		await waitForSubscription(stack(), teamsUserId);
		const { httpUrl } = stack().bridge;

		await stack().simulator.setDelay(3 * STUCK_SECONDS * 1_000);
		try {
			await waitUntil(async () => !(await isLive(httpUrl)), 'the bridge not to be live');
		} finally {
			await stack().simulator.setDelay(0);
		}

		await waitUntil(() => isLive(httpUrl), 'the bridge to be live again');
	});
});
