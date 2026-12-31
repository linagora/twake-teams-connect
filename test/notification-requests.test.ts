import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { MAX_ITEMS_PER_REQUEST } from '../src/modules/inbox/endpoint.js';
import { hideIssuedTokens } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { fetchMetric, fetchNotificationCount } from './harness/metrics.js';
import { useStack, type Stack } from './harness/stack.js';
import { linkPartnerGuest, waitForSubscription } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// What reaches the bridge's public paths is anyone's to post: the work of a request follows what the
// request holds, within the bounds the bridge sets, and what it drops is told by one line.
const SETTLING_MS = 300;
// Items that fill more than the 1 MiB that a request may hold: two bytes each, with their comma.
const OVERSIZED_ITEMS = 600_000;

const droppedLine = z.object({
	requestId: z.string(),
	kind: z.string(),
	dropped: z.number(),
	reasons: z.record(z.string(), z.number()),
	subscriptionIds: z.array(z.string()),
	linkIds: z.array(z.string())
});

interface PostedSubscription {
	readonly id: string;
	readonly clientState: string;
}

// A change notification as Graph posts one: a chat message of a chat the bridge does not bridge.
function makeNotification({ id, clientState }: PostedSubscription): Record<string, unknown> {
	return {
		subscriptionId: id,
		changeType: 'created',
		resource: "chats('19:chat-one')/messages('1')",
		clientState,
		tenantId: randomUUID()
	};
}

async function postItems(stack: Stack, path: string, items: readonly unknown[]): Promise<number> {
	const response = await fetch(`${stack.bridge.httpUrl}/${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ value: items })
	});
	return response.status;
}

function listLines(stack: Stack, message: string): LogLine[] {
	return parseLogLines(stack.bridge.process).filter((line) => line['msg'] === message);
}

// The lines this message gained since there were `before`, once the first came and the rest had
// time to follow it.
async function waitForNewLines(
	stack: Stack,
	message: string,
	before: number
): Promise<readonly LogLine[]> {
	await waitForValue(
		async () => (listLines(stack, message).length > before ? true : null),
		`the log line ${message}`
	);
	await sleep(SETTLING_MS);
	return listLines(stack, message).slice(before);
}

describe('the items of one request that Graph posts', () => {
	const stack = useStack({ internalUsers: ['alice', 'bob'] });
	// The validation tokens of a test join the canaries before its logs are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('are taken up to a bound, and the rest are dropped, all of the request’s drops told by one line with their count', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'alice');
		const subscription = await waitForSubscription(stack(), teamsUserId);
		const { metricsUrl } = stack().bridge;
		const rejected = await fetchNotificationCount(metricsUrl, 'rejected');
		const before = listLines(stack(), 'notification dropped').length;
		const beyondBound = 500;
		const items = [
			makeNotification(subscription),
			...Array.from({ length: MAX_ITEMS_PER_REQUEST - 1 }, () => 1),
			// The first of those past the bound, which the bridge never reads.
			makeNotification(subscription),
			...Array.from({ length: beyondBound - 1 }, () => 1)
		];

		const status = await postItems(stack(), 'graph/notifications', items);
		const lines = await waitForNewLines(stack(), 'notification dropped', before);

		expect(status).toBe(202);
		expect(lines.length).toBe(1);
		const dropped = MAX_ITEMS_PER_REQUEST - 1 + beyondBound;
		expect(droppedLine.parse(lines[0])).toMatchObject({
			kind: 'notification',
			dropped,
			reasons: { malformed: MAX_ITEMS_PER_REQUEST - 1, 'too many items': beyondBound },
			subscriptionIds: [],
			linkIds: []
		});
		expect(await fetchNotificationCount(metricsUrl, 'rejected')).toBe(rejected + dropped);
		// Only the first notification was stored: the one past the bound was not.
		const requestId = droppedLine.parse(lines[0]).requestId;
		const stored = listLines(stack(), 'inbox item stored').filter(
			(line) => line['requestId'] === requestId
		);
		expect(stored).toMatchObject([{ messageId: '1', changeType: 'created' }]);
		expect(stored).toHaveLength(1);
	});

	it('are dropped with the count of each reason, and the ids of ten subscriptions at most', async () => {
		const { teamsUserId } = await linkPartnerGuest(stack(), 'bob');
		const subscription = await waitForSubscription(stack(), teamsUserId);
		const before = listLines(stack(), 'notification dropped').length;
		const forgedState = stack().logGuard.makeCanary();
		const items = [
			...Array.from({ length: 3 }, () =>
				makeNotification({ id: subscription.id, clientState: forgedState })
			),
			...Array.from({ length: 30 }, () =>
				makeNotification({ id: randomUUID(), clientState: subscription.clientState })
			)
		];

		const status = await postItems(stack(), 'graph/notifications', items);
		const lines = await waitForNewLines(stack(), 'notification dropped', before);

		expect(status).toBe(202);
		expect(lines.length).toBe(1);
		const line = droppedLine.parse(lines[0]);
		expect(line).toMatchObject({
			dropped: 33,
			reasons: { 'client state mismatch': 3, 'unknown subscription': 30 }
		});
		expect(line.subscriptionIds).toHaveLength(10);
		expect(line.subscriptionIds[0]).toBe(subscription.id);
		expect(line.linkIds).toHaveLength(1);
	});

	it('are taken up to the same bound on the path of lifecycle events, and dropped by one line', async () => {
		const { metricsUrl } = stack().bridge;
		const rejected = await fetchRejectedLifecycleEvents(metricsUrl);
		const before = listLines(stack(), 'lifecycle event dropped').length;
		const items = Array.from({ length: MAX_ITEMS_PER_REQUEST + 200 }, () => 1);

		const status = await postItems(stack(), 'graph/lifecycle', items);
		const lines = await waitForNewLines(stack(), 'lifecycle event dropped', before);

		expect(status).toBe(202);
		expect(lines.length).toBe(1);
		expect(droppedLine.parse(lines[0])).toMatchObject({
			kind: 'lifecycle',
			dropped: MAX_ITEMS_PER_REQUEST + 200,
			reasons: { malformed: MAX_ITEMS_PER_REQUEST, 'too many items': 200 }
		});
		expect(await fetchRejectedLifecycleEvents(metricsUrl)).toBe(
			rejected + MAX_ITEMS_PER_REQUEST + 200
		);
	});

	it('are not read when the body that holds them passes 1 MiB', async () => {
		const { metricsUrl } = stack().bridge;
		const rejected = await fetchNotificationCount(metricsUrl, 'rejected');
		const before = listLines(stack(), 'notification dropped').length;

		const status = await postItems(
			stack(),
			'graph/notifications',
			Array.from({ length: OVERSIZED_ITEMS }, () => 1)
		);

		expect(status).toBe(413);
		await sleep(SETTLING_MS);
		expect(listLines(stack(), 'notification dropped').length).toBe(before);
		expect(await fetchNotificationCount(metricsUrl, 'rejected')).toBe(rejected);
	});
});

// How many lifecycle events the bridge dropped, whatever their kind.
async function fetchRejectedLifecycleEvents(metricsUrl: string): Promise<number> {
	return (
		(await fetchMetric(metricsUrl, 'teams_connect_lifecycle_events_total', {
			event: 'unknown',
			result: 'rejected'
		})) ?? 0
	);
}
