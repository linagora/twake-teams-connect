import { afterEach, describe, expect, it } from 'vitest';

import { askBot } from './harness/linking.js';
import type { LogLine } from './harness/log-guard.js';
import { computeLogTimeMs, findLogLines, waitForRoomLogLine } from './harness/log-lines.js';
import { fetchMetric } from './harness/metrics.js';
import { fetchNoticeAudiences } from './harness/postgres.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The bridge bot's answer to a command it does not know.
const UNKNOWN_COMMAND = 'Commande inconnue. Envoyez help pour voir les commandes.';
// The first line of the bridge bot's help.
const HELP_TITLE = 'Commandes de la passerelle Teams :';
// Short enough for a call the homeserver keeps failing to be given up within a test: at its third
// failure, after backoffs of one and two seconds.
const RETRY_SECONDS = 3;

describe('the homeserver outbox', () => {
	const stack = useStack({ internalUsers: ['ines', 'jules', 'lola'], homeserverProxy: true });
	// A fault a test left behind befalls no later test.
	afterEach(() => {
		getHomeserverProxy(stack()).setRoomFault('none');
	});

	it('holds back only the later calls of a room whose calls the homeserver keeps refusing for now, which go out in their order once it takes them', async () => {
		const ines = await stack().registerInternalUser('ines');
		const jules = await stack().registerInternalUser('jules');
		const inesRoom = await stack().openDirectChat(ines.matrix);
		const julesRoom = await stack().openDirectChat(jules.matrix);
		const proxy = getHomeserverProxy(stack());
		proxy.setRoomFault({ roomId: inesRoom });

		await ines.matrix.sendText(inesRoom, 'help');
		await waitForRetries(stack(), inesRoom, 2);
		await ines.matrix.sendText(inesRoom, 'bonjour');
		const help = await askBot(stack(), jules, julesRoom, 'help');
		// One more try of the first answer, with the second one waiting behind it.
		await waitForRetries(stack(), inesRoom, findRetries(stack(), inesRoom).length + 1);
		proxy.setRoomFault('none');
		// The first answer waits out its backoff, past a few failures.
		const answers = await waitForValue(
			async () => {
				const messages = await ines.matrix.fetchMessages(inesRoom, stack().botUserId);
				return messages.length >= 2 ? messages : null;
			},
			"the bridge bot's two answers",
			{ timeoutMs: 40_000 }
		);

		expect(answers.map(({ body }) => body)).toEqual([help, UNKNOWN_COMMAND]);
		const retries = findRetries(stack(), inesRoom);
		expect(new Set(retries.map((line) => line['outboxId'])).size).toBe(1);
		expect(retries[0]).toMatchObject({ kind: 'notice', status: 503 });
	});

	it('keeps whom a notice speaks to while its call waits, and nothing of it once the call is done', async () => {
		const lola = await stack().registerInternalUser('lola');
		const room = await stack().openDirectChat(lola.matrix);
		const proxy = getHomeserverProxy(stack());
		proxy.setRoomFault({ roomId: room });

		await lola.matrix.sendText(room, 'help');
		await waitForRetries(stack(), room, 1);
		const waiting = await fetchNoticeAudiences(stack().databaseUrl, room);
		proxy.setRoomFault('none');
		const done = await waitForValue(
			async () => {
				const audiences = await fetchNoticeAudiences(stack().databaseUrl, room);
				return audiences.every(({ state }) => state === 'done') ? audiences : null;
			},
			'the notice to be done',
			{ timeoutMs: 40_000 }
		);

		expect(waiting).toEqual([{ state: 'pending', noticeFor: lola.matrix.userId }]);
		expect(done).toEqual([{ state: 'done', noticeFor: null }]);
	});
});

describe('the homeserver outbox, past the time it retries a call', () => {
	const stack = useStack({
		internalUsers: ['kim'],
		homeserverProxy: true,
		env: { HOMESERVER_OUTBOX_RETRY_SECONDS: String(RETRY_SECONDS) }
	});
	afterEach(() => {
		getHomeserverProxy(stack()).setSendFault('none');
	});

	it("gives up a call that keeps failing for now, logs and counts it, and lets its room's next call go", async () => {
		const kim = await stack().registerInternalUser('kim');
		const room = await stack().openDirectChat(kim.matrix);
		getHomeserverProxy(stack()).setSendFault({
			body: UNKNOWN_COMMAND,
			times: 1000,
			answer: 'server_error'
		});

		await kim.matrix.sendText(room, 'bonjour');
		await waitForRetries(stack(), room, 1);
		await kim.matrix.sendText(room, 'help');
		const givenUp = await waitForRoomLogLine(stack(), room, 'homeserver call given up');
		const answers = await waitForValue(async () => {
			const messages = await kim.matrix.fetchMessages(room, stack().botUserId);
			return messages.length > 0 ? messages : null;
		}, "the bridge bot's next answer");

		expect(givenUp).toMatchObject({ kind: 'notice', status: 500, errcode: 'M_UNKNOWN' });
		expect(givenUp['attempts']).toBeGreaterThan(1);
		expect(answers.map(({ body }) => body?.split('\n')[0])).toEqual([HELP_TITLE]);
		const [sent] = findLogLines(stack(), 'roomId', room, 'homeserver call done').filter(
			(line) => line['kind'] === 'notice'
		);
		expect(computeLogTimeMs(sent ?? {})).toBeGreaterThanOrEqual(computeLogTimeMs(givenUp));
		const counted = await fetchMetric(
			stack().bridge.metricsUrl,
			'teams_connect_homeserver_actions_total',
			{ kind: 'notice', outcome: 'given_up' }
		);
		expect(counted).toBe(1);
	});
});

// The bridge's log lines so far of the calls it tried again in the room.
function findRetries(stack: Stack, roomId: string): LogLine[] {
	return findLogLines(stack, 'roomId', roomId, 'homeserver call retried');
}

async function waitForRetries(stack: Stack, roomId: string, expected: number): Promise<void> {
	await waitUntil(
		async () => findRetries(stack, roomId).length >= expected,
		`${expected} call(s) tried again`
	);
}
