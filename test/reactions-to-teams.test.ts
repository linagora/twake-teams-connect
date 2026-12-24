import { afterEach, describe, expect, it } from 'vitest';

import { computeDigest } from '../src/modules/bridging/message-map.js';
import { hideIssuedTokens } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { waitForLogLine } from './harness/log-lines.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import { fetchSendState, saveRelayedReaction } from './harness/postgres.js';
import type { ChatMessage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const REACTION_NOT_SENT = 'Votre réaction à ce message n’a pas pu être transmise à Teams.';
const REACTION_NOT_TAKEN_BACK =
	'Votre réaction à ce message n’a pas pu être retirée dans Teams : retirez-la depuis Teams.';

describe('a reaction an internal user sets in a 1:1 portal room', () => {
	const stack = useStack({
		internalUsers: ['noe', 'oda', 'pim', 'qui', 'ray', 'sia', 'tim', 'val']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("shows on the Teams message from the link's account, comes back as no ghost's, and goes when the internal user takes it back", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'noe', 'Vic');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);

		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		const reacted = await waitForTeamsMessage(
			stack(),
			chat.id,
			posted.messageId,
			(message) => message.reactions.length > 0
		);

		expect(reacted.reactions).toEqual([{ reactionType: '👍', fromId: guest.teamsUserId }]);
		// Teams notified the message, updated, and the bridge read it, changing nothing: the internal
		// user's reaction stays theirs alone.
		await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(line) =>
						line['msg'] === 'notification handled' &&
						line['messageId'] === posted.messageId &&
						line['outcome'] === 'unsupported'
				) ?? null,
			"the notification of the internal user's reaction handled"
		);
		const reactions = await guest.user.matrix.fetchReactions(room.roomId);
		expect(reactions.map(({ sender }) => sender)).toEqual([guest.user.matrix.userId]);

		await guest.user.matrix.redact(room.roomId, reaction);
		await waitForTeamsMessage(
			stack(),
			chat.id,
			posted.messageId,
			(message) => message.reactions.length === 0
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('stays in the room when the internal user takes it back in Teams, where the bridge redacts nothing of what it set', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'tim', 'Bea');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		await waitForTeamsMessage(
			stack(),
			chat.id,
			posted.messageId,
			(message) => message.reactions.length > 0
		);
		// The bridge reads the message its own reaction changed, and shows nothing of it.
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		await stack().simulator.removeReaction(chat.id, posted.messageId, guest.teamsUserId, '👍');
		const takenBack = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		expect(takenBack).toMatchObject({ outcome: 'unsupported' });
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([
			{ eventId: reaction, sender: guest.user.matrix.userId, relatesTo: shown?.eventId, key: '👍' }
		]);
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('stays in the room while Teams lists it, even once the bridge recorded it as a reaction shown from Teams', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'val', 'Cal');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		await waitUntil(
			async () => (await fetchSendState(stack().databaseUrl, reaction)) === 'sent',
			'the reaction set in Teams'
		);
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		// What the bridge records of a reaction it took for one added in Teams, as when it read the
		// message before it recorded the reaction it had just set.
		await saveRelayedReaction(stack().databaseUrl, {
			teamsChatId: chat.id,
			teamsMessageId: posted.messageId,
			teamsUserId: guest.teamsUserId.toLowerCase(),
			reactionKey: computeDigest('👍'),
			eventId: reaction
		});

		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '😮');
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);
		const reactions = await guest.user.matrix.fetchReactions(room.roomId);

		expect(reactions.map(({ sender, key }) => [sender, key])).toEqual([
			[guest.user.matrix.userId, '👍'],
			[room.ghostUserId, '😮']
		]);
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toEqual([]);
	});

	it('answers a reaction to an event the bridge did not carry with a notice in reply to that event', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'oda', 'Wil');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'refused' }]);
		await guest.user.matrix.sendText(room.roomId, 'Refusé');
		const [refusal] = await waitForNotices(stack(), guest, room);

		await guest.user.matrix.sendReaction(room.roomId, refusal?.eventId ?? '', '👍');
		const notice = await waitForValue(async () => {
			const notices = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
			return notices.find(({ body }) => body === REACTION_NOT_SENT) ?? null;
		}, 'the notice that the reaction did not reach Teams');

		expect(notice.inReplyTo).toBe(refusal?.eventId);
	});

	it('answers a reaction Teams refuses with a notice in reply to the message', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'pim', 'Xan');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('setReaction', [{ kind: 'refused' }]);

		await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		const [notice, ...others] = await waitForNotices(stack(), guest, room);

		expect(others).toEqual([]);
		expect(notice).toEqual({
			eventId: expect.any(String),
			body: REACTION_NOT_SENT,
			inReplyTo: shown?.eventId
		});
		await waitUntil(
			async () =>
				(await stack().simulator.listMessages(chat.id)).every(
					(message) => message.id !== posted.messageId || message.reactions.length === 0
				),
			'no reaction in Teams'
		);
	});

	it('answers a reaction whose key is not one emoji with a notice, and calls Teams for none', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'qui', 'Yan');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);

		await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '+1');
		const [notice] = await waitForNotices(stack(), guest, room);

		expect(notice).toMatchObject({ body: REACTION_NOT_SENT, inReplyTo: shown?.eventId });
		const message = await waitForTeamsMessage(stack(), chat.id, posted.messageId, () => true);
		expect(message.reactions).toEqual([]);
	});

	it('answers a taking back Teams refuses with a notice in reply to the message', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ray', 'Zoe');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		await waitForTeamsMessage(
			stack(),
			chat.id,
			posted.messageId,
			(message) => message.reactions.length > 0
		);
		await stack().simulator.scriptFaults('unsetReaction', [{ kind: 'refused' }]);

		await guest.user.matrix.redact(room.roomId, reaction);
		const [notice, ...others] = await waitForNotices(stack(), guest, room);

		expect(others).toEqual([]);
		expect(notice).toMatchObject({ body: REACTION_NOT_TAKEN_BACK, inReplyTo: shown?.eventId });
	});

	it('sets nothing and says nothing of a reaction taken back before its turn', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'sia', 'Abe');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		// Teams throttles the reaction, which then waits its next turn while it is taken back.
		await stack().simulator.scriptFaults('setReaction', [
			{ kind: 'rate_limited', retryAfterSeconds: 2 }
		]);

		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		const redaction = await guest.user.matrix.redact(room.roomId, reaction);
		await waitUntil(
			async () =>
				(await fetchSendState(stack().databaseUrl, reaction)) === 'failed' &&
				(await fetchSendState(stack().databaseUrl, redaction)) === 'failed',
			'the reaction and its taking back ended'
		);

		const message = await waitForTeamsMessage(stack(), chat.id, posted.messageId, () => true);
		expect(message.reactions).toEqual([]);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});
});

// The Teams message, once it holds what the test waits for.
async function waitForTeamsMessage(
	stack: Stack,
	chatId: string,
	messageId: string,
	isReady: (message: ChatMessage) => boolean
): Promise<ChatMessage> {
	return waitForValue(async () => {
		const messages = await stack.simulator.listMessages(chatId);
		const message = messages.find(({ id }) => id === messageId);
		return message !== undefined && isReady(message) ? message : null;
	}, 'the Teams message');
}
