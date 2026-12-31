import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices,
	waitForRedacted
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';

const TEXT_CUT =
	'Un message envoyé dans Teams est trop long pour s’afficher ici en entier : ouvrez Teams pour en lire la fin.';
const CUT_MARK = ' […]';

// Longer than an event of a room may be, 65,536 bytes, by its two-byte letters: a homeserver refuses
// it whole.
const LONG_TEXT = 'é'.repeat(40_000);

function readBody(content: Record<string, unknown> | undefined): string {
	const body = content?.['body'];
	return typeof body === 'string' ? body : '';
}

function readNewBody(content: Record<string, unknown> | undefined): string {
	return readBody(content?.['m.new_content'] as Record<string, unknown> | undefined);
}

describe('a Teams message longer than an event of a room', () => {
	const stack = useStack({ internalUsers: ['nora', 'otis'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('shows its beginning, marked where it is cut, with a notice that sends to Teams for its end, and goes when it is deleted there', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'nora', 'Lena');
		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${LONG_TEXT}</p>`
		);
		const room = await joinPortalRoom(guest);

		const [shown] = await waitForContents(guest, room, 1);
		const notices = await waitForNotices(stack(), guest, room);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		await waitForRedacted(guest, room, 1);

		const body = readBody(shown?.content);
		expect(body.endsWith(CUT_MARK)).toBe(true);
		const kept = body.slice(0, -CUT_MARK.length);
		expect(LONG_TEXT.startsWith(kept)).toBe(true);
		expect(kept.length).toBeGreaterThan(25_000);
		expect(notices.at(-1)).toMatchObject({ body: TEXT_CUT, inReplyTo: shown?.eventId });
	});

	it('shows the beginning of an edit that makes it too long, with the same notice once, and its whole text once it is short again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'otis', 'Mona');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [original] = await waitForContents(guest, room, 1);

		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${LONG_TEXT}</p>`);
		const [, long] = await waitForContents(guest, room, 2);
		const notices = await waitForNotices(stack(), guest, room);
		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>a${LONG_TEXT}</p>`);
		const [, , longer] = await waitForContents(guest, room, 3);
		await stack().simulator.editMessage(chat.id, posted.messageId, '<p>Bref</p>');
		const [, , , short] = await waitForContents(guest, room, 4);
		const noticesAtEnd = await waitForNotices(stack(), guest, room);

		expect(readNewBody(long?.content).endsWith(CUT_MARK)).toBe(true);
		expect(readNewBody(long?.content).length).toBeGreaterThan(25_000);
		expect(notices.at(-1)).toMatchObject({ body: TEXT_CUT, inReplyTo: original?.eventId });
		expect(readNewBody(longer?.content).startsWith('aé')).toBe(true);
		expect(readNewBody(short?.content)).toBe('Bref');
		expect(noticesAtEnd).toHaveLength(1);
	});
});
