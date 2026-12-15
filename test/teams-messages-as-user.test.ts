import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { TestMatrixUser } from './harness/matrix-user.js';
import { useStack } from './harness/stack.js';

describe('a message a linked internal user writes in Teams', () => {
	const stack = useStack({ internalUsers: ['carol'] });

	it("finds that Synapse answers a transaction id sent again in a linked internal user's name with the event it already sent", async () => {
		const carol = await stack().registerInternalUser('carol');
		const roomId = await carol.matrix.createRoom([]);
		const asCarol = new TestMatrixUser(
			stack().homeserverUrl,
			carol.matrix.userId,
			stack().doublePuppetToken,
			true
		);
		const transactionId = randomUUID();

		const first = await asCarol.sendText(roomId, 'once', transactionId);
		const second = await asCarol.sendText(roomId, 'once', transactionId);

		expect(second).toBe(first);
		expect(await carol.matrix.fetchMessages(roomId, carol.matrix.userId)).toHaveLength(1);
	});
});
