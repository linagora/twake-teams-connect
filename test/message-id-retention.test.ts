import { afterEach, describe, expect, it } from 'vitest';

import { expectPortalRoomClosedForNoLink } from './harness/closed-rooms.js';
import { askBot, hideIssuedTokens } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import {
	findLogLines,
	waitForEventLogLine,
	waitForLogLine,
	waitForLogLines
} from './harness/log-lines.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices,
	waitForRedacted,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import {
	ageChatIds,
	ageNotifications,
	countChatIds,
	countMessageIds,
	fetchSendState
} from './harness/postgres.js';
import type { ServiceEnv } from './harness/service-process.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// No retention by default: one of a second lets a test see what is left once it is over.
const SHORT_RETENTION = { MESSAGE_ID_RETENTION_SECONDS: '1' };
const REACTION_NOT_SENT = 'Votre réaction à ce message n’a pas pu être transmise à Teams.';
const CHANGE_TOO_OLD =
	'Ce message est trop ancien pour que la passerelle le modifie ou le supprime dans Teams : s’il y est arrivé, vos interlocuteurs Teams le voient toujours tel qu’il était.';
const HANDLED = 'notification handled';
const PINO_ERROR = 50;

describe('the ids of the messages that crossed', () => {
	const stack = useStack({ internalUsers: ['ada', 'ben', 'cleo', 'dora', 'emil', 'fay'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it('go with their portal room once no link reads the chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ada', 'Hana');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 2);
		const sent = await guest.user.matrix.sendText(room.roomId, 'Bien reçu');
		await waitForTeamsCopy(stack(), chat.id, guest, sent);
		expect(await countChatIds(stack().databaseUrl, chat.id)).toBeGreaterThan(0);

		await askBot(stack(), guest.user, guest.roomId, 'unlink');
		await expectPortalRoomClosedForNoLink(stack(), room.roomId, [
			room.ghostUserId,
			guest.user.matrix.userId
		]);

		await waitUntil(
			async () => (await countChatIds(stack().databaseUrl, chat.id)) === 0,
			'no id of the chat left'
		);
	});

	it('live as long as their portal room, so that a message deleted in Teams years after it crossed disappears from Twake Chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'emil', 'Mona');
		const greeting = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 2);
		const ids = await countChatIds(stack().databaseUrl, chat.id);

		await restartOnceAged(stack(), chat.id, 730);
		const idsLeft = await countChatIds(stack().databaseUrl, chat.id);
		await stack().simulator.deleteMessage(chat.id, greeting.messageId);
		const redacted = await waitForRedacted(guest, room, 2);

		expect(idsLeft).toBe(ids);
		expect(redacted.map(({ eventId }) => eventId)).toEqual(shown.map(({ eventId }) => eventId));
	});

	it('go a month after their message was deleted, and leave those of the messages that show', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'fay', 'Nils');
		const { simulator } = stack();
		const deleted = await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 2);
		await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonsoir</p>');
		await waitForContents(guest, room, 3);
		// The send queue holds what the internal user did to the image, by the image's event.
		const image = shown[1]?.eventId ?? '';
		const reaction = await guest.user.matrix.sendReaction(room.roomId, image, '👍');
		await waitForSent(stack(), reaction);
		await waitForSent(stack(), await guest.user.matrix.redact(room.roomId, reaction));
		await simulator.deleteMessage(chat.id, deleted.messageId);
		await waitForRedacted(guest, room, 2);
		await waitUntil(
			async () =>
				findLogLines(stack(), 'messageId', deleted.messageId, HANDLED).some(
					({ outcome }) => outcome === 'deleted'
				),
			'the deletion handled'
		);
		const ids = await countChatIds(stack().databaseUrl, chat.id);

		await restartOnceAged(stack(), chat.id, 29);
		const idsAfter29Days = await countChatIds(stack().databaseUrl, chat.id);
		await restartOnceAged(stack(), chat.id, 2);
		const idsAfter31Days = await countChatIds(stack().databaseUrl, chat.id);

		// Two messages, the image, and the two entries of the send queue; then the message that shows.
		expect([ids, idsAfter29Days, idsAfter31Days]).toEqual([5, 5, 1]);
	});

	it('go once the retention that the bridge admin set is over, and a change of such a message, from Teams or from Twake Chat, then changes nothing, which the bridge bot tells its author in Twake Chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ben', 'Ilse');
		const { simulator } = stack();
		const greeting = await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 2);
		const greetingEvent = shown[0]?.eventId ?? '';
		const asked = await guest.user.matrix.sendText(room.roomId, 'On se voit demain ?');
		const askedInTeams = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		await guest.user.matrix.sendReaction(room.roomId, greetingEvent, '👍');
		await simulator.addReaction(chat.id, askedInTeams, teamsUser.id, '👍');
		await waitUntil(
			async () => Object.values(await countMessageIds(stack().databaseUrl)).every((n) => n > 0),
			'an id in each table that holds some'
		);

		await withShortRetention(stack(), {}, async () => {
			await waitForNoMessageId(stack());
			const inTeams = await simulator.listMessages(chat.id);
			const reactions = await guest.user.matrix.fetchReactions(room.roomId);

			await simulator.editMessage(chat.id, greeting.messageId, '<p>Bonsoir</p>');
			await simulator.addReaction(chat.id, askedInTeams, teamsUser.id, '🎉');
			const fromTeams = [
				await waitForLogLine(stack(), greeting.messageId, HANDLED),
				await waitForLogLine(stack(), askedInTeams, HANDLED)
			];
			await simulator.deleteMessage(chat.id, greeting.messageId);
			await waitForLogLine(stack(), greeting.messageId, HANDLED, 2);
			await guest.user.matrix.sendReaction(room.roomId, greetingEvent, '🎉');
			await waitForNotices(stack(), guest, room, 1);
			await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, 'Et après-demain ?'));
			await waitForNotices(stack(), guest, room, 2);
			await guest.user.matrix.redact(room.roomId, asked);
			const notices = await waitForNotices(stack(), guest, room, 3);

			expect(fromTeams.map(({ outcome }) => outcome)).toEqual(['too_old', 'too_old']);
			expect(await waitForContents(guest, room, 2)).toEqual(shown);
			const reactionsAfter = await guest.user.matrix.fetchReactions(room.roomId);
			expect(reactionsAfter.filter(({ sender }) => sender === room.ghostUserId)).toEqual(
				reactions.filter(({ sender }) => sender === room.ghostUserId)
			);
			expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
				[REACTION_NOT_SENT, greetingEvent],
				[CHANGE_TOO_OLD, asked],
				[CHANGE_TOO_OLD, asked]
			]);
			const askedAfter = (await simulator.listMessages(chat.id)).filter(
				({ fromId }) => fromId === guest.teamsUserId
			);
			expect(askedAfter.map(({ id, body }) => [id, body.content])).toEqual(
				inTeams
					.filter(({ fromId }) => fromId === guest.teamsUserId)
					.map(({ id, body }) => [id, body.content])
			);
			expect(listErrors(stack())).toEqual([]);
		});
	});

	it('gone, let no catch-up show a second time a message that Teams modified since', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cleo', 'Jon');
		const { simulator } = stack();
		const { messageId } = await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 1);

		await withShortRetention(stack(), { RECONCILIATION_SECONDS: '2' }, async () => {
			await waitForNoMessageId(stack());
			const handledBefore = findLogLines(stack(), 'messageId', messageId, HANDLED).length;
			// Graph notifies neither: the next reading of the chat finds the old message, which the
			// reaction modified, beside the new one.
			await simulator.dropNextNotifications(2);
			await simulator.addReaction(chat.id, messageId, teamsUser.id, '👍');
			await simulator.postMessage(chat.id, teamsUser.id, '<p>Du nouveau</p>');
			const handled = await waitForLogLines(stack(), messageId, HANDLED, handledBefore + 2);
			const contents = await waitForContents(guest, room, 1);

			const outcomes = handled.slice(handledBefore).map(({ outcome }) => outcome);
			expect(new Set(outcomes)).toEqual(new Set(['too_old']));
			expect(contents.filter(({ content }) => content['body'] === 'Bonjour')).toEqual(shown);
		});
	});

	it('stay as long as the message waits for its turn or for Teams, however long that takes', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dora', 'Karl');
		const { simulator } = stack();
		await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const other = await addTeamsUser(stack(), 'Lena');
		const otherChat = await simulator.createChat('oneOnOne', [other.id, guest.teamsUserId]);
		await simulator.postMessage(otherChat.id, other.id, '<p>Bonjour</p>');
		const otherRoom = await joinPortalRoom(guest);

		await withShortRetention(stack(), {}, async () => {
			await simulator.scriptFaults('sendMessage', [{ kind: 'rate_limited', retryAfterSeconds: 8 }]);
			const held = await guest.user.matrix.sendText(room.roomId, 'Plus tard');
			await waitForEventLogLine(stack(), held, 'send postponed');
			// A message sent after the one that waits: once its entry is erased, a purge ran while the
			// other, which is older, was due.
			const passing = await guest.user.matrix.sendText(otherRoom.roomId, 'Tout de suite');
			await waitUntil(
				async () => (await fetchSendState(stack().databaseUrl, passing)) === null,
				'the entry of the message that crossed erased'
			);
			const heldState = await fetchSendState(stack().databaseUrl, held);
			await waitUntil(
				async () => (await listSentTexts(stack(), chat.id, guest.teamsUserId)).length > 0,
				'the message that waited in Teams'
			);
			await waitForNoMessageId(stack());

			expect(heldState).toBe('pending');
			expect(await listSentTexts(stack(), otherChat.id, guest.teamsUserId)).toEqual([
				expect.stringContaining('Tout de suite')
			]);
			expect(await listSentTexts(stack(), chat.id, guest.teamsUserId)).toEqual([
				expect.stringContaining('Plus tard')
			]);
		});
	});
});

