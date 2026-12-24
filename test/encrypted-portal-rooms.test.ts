import { afterEach, describe, expect, it } from 'vitest';

import { parseLogLines } from './harness/log-guard.js';
import { waitForEventLogLine, waitForLogLine } from './harness/log-lines.js';
import { askBot, hideIssuedTokens } from './harness/linking.js';
import {
	addTeamsUser,
	changePowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForInvite,
	waitForMessages,
	waitForNotices
} from './harness/portal-rooms.js';
import { getHomeserverProxy, useStack } from './harness/stack.js';

// The bridge bot's notice once it found a portal room encrypted (#12).
const ROOM_ENCRYPTED =
	'Ce salon est désormais chiffré de bout en bout : la passerelle ne peut plus lire ses messages, et ne relaie plus cette discussion avec Microsoft Teams, dans un sens comme dans l’autre.';

describe('an encrypted portal room', () => {
	const stack = useStack({
		internalUsers: ['chloe', 'denis', 'emma'],
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and the rooms of a later test come out unencrypted.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		getHomeserverProxy(stack()).setCreatedRoomsEncrypted(false);
	});

	it('that a member given the power encrypts is relayed no more, in either direction, opens no more on the chat command, and the bridge bot says so', async () => {
		const chloe = await linkGuestWithSubscription(stack(), 'chloe');
		// A member of the guest link's tenant, whom the chat command can name.
		const grace = await addTeamsUser(stack(), 'Grace', stack().teams.partner);
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, chloe.teamsUserId]);
		const first = await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(chloe);
		await chloe.user.matrix.joinRoom(invite.roomId);
		await waitForMessages(chloe, invite);
		// The homeserver answered the creator's read that the new room holds no encryption event.
		const unread = parseLogLines(stack().bridge.process).filter(
			(line) =>
				line['roomId'] === invite.roomId && line['msg'] === 'portal room encryption not read'
		);
		expect(unread).toEqual([]);
		const room = { roomId: invite.roomId, ghostUserId: invite.inviter };
		// The room's creator raises chloe to its own level, which lets her encrypt the room.
		await changePowerLevels(stack(), room.ghostUserId, room.roomId, (levels) => ({
			...levels,
			users: { ...levels.users, [chloe.user.matrix.userId]: 100 }
		}));

		await chloe.user.matrix.sendState(room.roomId, 'm.room.encryption', {
			algorithm: 'm.megolm.v1.aes-sha2'
		});

		const notices = await waitForNotices(stack(), chloe, room);
		expect(notices.map(({ body }) => body)).toEqual([ROOM_ENCRYPTED]);
		const after = await stack().simulator.postMessage(chat.id, grace.id, '<p>Après</p>');
		const handled = await waitForLogLine(stack(), after.messageId, 'notification handled');
		expect(handled['outcome']).toBe('encrypted');
		await stack().simulator.deleteMessage(chat.id, first.messageId);
		const deleted = await waitForLogLine(stack(), first.messageId, 'notification handled', 2);
		expect(deleted['outcome']).toBe('encrypted');
		const word = stack().logGuard.makeCanary();
		const eventId = await chloe.user.matrix.sendText(room.roomId, word);
		await waitForEventLogLine(
			stack(),
			eventId,
			'event of an encrypted portal room not sent to Teams'
		);
		const shown = await chloe.user.matrix.fetchMessages(room.roomId, room.ghostUserId);
		expect(shown.map(({ body }) => body)).toEqual(['Bonjour']);
		const sent = await stack().simulator.listMessages(chat.id);
		expect(sent.filter(({ body }) => body.content.includes(word))).toEqual([]);
		const answer = await askBot(stack(), chloe.user, chloe.roomId, `chat ${grace.email}`);
		expect(answer).toBe(
			`Le salon de votre discussion Teams avec ${grace.email} est chiffré de bout en bout : la passerelle ne le relaie plus.`
		);
	});

	it("of a 1:1 that the homeserver encrypted as it created it shows the bridge bot's notice alone", async () => {
		const denis = await linkGuestWithSubscription(stack(), 'denis');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, denis.teamsUserId]);
		getHomeserverProxy(stack()).setCreatedRoomsEncrypted(true);

		const posted = await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');

		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled');
		expect(handled['outcome']).toBe('encrypted');
		const room = await joinPortalRoom(denis);
		await waitForNotices(stack(), denis, room);
		const messages = await denis.user.matrix.fetchRoomMessages(room.roomId);
		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, ROOM_ENCRYPTED]
		]);
	});

	it("of a group chat that the homeserver encrypted as it created it shows the notice alone too, and follows no change of its members, nor of the chat's topic", async () => {
		const emma = await linkGuestWithSubscription(stack(), 'emma');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const chat = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, emma.teamsUserId],
			'Projet'
		);
		getHomeserverProxy(stack()).setCreatedRoomsEncrypted(true);

		const posted = await stack().simulator.postMessage(chat.id, nora.id, '<p>Bonjour à tous</p>');

		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled');
		expect(handled['outcome']).toBe('encrypted');
		const room = await joinPortalRoom(emma);
		await waitForNotices(stack(), emma, room);
		const messages = await emma.user.matrix.fetchRoomMessages(room.roomId);
		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, ROOM_ENCRYPTED]
		]);
		const piet = await addTeamsUser(stack(), 'Piet');
		const changed = await stack().simulator.changeMembers(chat.id, { added: [piet.id] });
		const followed = await waitForLogLine(stack(), changed.messageId, 'notification handled');
		expect(followed['outcome']).toBe('encrypted');
		const retitled = await stack().simulator.changeTopic(chat.id, 'Autre projet');
		const kept = await waitForLogLine(stack(), retitled.messageId, 'notification handled');
		expect(kept['outcome']).toBe('encrypted');
		expect(await emma.user.matrix.fetchRoomName(room.roomId)).toBe('Projet');
	});
});
