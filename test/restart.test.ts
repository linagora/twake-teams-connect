import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { fetchSendState } from './harness/postgres.js';
import type { ServiceProcess } from './harness/service-process.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Each call to Teams waits this long for its answer, so that the stop comes while the bridge still
// has notifications to relay and messages to send, and the calls in flight end well within the
// shutdown's deadline.
const ANSWER_DELAY_MS = 500;
// Longer than a poll of every worker, for a message that would cross twice to show.
const SETTLING_MS = 3_000;
// Short against the time the calls in flight take to end, during which the stopping process is not
// ready.
const READINESS_POLL_MS = 50;

describe('a bridge stopped and started again in the middle of an exchange', () => {
	const stack = useStack({ internalUsers: ['ines'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('brings every message once in each direction, with notifications pending or sent late and sends queued (T04)', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ines', 'Jules');
		const makeText = (): string => stack().logGuard.makeCanary();
		const first = makeText();
		const fromTeams = [makeText(), makeText(), makeText()];
		const late = makeText();
		const fromMatrix = [makeText(), makeText(), makeText()];
		const relayedTexts = [first, ...fromTeams, late];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${first}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.setDelay(ANSWER_DELAY_MS);
		const eventIds: string[] = [];
		for (const text of fromMatrix) {
			eventIds.push(await guest.user.matrix.sendText(room.roomId, text));
		}
		await waitUntil(
			async () => (await fetchSendStates(stack(), eventIds)).every((state) => state !== null),
			'the sends to be queued'
		);
		for (const text of fromTeams) {
			await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${text}</p>`);
		}
		// Graph sends the next notification only after the restart, as it does one that the stopping
		// bridge left unanswered.
		await stack().simulator.holdNextNotifications(1);
		const latePosted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${late}</p>`);

		// At once: each message takes the bridge at least a call to Teams.
		const stopped = stack().bridge;
		const stopping = stack().stopBridge();
		const readiness = await waitForStoppingReadiness(stopped.httpUrl);
		expect(await stopping).toBe(0);
		const statesAtStop = await fetchSendStates(stack(), eventIds);
		await stack().startBridgeAgain();
		const released = await stack().simulator.releaseHeldNotifications();
		await waitForContents(guest, room, relayedTexts.length);
		await waitForValue(async () => {
			const sent = await listSentTexts(stack(), chat.id, guest.teamsUserId);
			return sent.length >= fromMatrix.length ? sent : null;
		}, "the internal user's messages in Teams");
		await sleep(SETTLING_MS);

		// The stop came in the middle of the exchange: the stopping process was no longer ready, and
		// left notifications to relay and messages to send, but finished the send it had in flight.
		expect(readiness).toEqual({ ready: false, failing: ['shutdown'] });
		expect(latePosted.deliveries).toEqual([]);
		expect(released.map(({ status }) => status)).toEqual([202]);
		expect(listRelayedInboxIds(stopped.process).length).toBeLessThan(1 + fromTeams.length);
		expect(statesAtStop).toContain('pending');
		expect(statesAtStop).not.toContain('sending');
		// The next process handled what the first one left, and nothing it had handled.
		const handledByBoth = listHandledInboxIds(stopped.process).filter((inboxId) =>
			listHandledInboxIds(stack().bridge.process).includes(inboxId)
		);
		expect(handledByBoth).toEqual([]);
		expect(
			listRelayedInboxIds(stopped.process).length +
				listRelayedInboxIds(stack().bridge.process).length
		).toBe(relayedTexts.length);
		// Each message crossed once, in its order, and none came back.
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual(relayedTexts);
		expect(await listSentTexts(stack(), chat.id, guest.teamsUserId)).toEqual(fromMatrix);
		expect(
			(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).filter(
				({ inReplyTo }) => inReplyTo !== null && eventIds.includes(inReplyTo)
			)
		).toEqual([]);
	});
});

// The readiness answer of the stopping process, once its stop began and before its HTTP server
// closed.
async function waitForStoppingReadiness(httpUrl: string): Promise<object> {
	return waitForValue(
		async () => {
			try {
				const response = await fetch(`${httpUrl}/health/ready`);
				const report: unknown = await response.json();
				return response.status === 503 && typeof report === 'object' ? report : null;
			} catch {
				return null;
			}
		},
		'the stopping bridge to answer not ready',
		{ intervalMs: READINESS_POLL_MS }
	);
}

async function fetchSendStates(
	running: Stack,
	eventIds: readonly string[]
): Promise<(string | null)[]> {
	return Promise.all(eventIds.map((eventId) => fetchSendState(running.databaseUrl, eventId)));
}

// The texts of the internal user's messages in the Teams chat, in their order.
async function listSentTexts(
	running: Stack,
	chatId: string,
	teamsUserId: string
): Promise<string[]> {
	const messages = await running.simulator.listMessages(chatId);
	return messages.filter(({ fromId }) => fromId === teamsUserId).map(({ body }) => body.content);
}

function listHandledNotifications(bridgeProcess: ServiceProcess): LogLine[] {
	return parseLogLines(bridgeProcess).filter((line) => line['msg'] === 'notification handled');
}

function listHandledInboxIds(bridgeProcess: ServiceProcess): unknown[] {
	return listHandledNotifications(bridgeProcess).map((line) => line['inboxId']);
}

// The inbox entries the process relayed to Matrix.
function listRelayedInboxIds(bridgeProcess: ServiceProcess): unknown[] {
	return listHandledNotifications(bridgeProcess)
		.filter((line) => line['outcome'] === 'relayed')
		.map((line) => line['inboxId']);
}
