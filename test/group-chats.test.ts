import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import type { RoomMember, TimelineMessage } from './harness/matrix-user.js';
import { fetchNotificationCount } from './harness/metrics.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	waitForInvite,
	type TeamsUser
} from './harness/portal-rooms.js';
import type { ChatMessage, SimulatorControl } from './harness/simulator.js';
import { useStack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

describe('group chats', () => {
	const stack = useStack({
		internalUsers: ['olga', 'paul', 'quinn', 'rita', 'sam', 'tina', 'vera', 'wendy']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("show each Teams user's message under their ghost in one portal room the bridge bot creates, named after the chat's topic, with the ghosts of the chat's Teams users in it and the linked internal user invited", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'olga');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		// The topic is a canary: logs and the database never hold it.
		const topic = `Projet ${stack().logGuard.makeCanary()}`;
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, guest.teamsUserId],
			topic
		);

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour à tous</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await stack().simulator.postMessage(chat.id, hedy.id, '<p>Salut</p>');
		const members = await waitForJoined(() => guest.user.matrix.fetchMembers(invite.roomId), 4, [
			grace,
			hedy
		]);
		const fromHedy = await waitForGhostMessages(guest, invite.roomId, findGhostId(members, hedy));
		const fromGrace = await guest.user.matrix.fetchMessages(
			invite.roomId,
			findGhostId(members, grace)
		);

		expect(invite).toMatchObject({ inviter: stack().botUserId, isDirect: false });
		expect(await guest.user.matrix.fetchRoomName(invite.roomId)).toBe(topic);
		expect(members.map(({ userId }) => userId).sort()).toEqual(
			[
				stack().botUserId,
				findGhostId(members, grace),
				findGhostId(members, hedy),
				guest.user.matrix.userId
			].sort()
		);
		expect(fromGrace.map(({ body }) => body)).toEqual(['Bonjour à tous']);
		expect(fromHedy.map(({ body }) => body)).toEqual(['Salut']);
	});

	it("send a linked internal user's messages in a group portal room to the Teams chat once each, from their own account", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'quinn');
		const kurt = await addTeamsUser(stack(), 'Kurt');
		const lena = await addTeamsUser(stack(), 'Lena');
		const chat = await stack().simulator.createChat(
			'group',
			[kurt.id, lena.id, guest.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, kurt.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const first = stack().logGuard.makeCanary();
		const later = stack().logGuard.makeCanary();

		await guest.user.matrix.sendText(invite.roomId, first);
		await guest.user.matrix.sendText(invite.roomId, later);
		// The bridge sends a chat's messages in order: once the later one is there, the first was handled.
		const sent = await waitForTeamsMessages(stack().simulator, chat.id, [guest.teamsUserId], 2);

		expect(sent.map(({ body }) => body)).toEqual([
			{ contentType: 'text', content: first },
			{ contentType: 'text', content: later }
		]);
	});

	it("share one group portal room between the chat's linked internal users, where a Teams message both their subscriptions report shows once and each one's message reaches Teams from their own account", async () => {
		const rita = await linkGuestWithSubscription(stack(), 'rita');
		const sam = await linkGuestWithSubscription(stack(), 'sam');
		const maya = await addTeamsUser(stack(), 'Maya');
		const { metricsUrl } = stack().bridge;
		const duplicates = await fetchNotificationCount(metricsUrl, 'duplicate');
		// Teams lists Sam before Rita, whose message then has another linked user as the chat's first
		// other member.
		const chat = await stack().simulator.createChat(
			'group',
			[sam.teamsUserId, rita.teamsUserId, maya.id],
			'Trio'
		);

		await stack().simulator.postMessage(chat.id, maya.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(rita);
		const invitedToo = await waitForInvite(sam);
		await rita.user.matrix.joinRoom(invite.roomId);
		await sam.user.matrix.joinRoom(invite.roomId);
		const fromRita = stack().logGuard.makeCanary();
		const fromSam = stack().logGuard.makeCanary();
		await rita.user.matrix.sendText(invite.roomId, fromRita);
		await sam.user.matrix.sendText(invite.roomId, fromSam);
		const sent = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[rita.teamsUserId, sam.teamsUserId],
			2
		);
		// The second subscription's notification of Maya's message comes after the first in the
		// chat's order: once it counts as a duplicate, the message cannot show twice any more.
		await waitUntil(
			async () => (await fetchNotificationCount(metricsUrl, 'duplicate')) > duplicates,
			"the second notification of Maya's message"
		);
		const members = await waitForJoined(() => rita.user.matrix.fetchMembers(invite.roomId), 4, [
			maya
		]);
		const mayaGhost = findGhostId(members, maya);

		expect(invitedToo.roomId).toBe(invite.roomId);
		expect(sent.map(({ fromId, body }) => [fromId, body])).toEqual([
			[rita.teamsUserId, { contentType: 'text', content: fromRita }],
			[sam.teamsUserId, { contentType: 'text', content: fromSam }]
		]);
		// Two linked users, Maya's ghost and the bridge bot: nobody else.
		expect(members.map(({ userId }) => userId).sort()).toEqual(
			[stack().botUserId, mayaGhost, rita.user.matrix.userId, sam.user.matrix.userId].sort()
		);
		expect(
			(await rita.user.matrix.fetchMessages(invite.roomId, mayaGhost)).map(({ body }) => body)
		).toEqual(['Bonjour']);
	});

	// T13 in simulation: the guest account lives in the partner tenant, where the chat is and Pia is
	// a member, and Xavier is a member of the home tenant, another tenant than the chat's.
	it("show the messages of a Teams user of another tenant under their ghost in a group chat of the guest account's tenant, and send the internal user's messages to that chat", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'vera');
		const pia = await addTeamsUser(stack(), 'Pia', stack().teams.partner);
		const xavier = await addTeamsUser(stack(), 'Xavier');
		const chat = await stack().simulator.createChat(
			'group',
			[pia.id, xavier.id, guest.teamsUserId],
			'Partenaires'
		);

		await stack().simulator.postMessage(chat.id, xavier.id, '<p>Bonjour de Contoso</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const members = await waitForJoined(() => guest.user.matrix.fetchMembers(invite.roomId), 4, [
			pia,
			xavier
		]);
		const fromXavier = await waitForGhostMessages(
			guest,
			invite.roomId,
			findGhostId(members, xavier)
		);
		const answer = stack().logGuard.makeCanary();
		await guest.user.matrix.sendText(invite.roomId, answer);
		const sent = await waitForTeamsMessages(stack().simulator, chat.id, [guest.teamsUserId], 1);

		expect(fromXavier.map(({ body }) => body)).toEqual(['Bonjour de Contoso']);
		expect(sent.map(({ body }) => body)).toEqual([{ contentType: 'text', content: answer }]);
	});

	it('leave the invites to a group portal room to the bridge bot', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'tina');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const outsider = await stack().registerUser('ursula');
		const chat = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, guest.teamsUserId],
			'Réservé'
		);

		await stack().simulator.postMessage(chat.id, nora.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);

		// The room's members stay the bridge bot, the ghosts and the chat's linked internal users.
		await expect(guest.user.matrix.inviteUser(invite.roomId, outsider.userId)).rejects.toThrow(
			/failed with 403/
		);
	});

	it('name the portal room of a group chat without a topic after its Teams users', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'paul');
		const ines = await addTeamsUser(stack(), 'Ines');
		const joan = await addTeamsUser(stack(), 'Joan');
		const chat = await stack().simulator.createChat('group', [ines.id, joan.id, guest.teamsUserId]);

		await stack().simulator.postMessage(chat.id, joan.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);

		expect(await waitForRoomName(guest, invite.roomId)).toBe(
			`${ines.displayName}, ${joan.displayName}`
		);
	});

	it("keep each ghost's name in a group's portal room when a message comes after the bridge restarted", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'wendy');
		const ines = await addTeamsUser(stack(), 'Ines');
		const joan = await addTeamsUser(stack(), 'Joan');
		const chat = await stack().simulator.createChat(
			'group',
			[ines.id, joan.id, guest.teamsUserId],
			'Avant et après'
		);
		await stack().simulator.postMessage(chat.id, ines.id, '<p>Avant</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const fetchMembers = (): Promise<RoomMember[]> => guest.user.matrix.fetchMembers(invite.roomId);
		await waitForJoined(fetchMembers, 4, [ines, joan]);

		await stack().stopBridge();
		await stack().startBridgeAgain();
		await stack().simulator.postMessage(chat.id, joan.id, '<p>Après</p>');
		await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(invite.roomId);
			return messages.some(({ body }) => body === 'Après') ? messages : null;
		}, 'the message after the restart');
		const ghosts = (await fetchMembers()).filter(({ userId }) => userId.startsWith('@teams_'));

		expect(ghosts.map(({ displayName }) => displayName).sort()).toEqual(
			[`${ines.displayName} (Teams)`, `${joan.displayName} (Teams)`].sort()
		);
	});
});

