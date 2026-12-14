import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { OPENING_NOTICE, type TimelineMessage } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite
} from './harness/portal-rooms.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

describe('the opening notice of a portal room', () => {
	const stack = useStack({
		internalUsers: ['ada', 'ben', 'cleo', 'dora', 'emma', 'fanny'],
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		getHomeserverProxy(stack()).setSendFault('none');
	});

	it("comes first in a 1:1's portal room, before its history and the message that opens it, at the millisecond before the history, and once", async () => {
		const unlinked = await addPartnerGuest(stack(), 'ada');
		const hugo = await addTeamsUser(stack(), 'Hugo');
		const chat = await stack().simulator.createChat('oneOnOne', [hugo.id, unlinked.teamsUserId]);
		const earlier = await stack().simulator.postMessage(chat.id, hugo.id, '<p>Avant</p>');
		const guest = await linkAddedGuest(stack(), unlinked);

		await stack().simulator.postMessage(chat.id, hugo.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 2);
		await stack().simulator.postMessage(chat.id, hugo.id, '<p>Ensuite</p>');
		await waitForContents(guest, room, 3);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);
		const [notice] = await guest.user.matrix.fetchMessageContents(room.roomId, stack().botUserId);

		expect(messages.map(({ sender, msgtype, body }) => [sender, msgtype, body])).toEqual([
			[stack().botUserId, 'm.notice', OPENING_NOTICE],
			[room.ghostUserId, 'm.text', 'Avant'],
			[room.ghostUserId, 'm.text', 'Maintenant'],
			[room.ghostUserId, 'm.text', 'Ensuite']
		]);
		expect(notice?.sentAt).toBe((await fetchTeamsTime(stack(), chat.id, earlier.messageId)) - 1);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("comes first in a group chat's portal room, before the message that opens it, and once", async () => {
		const unlinked = await addPartnerGuest(stack(), 'ben');
		const ines = await addTeamsUser(stack(), 'Ines');
		const jules = await addTeamsUser(stack(), 'Jules');
		const chat = await stack().simulator.createChat(
			'group',
			[ines.id, jules.id, unlinked.teamsUserId],
			'Équipe'
		);
		const guest = await linkAddedGuest(stack(), unlinked);

		await stack().simulator.postMessage(chat.id, ines.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await waitForRoomMessages(guest, invite.roomId, 2);
		await stack().simulator.postMessage(chat.id, jules.id, '<p>Salut</p>');
		const messages = await waitForRoomMessages(guest, invite.roomId, 3);

		expect(messages.map(({ sender, msgtype, body }) => [sender, msgtype, body])).toEqual([
			[stack().botUserId, 'm.notice', OPENING_NOTICE],
			[expect.stringMatching(/^@teams_/u), 'm.text', 'Bonjour'],
			[expect.stringMatching(/^@teams_/u), 'm.text', 'Salut']
		]);
	});

	it('comes first in the portal room the chat command opens, before the internal user writes, and once', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'cleo');
		const { partner } = stack().teams;
		const email = `erin-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		const erinName = `Erin ${stack().logGuard.makeCanary()}`;
		const erin = await stack().simulator.addUser(partner.id, email, 'Member', [], erinName);

		await askBot(stack(), guest.user, guest.roomId, `chat ${email}`);
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await guest.user.matrix.sendText(invite.roomId, 'Bonjour');
		const [chat] = await stack().simulator.listChatsOf(erin);
		await stack().simulator.postMessage(chat?.id ?? '', erin, '<p>Salut</p>');
		const messages = await waitForRoomMessages(guest, invite.roomId, 3);

		expect(messages.map(({ sender, msgtype, body }) => [sender, msgtype, body])).toEqual([
			[stack().botUserId, 'm.notice', OPENING_NOTICE],
			[guest.user.matrix.userId, 'm.text', 'Bonjour'],
			[invite.inviter, 'm.text', 'Salut']
		]);
	});

	it('holds back the message that opens a portal room while the homeserver fails the opening notice, then comes first, once', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dora', 'Jade');
		const proxy = getHomeserverProxy(stack());
		proxy.setSendFault({ body: OPENING_NOTICE, times: 1, answer: 'server_error' });
		const faulted = proxy.countFaultedSends();

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, OPENING_NOTICE],
			[room.ghostUserId, 'Bonjour']
		]);
		expect(proxy.countFaultedSends()).toBe(faulted + 1);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'notification postponed' && line['reason'] === 'notice failed'
			)
		).toHaveLength(1);
	});

	it('stops once the internal user writes first in a portal room the homeserver failed it in, after whose message it would come', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'emma', 'Karl');
		const proxy = getHomeserverProxy(stack());
		proxy.setSendFault({ body: OPENING_NOTICE, times: 1000, answer: 'server_error' });
		const faulted = proxy.countFaultedSends();

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		await waitUntil(async () => proxy.countFaultedSends() > faulted, 'a failed opening notice');
		const room = await joinPortalRoom(guest);
		const answer = await guest.user.matrix.sendText(room.roomId, 'Salut');
		await waitUntil(
			async () =>
				parseLogLines(stack().bridge.process).some(
					(line) => line['eventId'] === answer && line['msg'] === 'message queued'
				),
			"the internal user's message queued"
		);
		proxy.setSendFault('none');
		await waitForContents(guest, room, 1);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[guest.user.matrix.userId, 'Salut'],
			[room.ghostUserId, 'Bonjour']
		]);
	});

	it('logs a refusal for good of the opening notice and lets the portal room go on without it, which no later message tries again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'fanny', 'Lena');
		const proxy = getHomeserverProxy(stack());
		proxy.setSendFault({ body: OPENING_NOTICE, times: 1000, answer: 'forbidden' });
		const faulted = proxy.countFaultedSends();

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Encore</p>');
		await waitForContents(guest, room, 2);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[room.ghostUserId, 'Bonjour'],
			[room.ghostUserId, 'Encore']
		]);
		expect(proxy.countFaultedSends()).toBe(faulted + 1);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) =>
					line['msg'] === 'opening notice not sent' &&
					line['roomId'] === room.roomId &&
					line['status'] === 403
			)
		).toHaveLength(1);
	});
});

// When Teams created the chat's message, in milliseconds.
async function fetchTeamsTime(stack: Stack, chatId: string, messageId: string): Promise<number> {
	const messages = await stack.simulator.listMessages(chatId);
	const message = messages.find(({ id }) => id === messageId);
	if (message === undefined) throw new Error('No such message in the chat');
	return Date.parse(message.createdDateTime);
}

// The room's messages, whoever sent them, once there are as many as expected.
async function waitForRoomMessages(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineMessage[]> {
	return waitForValue(
		async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(roomId);
			return messages.length >= expected ? messages : null;
		},
		`${String(expected)} messages in the portal room`
	);
}
