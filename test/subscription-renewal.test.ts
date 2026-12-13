import { afterEach, describe, expect, it } from 'vitest';

import {
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	relinkFromNotice,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import { fetchMetric } from './harness/metrics.js';
import { isLive, useStack, type Stack } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkPartnerGuest,
	waitForSubscription,
	waitForSubscriptionState,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Short enough to wait for several renewals, and for a stuck pass.
const RENEWAL_SECONDS = 2;
const STUCK_SECONDS = 1;
const DELETION_MESSAGES = new Set([
	'subscription deleted',
	'subscription deletion postponed',
	'subscription left to expire'
]);

describe('the renewal of each subscription', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'gina', 'hugo'],
		env: {
			SUBSCRIPTION_RENEWAL_SECONDS: String(RENEWAL_SECONDS),
			WORKER_STUCK_SECONDS: String(STUCK_SECONDS)
		}
	});
	// The validation tokens of a test join the canaries before its logs are checked, and a fault a
	// test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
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

	it('renews again after the wait Teams asks for when Teams throttles a renewal, and counts the 429 and the retry', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'dave');
		await waitForSubscription(stack(), teamsUserId);
		const { metricsUrl } = stack().bridge;
		const before = await fetchRenewalRetryCounts(metricsUrl);

		// Whichever link renews first meets the 429: each one renews every two seconds.
		await stack().simulator.scriptFaults('renewSubscription', [
			{ kind: 'rate_limited', retryAfterSeconds: 3 }
		]);
		const postponed = await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(line) =>
						line['msg'] === 'subscription call postponed' &&
						line['reason'] === 'renewSubscription RATE_LIMITED'
				) ?? null,
			'a renewal postponed after its 429'
		);
		// The same link's next renewal, once Teams' wait is over.
		const renewed = await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(line) =>
						line['msg'] === 'subscription renewed' &&
						line['linkId'] === postponed['linkId'] &&
						computeLogTimeMs(line) > computeLogTimeMs(postponed)
				) ?? null,
			'the renewal after the wait'
		);

		expect(postponed).toMatchObject({ attempts: 1, delayMs: 3_000 });
		expect(computeLogTimeMs(renewed) - computeLogTimeMs(postponed)).toBeGreaterThanOrEqual(3_000);
		expect(await fetchRenewalRetryCounts(metricsUrl)).toEqual({
			rateLimited: before.rateLimited + 1,
			retries: before.retries + 1
		});
	});

	it('creates the subscription again a second after Teams refuses its creation, on a backoff that grows up to the renewal interval', async () => {
		await stack().simulator.scriptFaults('createSubscription', [
			{ kind: 'refused' },
			{ kind: 'refused' },
			{ kind: 'refused' }
		]);

		const { teamsUserId } = await linkPartnerGuest(stack(), 'erin');
		await waitForSubscription(stack(), teamsUserId);
		const postponed = parseLogLines(stack().bridge.process).filter(
			(line) =>
				line['msg'] === 'subscription call postponed' &&
				line['reason'] === 'createSubscription REFUSED'
		);

		// One second, then two, then the renewal interval, two seconds in this stack.
		expect(postponed.map(({ attempts, delayMs }) => ({ attempts, delayMs }))).toEqual([
			{ attempts: 1, delayMs: 1_000 },
			{ attempts: 2, delayMs: 2_000 },
			{ attempts: 3, delayMs: RENEWAL_SECONDS * 1_000 }
		]);
	});

	it('renews again within the renewal interval when Teams asks for a wait past the retry bounds', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'frank');
		await waitForSubscription(stack(), teamsUserId);
		const scriptedAt = Date.now();

		// A day, past the ten minutes of TEAMS_RETRY_SECONDS; whichever link renews first meets it.
		await stack().simulator.scriptFaults('renewSubscription', [
			{ kind: 'rate_limited', retryAfterSeconds: 24 * 60 * 60 }
		]);
		const postponed = await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(line) =>
						line['msg'] === 'subscription call postponed' &&
						line['reason'] === 'renewSubscription RATE_LIMITED' &&
						computeLogTimeMs(line) >= scriptedAt
				) ?? null,
			'a renewal postponed after its 429'
		);
		const renewed = await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(line) =>
						line['msg'] === 'subscription renewed' &&
						line['linkId'] === postponed['linkId'] &&
						computeLogTimeMs(line) > computeLogTimeMs(postponed)
				) ?? null,
			'the renewal after the renewal interval'
		);

		const waitedMs = computeLogTimeMs(renewed) - computeLogTimeMs(postponed);
		expect(postponed).toMatchObject({ attempts: 1, delayMs: RENEWAL_SECONDS * 1_000 });
		expect(waitedMs).toBeGreaterThanOrEqual(RENEWAL_SECONDS * 1_000);
		// The manager looks for due renewals every second.
		expect(waitedMs).toBeLessThan(RENEWAL_SECONDS * 1_000 + 2_000);
	});

	it('deletes at the next renewal the subscription a relink replaced, when its delete at the relink may pass later', async () => {
		const guest = await linkPartnerGuest(stack(), 'gina');
		const before = await waitForSubscription(stack(), guest.teamsUserId);
		const notice = await breakAtNextRenewal(stack(), guest);

		await stack().simulator.scriptFaults('deleteSubscription', [{ kind: 'unsent' }]);
		await relinkFromNotice(stack(), guest.user, notice);
		const after = await waitForSubscription(stack(), guest.teamsUserId, before.id);
		const kept = await waitForValue(async () => {
			const ids = (await fetchSubscriptions(stack(), guest.teamsUserId)).map(({ id }) => id);
			return ids.includes(before.id) ? null : ids;
		}, 'the delete of the subscription made before the break');

		expect(kept).toEqual([after.id]);
		expect(getDeletionMessages(stack(), before.id)).toEqual([
			'subscription deletion postponed',
			'subscription deleted'
		]);
	});

	it('leaves to expire the subscription a relink replaced, when Graph refuses its delete', async () => {
		const guest = await linkPartnerGuest(stack(), 'hugo');
		const before = await waitForSubscription(stack(), guest.teamsUserId);
		const notice = await breakAtNextRenewal(stack(), guest);

		await stack().simulator.scriptFaults('deleteSubscription', [{ kind: 'refused' }]);
		await relinkFromNotice(stack(), guest.user, notice);
		const after = await waitForSubscription(stack(), guest.teamsUserId, before.id);
		// A delete made again would come with the next one's first renewal.
		await waitForSubscriptionState(
			stack(),
			after.id,
			({ renewals }) => renewals >= 2,
			'two renewals of the subscription made after the relink'
		);

		const ids = (await fetchSubscriptions(stack(), guest.teamsUserId)).map(({ id }) => id);
		expect(ids.toSorted()).toEqual([after.id, before.id].toSorted());
		expect(getDeletionMessages(stack(), before.id)).toEqual(['subscription left to expire']);
	});
});