// The room's joined members, once as many have joined and the ghost of each Teams user carries
// their name followed by "(Teams)". A ghost the homeserver refuses a display name joins under its
// localpart, and the bridge gives it its name in the room just after.
async function waitForJoined(
	fetchMembers: () => Promise<RoomMember[]>,
	expected: number,
	teamsUsers: readonly TeamsUser[]
): Promise<RoomMember[]> {
	return waitForValue(async () => {
		const joined = (await fetchMembers()).filter(({ membership }) => membership === 'join');
		const names = new Set(joined.map(({ displayName }) => displayName));
		return joined.length >= expected &&
			teamsUsers.every(({ displayName }) => names.has(`${displayName} (Teams)`))
			? joined
			: null;
	}, `${expected} members joined, the ghosts named`);
}

// The Teams user's ghost among the room's members.
function findGhostId(members: readonly RoomMember[], teamsUser: TeamsUser): string {
	const ghost = members.find(
		({ displayName }) => displayName === `${teamsUser.displayName} (Teams)`
	);
	if (ghost === undefined) throw new Error('No ghost of the Teams user among the members');
	return ghost.userId;
}

async function waitForGhostMessages(
	guest: LinkedGuest,
	roomId: string,
	ghostUserId: string
): Promise<TimelineMessage[]> {
	return waitForValue(async () => {
		const messages = await guest.user.matrix.fetchMessages(roomId, ghostUserId);
		return messages.length > 0 ? messages : null;
	}, "the ghost's messages");
}

// The messages the senders wrote in the Teams chat, once there are as many.
async function waitForTeamsMessages(
	simulator: SimulatorControl,
	chatId: string,
	senderIds: readonly string[],
	expected: number
): Promise<ChatMessage[]> {
	return waitForValue(async () => {
		const messages = (await simulator.listMessages(chatId)).filter(
			({ fromId }) => fromId !== null && senderIds.includes(fromId)
		);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) of the internal users in the Teams chat`);
}

async function waitForRoomName(guest: LinkedGuest, roomId: string): Promise<string> {
	await guest.user.matrix.joinRoom(roomId);
	return waitForValue(() => guest.user.matrix.fetchRoomName(roomId), 'the room name');
}
