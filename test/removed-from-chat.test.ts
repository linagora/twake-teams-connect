import { afterEach, describe, expect, it } from 'vitest';

import {
	actAsBridgeBot,
	expectPortalRoomClosedForRemoval,
	findMembership,
	waitForMembersAsBot
} from './harness/closed-rooms.js';
import { hideIssuedTokens } from './harness/linking.js';
import { findLogLines, waitForLogLine, waitForRoomLogLine } from './harness/log-lines.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	startGroup,
	waitForContents,
	waitForGhosts,
	waitForInvite
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { linkBothAccounts } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

describe('a linked internal user whom Teams removes from a group chat', () => {
	const stack = useStack({ internalUsers: ['kai', 'lea', 'mia', 'noa', 'otis', 'pia', 'quinn'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('keeps the portal room, closed with its history, when they were the only linked member, and has the chat open another once they are added back and a message comes', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'kai');
		const jon = await addTeamsUser(stack(), 'Jon');
		const lou = await addTeamsUser(stack(), 'Lou');
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, lou.id, guest.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const ghostIds = await waitForGhosts(guest.user.matrix, invite.roomId, 2);
		await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(invite.roomId);
			return messages.some(({ body }) => body === 'Bonjour') ? messages : null;
		}, "Jon's message in the portal room");

		const removal = await stack().simulator.changeMembers(chat.id, {
			removed: [guest.teamsUserId]
		});

		await expectPortalRoomClosedForRemoval(
			stack(),
			invite.roomId,
			guest.user.matrix.userId,
			ghostIds
		);
		const kept = await guest.user.matrix.fetchRoomMessages(invite.roomId);
		const handled = await waitForLogLine(stack(), removal.messageId, 'notification handled');
		const reviewed = await waitForRoomLogLine(stack(), invite.roomId, 'portal room reviewed');

		await stack().simulator.changeMembers(chat.id, { added: [guest.teamsUserId] });
		await stack().simulator.postMessage(chat.id, jon.id, '<p>De retour</p>');
		const another = await waitForInvite(guest);
		const afterwards = await guest.user.matrix.fetchRoomMessages(invite.roomId);

		expect(kept.map(({ body }) => body)).toContain('Bonjour');
		expect(afterwards.map(({ body }) => body)).not.toContain('De retour');
		expect(handled).toMatchObject({ outcome: 'refused', reason: 'read REFUSED' });
		expect(reviewed).toMatchObject({ outcome: 'closed' });
		expect(another.roomId).not.toBe(invite.roomId);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('leaves the portal room open, and takes them out of it, when another linked member still reads the chat', async () => {
		const first = await linkGuestWithSubscription(stack(), 'lea');
		const second = await linkGuestWithSubscription(stack(), 'mia');
		const jon = await addTeamsUser(stack(), 'Jon');
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, first.teamsUserId, second.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(first);
		await first.user.matrix.joinRoom(invite.roomId);
		await second.user.matrix.joinRoom((await waitForInvite(second)).roomId);
		const [ghostUserId] = await waitForGhosts(first.user.matrix, invite.roomId, 1);

		await stack().simulator.changeMembers(chat.id, { removed: [first.teamsUserId] });

		const members = await waitForMembersAsBot(
			stack(),
			invite.roomId,
			(listed) => findMembership(listed, first.user.matrix.userId) === 'leave',
			'the removed user out of the room'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Encore</p>');
		await waitForContents(second, { roomId: invite.roomId, ghostUserId: ghostUserId ?? '' }, 2);
		const notices = await actAsBridgeBot(stack()).fetchNotices(invite.roomId, stack().botUserId);

		expect(findMembership(members, second.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
		expect(notices).toEqual([]);
	});

	it('closes nothing when Teams refuses the read of a message but the account still reads the chat', async () => {
		const { guest, chat, roomId, grace } = await startGroup(stack(), 'noa');
		const ghostIds = await waitForGhosts(guest.user.matrix, roomId, 2);
		await stack().simulator.scriptFaults('readMessage', [{ kind: 'forbidden' }]);

		const refused = await stack().simulator.postMessage(chat.id, grace.id, '<p>Refusé</p>');
		const handled = await waitForLogLine(stack(), refused.messageId, 'notification handled');
		const reviewed = await waitForRoomLogLine(stack(), roomId, 'portal room reviewed');
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Après</p>');
		await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(roomId);
			return messages.some(({ body }) => body === 'Après') ? messages : null;
		}, 'the next message in the portal room');
		const members = await guest.user.matrix.fetchMembers(roomId);
		const notices = await actAsBridgeBot(stack()).fetchNotices(roomId, stack().botUserId);

		expect(handled).toMatchObject({ outcome: 'refused', reason: 'read REFUSED' });
		expect(reviewed).toMatchObject({ outcome: 'followed' });
		expect(notices).toEqual([]);
		expect(findMembership(members, stack().botUserId)).toBe('join');
		for (const ghostId of ghostIds) expect(findMembership(members, ghostId)).toBe('join');
	});

	it("leaves a 1:1's portal room alone when Teams refuses the read of a message, which nobody leaves", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'otis', 'Rita');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('readMessage', [{ kind: 'forbidden' }]);

		const refused = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Refusé</p>');
		const failed = await waitForLogLine(stack(), refused.messageId, 'notification failed');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Après</p>');
		await waitForContents(guest, room, 2);

		expect(failed).toMatchObject({ outcome: 'failed', reason: 'read REFUSED' });
		expect(findLogLines(stack(), 'roomId', room.roomId, 'portal room reviewed')).toEqual([]);
	});

	it("leaves a group's portal room alone and keeps the failure when the refusal is no 403, as a change of Graph's format would make for every message", async () => {
		const { guest, chat, roomId, grace } = await startGroup(stack(), 'pia');
		await stack().simulator.scriptFaults('readMessage', [{ kind: 'refused' }]);

		const refused = await stack().simulator.postMessage(chat.id, grace.id, '<p>Refusé</p>');
		const failed = await waitForLogLine(stack(), refused.messageId, 'notification failed');
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Après</p>');
		await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(roomId);
			return messages.some(({ body }) => body === 'Après') ? messages : null;
		}, 'the next message in the portal room');

		expect(failed).toMatchObject({ outcome: 'failed', reason: 'read REFUSED' });
		expect(findLogLines(stack(), 'roomId', roomId, 'portal room reviewed')).toEqual([]);
	});

	it("closes a group's portal room when one of the user's links is listed without its account and the other meets a chat Teams does not find", async () => {
		const user = await stack().registerInternalUser('quinn');
		const { guest } = await linkBothAccounts(stack(), user);
		const jon = await addTeamsUser(stack(), 'Jon');
		const lou = await addTeamsUser(stack(), 'Lou');
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, lou.id, guest.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await user.matrix.joinRoom(invite.roomId);
		const ghostIds = await waitForGhosts(user.matrix, invite.roomId, 2);

		await stack().simulator.changeMembers(chat.id, { removed: [guest.teamsUserId] });

		await expectPortalRoomClosedForRemoval(stack(), invite.roomId, user.matrix.userId, ghostIds);
	});
});