// Revokes the guest's refresh tokens, so that the next renewal meets the refused refresh, which
// breaks the link; and returns the bridge bot's message at the break.
async function breakAtNextRenewal(stack: Stack, guest: LinkedGuest): Promise<TimelineMessage> {
	await stack.simulator.revokeRefreshTokens(guest.teamsUserId);
	return waitForBotMessage(stack, guest.user, guest.roomId, LINK_BROKEN_NOTICE);
}

// What the bridge logged of the subscription's deletes, in order.
function getDeletionMessages(stack: Stack, subscriptionId: string): unknown[] {
	return parseLogLines(stack.bridge.process)
		.filter(
			(line) =>
				line['subscriptionId'] === subscriptionId && DELETION_MESSAGES.has(String(line['msg']))
		)
		.map((line) => line['msg']);
}

// When pino stamped the bridge's log line.
function computeLogTimeMs(line: LogLine): number {
	return typeof line['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
}

async function fetchRenewalRetryCounts(
	metricsUrl: string
): Promise<{ readonly rateLimited: number; readonly retries: number }> {
	const labels = { operation: 'renewSubscription' };
	return {
		rateLimited:
			(await fetchMetric(metricsUrl, 'teams_connect_teams_rate_limited_total', labels)) ?? 0,
		retries: (await fetchMetric(metricsUrl, 'teams_connect_teams_retries_total', labels)) ?? 0
	};
}
