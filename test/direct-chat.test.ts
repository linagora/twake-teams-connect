import { describe, expect, it } from 'vitest';

import { HELP_ADD_LINES, HELP_CHAT_LINES } from './harness/languages.js';
import { useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

describe('the bridge bot in a direct chat', () => {
	const stack = useStack();

	// Twake Chat reads a user's profile before it opens a direct chat with them, and opens none when
	// the homeserver has no profile for that user (development platform, 2026-12-06).
	it('has a profile once the bridge is ready, under its localpart, for a client to open a direct chat with it', async () => {
		const erin = await stack().registerUser('erin');

		expect(await erin.fetchDisplayName(stack().botUserId)).toBe('teamsbot');
	});

	it('joins a direct chat it is invited to and answers help with its commands, in French', async () => {
		const alice = await stack().registerUser('alice');
		const roomId = await stack().openDirectChat(alice);

		await alice.sendText(roomId, 'help');

		const answer = await stack().waitForAnswer(alice, roomId);
		expect(answer.msgtype).toBe('m.notice');
		expect(answer.body).toMatch(/^Commandes/);
		for (const command of [
			'link',
			'unlink [<tenant>]',
			'status',
			HELP_CHAT_LINES.fr,
			HELP_ADD_LINES.fr,
			'help'
		]) {
			expect(answer.body).toContain(command);
		}
	});

	it('answers a message that is no command, and keeps its text out of the logs', async () => {
		const bob = await stack().registerUser('bob');
		const roomId = await stack().openDirectChat(bob);

		await bob.sendText(roomId, `Bonjour ${stack().logGuard.makeCanary()}`);

		const answer = await stack().waitForAnswer(bob, roomId);
		expect(answer.msgtype).toBe('m.notice');
		expect(answer.body).toMatch(/^Commande inconnue/);
	});

	it('answers chat from a user off the allowlist that they are not on it, and keeps the address it names out of the logs', async () => {
		const carol = await stack().registerUser('carol');
		const roomId = await stack().openDirectChat(carol);

		await carol.sendText(roomId, 'chat partner@example.org');

		const answer = await stack().waitForAnswer(carol, roomId);
		expect(answer.body).toMatch(/^Votre compte n’est pas sur la liste d’autorisation/);
	});

	it('declines an invite to a room that is not a direct chat', async () => {
		const dave = await stack().registerUser('dave');
		const roomId = await dave.createRoom([stack().botUserId]);

		await waitUntil(
			async () => (await dave.fetchMembership(roomId, stack().botUserId)) === 'leave',
			'the bridge bot to decline'
		);
	});
});
