import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import type { TestMatrixUser } from './harness/matrix-user.js';
import { useStack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

describe('the homeserver transactions', () => {
	const stack = useStack();

	it('applies a transaction delivered twice once', async () => {
		const alice = await stack().registerUser('alice');
		const roomId = await stack().openDirectChat(alice);
		const transactionId = randomUUID();
		const transaction = [makeTextEvent(alice, roomId, 'help')];

		expect(await stack().putTransaction(transactionId, transaction)).toBe(200);
		expect(await stack().putTransaction(transactionId, transaction)).toBe(200);
		// The bot answers in order, so once it answers a later message, it has acted on both
		// deliveries.
		await alice.sendText(roomId, 'bonjour');
		const answers = await waitForValue(async () => {
			const messages = await alice.fetchMessages(roomId, stack().botUserId);
			return messages.at(-1)?.body?.startsWith('Commande inconnue') === true ? messages : null;
		}, 'the answer to the later message');

		expect(answers.filter((answer) => answer.body?.startsWith('Commandes'))).toHaveLength(1);
	});

	// Synapse numbers its transactions from its database: restored from a backup, or on SQLite started
	// again, it gives new transactions the ids of earlier ones.
	it('applies a transaction with the id of an earlier one and other events, once', async () => {
		const alice = await stack().registerUser('alice');
		const roomId = await stack().openDirectChat(alice);
		const transactionId = randomUUID();
		const earlier = [makeTextEvent(alice, roomId, 'help')];
		const later = [makeTextEvent(alice, roomId, 'help')];

		expect(await stack().putTransaction(transactionId, earlier)).toBe(200);
		expect(await stack().putTransaction(transactionId, later)).toBe(200);
		expect(await stack().putTransaction(transactionId, later)).toBe(200);
		await alice.sendText(roomId, 'bonjour');
		const answers = await waitForValue(async () => {
			const messages = await alice.fetchMessages(roomId, stack().botUserId);
			return messages.at(-1)?.body?.startsWith('Commande inconnue') === true ? messages : null;
		}, 'the answer to the later message');

		expect(answers.filter((answer) => answer.body?.startsWith('Commandes'))).toHaveLength(2);
	});

	it('keeps nothing of a delivery that fails, so the next one applies the transaction', async () => {
		const alice = await stack().registerUser('alice');
		const roomId = await stack().openDirectChat(alice);
		const transactionId = randomUUID();
		// Postgres refuses a NUL character in text, so this invite fails the delivery after the help.
		const failingInvite = {
			type: 'm.room.member',
			room_id: '!failing\u0000:localhost',
			sender: alice.userId,
			state_key: stack().botUserId,
			event_id: `$${randomUUID()}`,
			content: { membership: 'invite', is_direct: true }
		};
		const help = makeTextEvent(alice, roomId, 'help');

		expect(await stack().putTransaction(transactionId, [help, failingInvite])).toBe(500);
		// A homeserver would deliver the same events again; without the failing one, the second
		// delivery shows whether the first left its id or its help behind.
		expect(await stack().putTransaction(transactionId, [help])).toBe(200);
		await alice.sendText(roomId, 'bonjour');
		const answers = await waitForValue(async () => {
			const messages = await alice.fetchMessages(roomId, stack().botUserId);
			return messages.at(-1)?.body?.startsWith('Commande inconnue') === true ? messages : null;
		}, 'the answer to the later message');

		expect(answers.filter((answer) => answer.body?.startsWith('Commandes'))).toHaveLength(1);
	});

	it('refuses a transaction without the homeserver token, or with another one', async () => {
		const alice = await stack().registerUser('alice');
		const roomId = await stack().openDirectChat(alice);
		const transaction = [makeTextEvent(alice, roomId, 'help')];

		expect(await stack().putTransaction(randomUUID(), transaction, null)).toBe(401);
		expect(await stack().putTransaction(randomUUID(), transaction, makeToken())).toBe(403);
		await alice.sendText(roomId, 'bonjour');
		const answers = await waitForValue(async () => {
			const messages = await alice.fetchMessages(roomId, stack().botUserId);
			return messages.length > 0 ? messages : null;
		}, 'the answer to the later message');

		expect(answers).toHaveLength(1);
		expect(answers[0]?.body).toMatch(/^Commande inconnue/);
	});
});

function makeTextEvent(user: TestMatrixUser, roomId: string, text: string): object {
	return {
		type: 'm.room.message',
		room_id: roomId,
		sender: user.userId,
		event_id: `$${randomUUID()}`,
		origin_server_ts: Date.now(),
		content: { msgtype: 'm.text', body: text }
	};
}
