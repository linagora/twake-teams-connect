import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import type { TimelineReaction } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices,
	waitForTeamsCopy,
	type JoinedRoom
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The red heart, written with the emoji presentation selector the Matrix specification asks a
// reaction's key to hold for an emoji that has a text presentation too.
const RED_HEART = '❤️';

describe('a reaction a Teams user sets in a 1:1', () => {
	const stack = useStack({ internalUsers: ['jo', 'kai', 'lia', 'max', 'noa', 'ola'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("shows in the portal room as the ghost's reaction to the message's event, and goes when Teams no longer lists it", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jo', 'Rui');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);

		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		const [reaction, ...others] = await waitForReactions(guest, room, 1);

		expect(others).toEqual([]);
		expect(reaction).toEqual({
			eventId: expect.any(String),
			sender: room.ghostUserId,
			relatesTo: shown?.eventId,
			key: '👍'
		});

		await stack().simulator.removeReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		await waitUntil(
			async () => (await guest.user.matrix.fetchReactions(room.roomId)).length === 0,
			'the reaction taken back'
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a reaction to the internal user's message, a legacy type as its emoji, a lone emoji with its presentation selector, and leaves out what is not one emoji", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'kai', 'Sol');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, 'Une question de Kai');
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, 'heart');
		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, 'custom');
		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, 'ok👍');
		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, '☺');
		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, 'laugh');
		const reactions = await waitForReactions(guest, room, 3);

		expect(reactions.map(({ relatesTo, key }) => ({ relatesTo, key }))).toEqual([
			{ relatesTo: asked, key: RED_HEART },
			{ relatesTo: asked, key: '☺️' },
			{ relatesTo: asked, key: '😆' }
		]);
	});

	it('shows the reactions a message holds with its first relay, and none on a message the bridge did not carry', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'max', 'Una');
		// A message with nothing the bridge shows, neither text nor an image nor a file, does not cross.
		const empty = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p></p>');
		await stack().simulator.addReaction(chat.id, empty.messageId, teamsUser.id, '😢');
		const later = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p></p>');
		await stack().simulator.addReaction(chat.id, later.messageId, teamsUser.id, '👍');
		// The writer fills the message in, as Teams did when a pasted image came after its message.
		await stack().simulator.updateMessage(chat.id, later.messageId, '<p>Enfin</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const [reaction, ...others] = await waitForReactions(guest, room, 1);

		expect(others).toEqual([]);
		expect(reaction).toMatchObject({ relatesTo: shown?.eventId, key: '👍' });
	});

	it("shows a reaction of the internal user's own Teams account under their own Matrix account, never as a ghost's", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'lia', 'Tom');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.addReaction(chat.id, posted.messageId, guest.teamsUserId, 'like');
		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '😮');
		const reactions = await waitForReactions(guest, room, 2);

		expect(reactions).toHaveLength(2);
		expect(reactions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ sender: guest.user.matrix.userId, key: '👍' }),
				expect.objectContaining({ sender: room.ghostUserId, key: '😮' })
			])
		);
	});

	it('does not show a reaction to a message whose event was redacted in the portal room', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'noa', 'Vic');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, 'Un message que Noa retire');
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		// A deletion in Twake Chat does not reach Teams, whose members can still react to the message.
		await guest.user.matrix.redact(room.roomId, asked);

		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, '👍');
		const notShown = await waitForLogLine(stack(), sent, 'reaction not shown');
		// The first handling is the bridge's own send's; the second, the reaction's.
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);

		expect(notShown).toMatchObject({ reason: 'event redacted', eventId: asked });
		expect(handled).toMatchObject({ outcome: 'unsupported' });
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a reaction to a message of which only the bridge bot's notice crossed, on that notice", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ola', 'Wim');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG, readable: false }
		]);
		const room = await joinPortalRoom(guest);
		const [notice] = await waitForNotices(stack(), guest, room);

		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		const [reaction, ...others] = await waitForReactions(guest, room, 1);

		expect(others).toEqual([]);
		expect(reaction).toMatchObject({ relatesTo: notice?.eventId, key: '👍' });
	});
});

// The room's reactions, once there are as many as expected.
async function waitForReactions(
	guest: LinkedGuest,
	room: JoinedRoom,
	expected: number
): Promise<TimelineReaction[]> {
	return waitForValue(async () => {
		const reactions = await guest.user.matrix.fetchReactions(room.roomId);
		return reactions.length >= expected ? reactions : null;
	}, `${expected} reaction(s) in the portal room`);
}
