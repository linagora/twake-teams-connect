import { afterEach, describe, expect, it } from 'vitest';

import { expectPortalRoomClosedForNoLink } from './harness/closed-rooms.js';
import { askBot, hideIssuedTokens, linkAccount } from './harness/linking.js';
import { FRENCH_OPENING_NOTICE } from './harness/matrix-user.js';
import { fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForInvite,
	waitForRoomMessages
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, waitForLinkCatchUp } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const DAY_MS = 24 * 60 * 60_000;
const CATCH_UP_METRIC = 'teams_connect_catch_ups_total';
const LINKING_READ_LABELS = { reason: 'linking', outcome: 'read' };

// A GIF of one pixel, pasted in a Teams message.
const GIF_IMAGE = {
	contentType: 'image/gif',
	bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
};

// A moment the given days before now, and minutes before that.
function makeDaysAgo(days: number, minutesBefore = 0): Date {
	return new Date(Date.now() - days * DAY_MS - minutesBefore * 60_000);
}

async function countReads(stack: Stack, chatId: string, operation: string): Promise<number> {
	const reads = await stack.simulator.listReads();
	return reads.filter((read) => read.operation === operation && read.chatId === chatId).length;
}

describe('the portal rooms a new link opens', () => {
	const stack = useStack({
		internalUsers: ['ada', 'ben', 'cleo', 'dora', 'emma', 'fanny', 'gaby', 'hana']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it('opens the portal room of a 1:1 active ten days before, with its opening notice and its history, and none for one active forty days before', async () => {
		const unlinked = await addPartnerGuest(stack(), 'ada');
		const hugo = await addTeamsUser(stack(), 'Hugo');
		const ines = await addTeamsUser(stack(), 'Ines');
		const recent = await stack().simulator.createChat(
			'oneOnOne',
			[hugo.id, unlinked.teamsUserId],
			null,
			makeDaysAgo(10, 5)
		);
		const written = `Il y a dix jours ${stack().logGuard.makeCanary()}`;
		const writtenAt = makeDaysAgo(10);
		await stack().simulator.postMessageAt(recent.id, hugo.id, `<p>${written}</p>`, writtenAt);
		const old = await stack().simulator.createChat(
			'oneOnOne',
			[ines.id, unlinked.teamsUserId],
			null,
			makeDaysAgo(40, 5)
		);
		await stack().simulator.postMessageAt(
			old.id,
			ines.id,
			'<p>Il y a quarante jours</p>',
			makeDaysAgo(40)
		);

		const guest = await linkAddedGuest(stack(), unlinked);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[room.ghostUserId, written]
		]);
		expect(shown?.sentAt).toBe(writtenAt.getTime());
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(await countReads(stack(), old.id, 'listRecentMessages')).toBe(0);
		// A chat without a message since the link has no change for the read to list.
		expect(await countReads(stack(), recent.id, 'listMessagesModified')).toBe(0);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("opens the portal room of a group chat active five days before, with each writer's messages", async () => {
		const unlinked = await addPartnerGuest(stack(), 'ben');
		const ines = await addTeamsUser(stack(), 'Ines');
		const jules = await addTeamsUser(stack(), 'Jules');
		const chat = await stack().simulator.createChat(
			'group',
			[ines.id, jules.id, unlinked.teamsUserId],
			'Équipe',
			makeDaysAgo(5, 10)
		);
		await stack().simulator.postMessageAt(
			chat.id,
			ines.id,
			'<p>Une question</p>',
			makeDaysAgo(5, 2)
		);
		await stack().simulator.postMessageAt(
			chat.id,
			jules.id,
			'<p>La réponse</p>',
			makeDaysAgo(5, 1)
		);

		const guest = await linkAddedGuest(stack(), unlinked);
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const messages = await waitForRoomMessages(guest, invite.roomId, 3);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[expect.stringMatching(/^@teams_/u), 'Une question'],
			[expect.stringMatching(/^@teams_/u), 'La réponse']
		]);
		expect(messages[1]?.sender).not.toBe(messages[2]?.sender);
	});

	it('opens the portal room of a recent chat where only the internal user wrote, with their message under their own account after the opening notice', async () => {
		const unlinked = await addPartnerGuest(stack(), 'cleo');
		const jade = await addTeamsUser(stack(), 'Jade');
		const chat = await stack().simulator.createChat(
			'oneOnOne',
			[jade.id, unlinked.teamsUserId],
			null,
			makeDaysAgo(3, 5)
		);
		await stack().simulator.postMessageAt(
			chat.id,
			unlinked.teamsUserId,
			'<p>Mon message</p>',
			makeDaysAgo(3)
		);

		const guest = await linkAddedGuest(stack(), unlinked);
		const room = await joinPortalRoom(guest);
		const messages = await waitForRoomMessages(guest, room.roomId, 2);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[guest.user.matrix.userId, 'Mon message']
		]);
		expect(room.ghostUserId).toMatch(/^@teams_/u);
	});

	it('opens with its opening notice alone the portal room of a recent chat where no message crosses, as when its one message was deleted', async () => {
		const unlinked = await addPartnerGuest(stack(), 'hana');
		const lou = await addTeamsUser(stack(), 'Lou');
		const chat = await stack().simulator.createChat(
			'oneOnOne',
			[lou.id, unlinked.teamsUserId],
			null,
			makeDaysAgo(3, 5)
		);
		const posted = await stack().simulator.postMessageAt(
			chat.id,
			lou.id,
			'<p>Retiré</p>',
			makeDaysAgo(3)
		);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);

		const guest = await linkAddedGuest(stack(), unlinked);
		const room = await joinPortalRoom(guest);
		const messages = await waitForRoomMessages(guest, room.roomId, 1);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE]
		]);
		expect(room.ghostUserId).toMatch(/^@teams_/u);
	});

	it('goes on with the history of a recent chat after Teams throttled the read of an image amid it', async () => {
		const unlinked = await addPartnerGuest(stack(), 'dora');
		const nina = await addTeamsUser(stack(), 'Nina');
		const chat = await stack().simulator.createChat('oneOnOne', [nina.id, unlinked.teamsUserId]);
		await stack().simulator.postMessage(chat.id, nina.id, '<p>Premier</p>');
		await stack().simulator.postMessage(chat.id, nina.id, '<p>Photo</p>', [GIF_IMAGE]);
		await stack().simulator.scriptFaults('readImage', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const guest = await linkAddedGuest(stack(), unlinked);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 3);
		const shown = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(shown.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Premier'],
			['m.text', 'Photo'],
			['m.image', 'image-1.gif']
		]);
		expect(await countReads(stack(), chat.id, 'listRecentMessages')).toBe(2);
	});

	it('invites an internal user who links to the portal room of a group chat that has one already', async () => {
		const first = await linkGuestWithSubscription(stack(), 'emma');
		const second = await addPartnerGuest(stack(), 'fanny');
		const paul = await addTeamsUser(stack(), 'Paul');
		const chat = await stack().simulator.createChat(
			'group',
			[paul.id, first.teamsUserId, second.teamsUserId],
			'Ensemble'
		);
		await stack().simulator.postMessage(chat.id, paul.id, '<p>Bonjour à tous</p>');
		const firstInvite = await waitForInvite(first);
		await first.user.matrix.joinRoom(firstInvite.roomId);
		await waitForRoomMessages(first, firstInvite.roomId, 2);

		const linked = await linkAddedGuest(stack(), second);
		const invite = await waitForInvite(linked);
		const roomMessages = await first.user.matrix.fetchRoomMessages(firstInvite.roomId);

		expect(invite.roomId).toBe(firstInvite.roomId);
		expect(roomMessages.map(({ body }) => body)).toEqual([FRENCH_OPENING_NOTICE, 'Bonjour à tous']);
	});

	it('opens, at a relink, the portal room of a chat started while the account was unlinked, and another for the 1:1 whose room closed at the unlink, each with its messages', async () => {
		const unlinked = await addPartnerGuest(stack(), 'gaby');
		const karl = await addTeamsUser(stack(), 'Karl');
		const lena = await addTeamsUser(stack(), 'Lena');
		const direct = await stack().simulator.createChat('oneOnOne', [karl.id, unlinked.teamsUserId]);
		const guest = await linkAddedGuest(stack(), unlinked);
		await stack().simulator.postMessage(direct.id, karl.id, '<p>Avant</p>');
		const directRoom = await joinPortalRoom(guest);
		await waitForContents(guest, directRoom, 1);
		await askBot(stack(), guest.user, guest.roomId, 'unlink');
		// A link made before the room closes would read the chat, and the room would stay.
		await expectPortalRoomClosedForNoLink(stack(), directRoom.roomId, [
			guest.user.matrix.userId,
			directRoom.ghostUserId
		]);
		const group = await stack().simulator.createChat(
			'group',
			[karl.id, lena.id, unlinked.teamsUserId],
			'Pendant'
		);
		await stack().simulator.postMessage(group.id, lena.id, '<p>Pendant la déconnexion</p>');
		await stack().simulator.postMessage(direct.id, karl.id, '<p>Aussi pendant</p>');
		const { metricsUrl } = stack().bridge;
		const readsBefore = (await fetchMetric(metricsUrl, CATCH_UP_METRIC, LINKING_READ_LABELS)) ?? 0;

		await linkAccount(stack(), guest.user, stack().teams.partner.name);
		await waitForLinkCatchUp(stack(), guest.teamsUserId);
		// The room that closed at the unlink is the old one, which holds none of the new messages.
		const roomIds = new Set<string>();
		const { reopened, started } = await waitForValue(async () => {
			// A room the bridge has not joined them to yet is read once they join it themselves, after
			// which it is no invite of theirs.
			for (const { roomId } of await guest.user.matrix.fetchInvites()) {
				await guest.user.matrix.joinRoom(roomId);
				roomIds.add(roomId);
			}
			const opened = await Promise.all(
				[...roomIds].map(async (roomId) => ({
					roomId,
					messages: await guest.user.matrix.fetchRoomMessages(roomId)
				}))
			);
			const directOpened = opened.find(({ messages }) =>
				messages.some(({ body }) => body === 'Avant')
			);
			const groupOpened = opened.find(({ messages }) =>
				messages.some(({ body }) => body === 'Pendant la déconnexion')
			);
			return directOpened !== undefined &&
				directOpened.messages.length >= 3 &&
				groupOpened !== undefined &&
				groupOpened.messages.length >= 2
				? { reopened: directOpened, started: groupOpened }
				: null;
		}, 'the two rooms the link opened, with their messages');

		expect(reopened.roomId).not.toBe(directRoom.roomId);
		expect(reopened.messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[directRoom.ghostUserId, 'Avant'],
			[directRoom.ghostUserId, 'Aussi pendant']
		]);
		expect(started.messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[expect.stringMatching(/^@teams_/u), 'Pendant la déconnexion']
		]);
		expect(await fetchMetric(metricsUrl, CATCH_UP_METRIC, LINKING_READ_LABELS)).toBe(
			readsBefore + 1
		);
	});
});
