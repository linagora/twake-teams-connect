import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine, waitForLogLines } from './harness/log-lines.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForInvite,
	type JoinedRoom,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';

// Opens a group chat's portal room with the first message of one of its Teams users, and joins the
// internal user to it.
async function openGroupRoom(
	stack: Stack,
	guest: LinkedGuest,
	writer: TeamsUser,
	others: readonly TeamsUser[],
	topic: string
): Promise<{ readonly chatId: string; readonly room: JoinedRoom }> {
	const chat = await stack.simulator.createChat(
		'group',
		[writer.id, ...others.map(({ id }) => id), guest.teamsUserId],
		topic
	);
	await stack.simulator.postMessage(chat.id, writer.id, '<p>Bonjour</p>');
	return { chatId: chat.id, room: await joinPortalRoom(guest) };
}

describe("a group chat's topic", () => {
	const stack = useStack({
		internalUsers: ['rosa', 'sven', 'tess', 'ugo', 'vera', 'wade', 'xena']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// The bridge bot, which created the room, reads all of its history, where the internal user reads
	// it from their invite on.
	function actAsBot(): TestMatrixUser {
		return TestMatrixUser.actingAs(
			stack().homeserverUrl,
			stack().appserviceToken,
			stack().botUserId
		);
	}

	it("renames the chat's portal room, once, as the bridge bot, when a member changes it in Teams", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'rosa');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const { chatId, room } = await openGroupRoom(stack(), guest, grace, [hedy], 'Équipe');
		// The topic is a canary: logs and the database never hold it.
		const topic = `Projet ${stack().logGuard.makeCanary()}`;

		const changed = await stack().simulator.changeTopic(chatId, topic);
		const handled = await waitForLogLine(stack(), changed.messageId, 'notification handled');
		// Graph notifies the same change again, through the same or another subscription.
		await stack().simulator.repeatNotification(chatId, changed.messageId);
		const repeated = await waitForLogLine(stack(), changed.messageId, 'notification handled', 2);

		expect(handled['outcome']).toBe('renamed');
		expect(repeated['outcome']).toBe('duplicate');
		expect(await guest.user.matrix.fetchRoomName(room.roomId)).toBe(topic);
		expect(await actAsBot().fetchRoomNameEvents(room.roomId)).toEqual([
			{ sender: stack().botUserId, name: 'Équipe' },
			{ sender: stack().botUserId, name: topic }
		]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('renames the room once when the subscriptions of two linked members both report the change', async () => {
		const vera = await linkGuestWithSubscription(stack(), 'vera');
		const wade = await linkGuestWithSubscription(stack(), 'wade');
		const maya = await addTeamsUser(stack(), 'Maya');
		const chat = await stack().simulator.createChat(
			'group',
			[maya.id, vera.teamsUserId, wade.teamsUserId],
			'Duo'
		);
		await stack().simulator.postMessage(chat.id, maya.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(vera);
		const topic = `Projet ${stack().logGuard.makeCanary()}`;

		const changed = await stack().simulator.changeTopic(chat.id, topic);

		// Each subscription notifies the change: one notification renames the room, the other finds it
		// renamed.
		const handled = await waitForLogLines(stack(), changed.messageId, 'notification handled', 2);
		expect(new Set(handled.map(({ outcome }) => outcome))).toEqual(
			new Set(['renamed', 'duplicate'])
		);
		expect(await actAsBot().fetchRoomNameEvents(room.roomId)).toEqual([
			{ sender: stack().botUserId, name: 'Duo' },
			{ sender: stack().botUserId, name: topic }
		]);
	});

	it("gives the room the name it would get at its creation, from its Teams users, when the chat's topic is taken away", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'sven');
		const ines = await addTeamsUser(stack(), 'Ines');
		const joan = await addTeamsUser(stack(), 'Joan');
		const { chatId, room } = await openGroupRoom(stack(), guest, ines, [joan], 'Équipe');

		const changed = await stack().simulator.changeTopic(chatId, null);

		const handled = await waitForLogLine(stack(), changed.messageId, 'notification handled');
		expect(handled['outcome']).toBe('renamed');
		expect(await guest.user.matrix.fetchRoomName(room.roomId)).toBe(
			`${ines.displayName}, ${joan.displayName}`
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('names a room that opens after a change of topic with the new topic', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'tess');
		const kim = await addTeamsUser(stack(), 'Kim');
		const lou = await addTeamsUser(stack(), 'Lou');
		const chat = await stack().simulator.createChat(
			'group',
			[kim.id, lou.id, guest.teamsUserId],
			'Avant'
		);

		const changed = await stack().simulator.changeTopic(chat.id, 'Après');
		const handled = await waitForLogLine(stack(), changed.messageId, 'notification handled');
		await stack().simulator.postMessage(chat.id, kim.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);

		// No room waited for the name.
		expect(handled['outcome']).toBe('system_event');
		expect(await guest.user.matrix.fetchRoomName(invite.roomId)).toBe('Après');
	});

	it("leaves the room's name as it is when the chat has neither a topic nor a Teams user without a link", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'xena');
		const nina = await addTeamsUser(stack(), 'Nina');
		const { chatId, room } = await openGroupRoom(stack(), guest, nina, [], 'Équipe');
		// Teams removes the chat's only Teams user without a link, then the topic.
		const removed = await stack().simulator.changeMembers(chatId, { removed: [nina.id] });
		await waitForLogLine(stack(), removed.messageId, 'notification handled');

		const changed = await stack().simulator.changeTopic(chatId, null);

		const handled = await waitForLogLine(stack(), changed.messageId, 'notification handled');
		expect(handled['outcome']).toBe('system_event');
		expect(await guest.user.matrix.fetchRoomName(room.roomId)).toBe('Équipe');
	});

	it("leaves a 1:1's room as it is, whatever a system event of its chat reports", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ugo');
		const uma = await addTeamsUser(stack(), 'Uma');
		const chat = await stack().simulator.createChat('oneOnOne', [uma.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, uma.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const name = await guest.user.matrix.fetchRoomName(room.roomId);

		// Teams posts no change of topic in a 1:1, and the simulator refuses one: the event is posted as
		// Graph would report it.
		const reported = await stack().simulator.postSystemEvent(
			chat.id,
			'chatRenamedEventMessageDetail'
		);

		const handled = await waitForLogLine(stack(), reported.messageId, 'notification handled');
		expect(handled['outcome']).toBe('system_event');
		expect(await guest.user.matrix.fetchRoomName(room.roomId)).toBe(name);
		expect(name).not.toBeNull();
	});
});