// Runs the work with the bridge started again with ids it keeps a second, then gives the next test
// the stack's own settings back.
async function withShortRetention(
	stack: Stack,
	env: ServiceEnv,
	work: () => Promise<void>
): Promise<void> {
	await restart(stack, { ...SHORT_RETENTION, ...env });
	try {
		await work();
	} finally {
		await hideIssuedTokens(stack);
		await restart(stack, {});
	}
}

async function restart(stack: Stack, env: ServiceEnv): Promise<void> {
	expect(await stack.stopBridge()).toBe(0);
	await stack.startBridgeAgain(env);
}

// Starts the bridge again with the chat's ids older by the days, and waits for the pass of the purge
// that its start runs, which says so when it erased something: the notifications handled, made a year
// older, give it some until it erased them all.
async function restartOnceAged(stack: Stack, chatId: string, days: number): Promise<void> {
	await hideIssuedTokens(stack);
	expect(await stack.stopBridge()).toBe(0);
	await ageChatIds(stack.databaseUrl, chatId, days);
	await ageNotifications(stack.databaseUrl, 365);
	await stack.startBridgeAgain({});
	await waitUntil(
		async () => parseLogLines(stack.bridge.process).some(({ msg }) => msg === 'message ids erased'),
		'a pass of the purge'
	);
}

async function waitForSent(stack: Stack, eventId: string): Promise<void> {
	await waitUntil(
		async () => (await fetchSendState(stack.databaseUrl, eventId)) === 'sent',
		'the reaction, or its taking back, in Teams'
	);
}

async function waitForNoMessageId(stack: Stack): Promise<void> {
	await waitUntil(
		async () => Object.values(await countMessageIds(stack.databaseUrl)).every((n) => n === 0),
		'every id erased'
	);
}

// An edit of the event to a new text, as a client sends one (Matrix specification v1.19, Event
// replacements).
function makeEdit(eventId: string, text: string): object {
	return {
		msgtype: 'm.text',
		body: `* ${text}`,
		'm.new_content': { msgtype: 'm.text', body: text },
		'm.relates_to': { rel_type: 'm.replace', event_id: eventId }
	};
}

function listErrors(stack: Stack): unknown[] {
	return parseLogLines(stack.bridge.process).filter(({ level }) => Number(level) >= PINO_ERROR);
}

async function listSentTexts(stack: Stack, chatId: string, teamsUserId: string): Promise<string[]> {
	const messages = await stack.simulator.listMessages(chatId);
	return messages.filter(({ fromId }) => fromId === teamsUserId).map(({ body }) => body.content);
}
