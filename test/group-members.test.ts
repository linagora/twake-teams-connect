import { afterEach, describe, expect, it } from 'vitest';

import { findMembership } from './harness/closed-rooms.js';
import { askBot, hideIssuedTokens, linkAccount } from './harness/linking.js';
import type { RoomMember } from './harness/matrix-user.js';
import { parseLogLines } from './harness/log-guard.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	waitForInvite,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// The room's members, once the predicate holds of them.
async function waitForMembers(
	guest: LinkedGuest,
	roomId: string,
	isDone: (members: readonly RoomMember[]) => boolean,
	description: string
): Promise<RoomMember[]> {
	return waitForValue(async () => {
		const members = await guest.user.matrix.fetchMembers(roomId);
		return isDone(members) ? members : null;
	}, description);
}

// The membership of the Teams user's ghost in the room, by the ghost's name there, or null.
function findGhostMembership(members: readonly RoomMember[], teamsUser: TeamsUser): string | null {
	const ghost = members.find(
		({ displayName }) => displayName === `${teamsUser.displayName} (Teams)`
	);
	return ghost?.membership ?? null;
}

// A group chat's portal room, opened by a first message of the Teams user, which the internal user
// joined.
async function openGroupRoom(
	stack: Stack,
	guest: LinkedGuest,
	writer: TeamsUser,
	memberIds: readonly string[]
): Promise<{ readonly chatId: string; readonly roomId: string }> {
	const chat = await stack.simulator.createChat('group', memberIds, 'Équipe');
	await stack.simulator.postMessage(chat.id, writer.id, '<p>Bonjour</p>');
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	return { chatId: chat.id, roomId: invite.roomId };
}

describe("a group portal room's members", () => {
	const stack = useStack({
		internalUsers: ['hana', 'ivo', 'jade', 'kai', 'lena', 'mila', 'nora', 'olga', 'pia', 'quin']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('follow a Teams user added to the chat, whose ghost joins and writes there, then removed, whose ghost leaves', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'hana');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const { chatId, roomId } = await openGroupRoom(stack(), guest, grace, [
			grace.id,
			guest.teamsUserId
		]);

		await stack().simulator.changeMembers(chatId, { added: [hedy.id] });
		const joined = await waitForMembers(
			guest,
			roomId,
			(members) => findGhostMembership(members, hedy) === 'join',
			"Hedy's ghost joined"
		);
		await stack().simulator.postMessage(chatId, hedy.id, '<p>Me voici</p>');
		const hedyGhost = joined.find(
			({ displayName }) => displayName === `${hedy.displayName} (Teams)`
		);
		if (hedyGhost === undefined) throw new Error("Hedy's ghost is not in the room");
		const written = await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchMessages(roomId, hedyGhost.userId);
			return messages.length > 0 ? messages : null;
		}, "Hedy's message");
		await stack().simulator.changeMembers(chatId, { removed: [hedy.id] });
		// A member event of a member who left holds no display name.
		const left = await waitForMembers(
			guest,
			roomId,
			(members) => findMembership(members, hedyGhost.userId) === 'leave',
			"Hedy's ghost left"
		);

		expect(written.map(({ body }) => body)).toEqual(['Me voici']);
		expect(findGhostMembership(left, grace)).toBe('join');
		expect(findMembership(left, guest.user.matrix.userId)).toBe('join');
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('invite a linked internal user added to the chat, and remove them once the chat no longer holds them', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ivo');
		const other = await linkGuestWithSubscription(stack(), 'jade');
		const iris = await addTeamsUser(stack(), 'Iris');
		const { chatId, roomId } = await openGroupRoom(stack(), guest, iris, [
			iris.id,
			guest.teamsUserId
		]);

		await stack().simulator.changeMembers(chatId, { added: [other.teamsUserId] });
		const invite = await waitForInvite(other);
		await other.user.matrix.joinRoom(invite.roomId);
		await stack().simulator.changeMembers(chatId, { removed: [other.teamsUserId] });
		const removed = await waitForMembers(
			guest,
			roomId,
			(members) => findMembership(members, other.user.matrix.userId) === 'leave',
			'the internal user removed'
		);

		expect(invite.roomId).toBe(roomId);
		expect(findMembership(removed, guest.user.matrix.userId)).toBe('join');
	});

	it('leave alone an internal user who left the room themselves, and take out one who unlinked', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'mila');
		const leaver = await linkGuestWithSubscription(stack(), 'nora');
		const unlinker = await linkGuestWithSubscription(stack(), 'olga');
		const kim = await addTeamsUser(stack(), 'Kim');
		const lou = await addTeamsUser(stack(), 'Lou');
		const { chatId, roomId } = await openGroupRoom(stack(), guest, kim, [
			kim.id,
			guest.teamsUserId,
			leaver.teamsUserId,
			unlinker.teamsUserId
		]);
		await waitForInvite(leaver);
		await leaver.user.matrix.joinRoom(roomId);
		await leaver.user.matrix.leaveRoom(roomId);
		await waitForInvite(unlinker);
		await unlinker.user.matrix.joinRoom(roomId);
		await askBot(stack(), unlinker.user, unlinker.roomId, 'unlink');

		await stack().simulator.changeMembers(chatId, { added: [lou.id] });
		// The review of the room that the unlink queued and the follow of the chat's members take the
		// unlinker out, each in its own time, and the follow does it after the ghost joins.
		const members = await waitForMembers(
			guest,
			roomId,
			(listed) =>
				findGhostMembership(listed, lou) === 'join' &&
				findMembership(listed, unlinker.user.matrix.userId) === 'leave',
			"Lou's ghost joined, and the internal user who unlinked left"
		);

		expect(findMembership(members, leaver.user.matrix.userId)).toBe('leave');
	});

	it('bring in an internal user who links once the portal room holds their Teams account as a ghost, which leaves it, joined in their name, with no message to wait for', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'kai');
		const late = await addPartnerGuest(stack(), 'lena');
		const jon = await addTeamsUser(stack(), 'Jon');
		const { roomId } = await openGroupRoom(stack(), guest, jon, [
			jon.id,
			guest.teamsUserId,
			late.teamsUserId
		]);
		// The ghosts join the room after its creation, which invites them.
		const isLateGhost = ({ userId }: RoomMember): boolean =>
			userId !== stack().botUserId && userId.includes(late.teamsUserId.toLowerCase());
		const before = await waitForMembers(
			guest,
			roomId,
			(members) => members.some((member) => isLateGhost(member) && member.membership === 'join'),
			"the ghost of the internal user's account joined"
		);
		const lateGhost = before.find(isLateGhost);

		const lateRoomId = await linkAccount(stack(), late.user, stack().teams.partner.name);
		const invite = await waitForInvite({ ...late, roomId: lateRoomId });
		const after = await waitForMembers(
			guest,
			roomId,
			(members) =>
				lateGhost !== undefined &&
				findMembership(members, lateGhost.userId) === 'leave' &&
				findMembership(members, late.user.matrix.userId) === 'join',
			"the ghost of the internal user's account left, and the internal user joined"
		);

		expect(lateGhost?.membership).toBe('join');
		expect(invite.roomId).toBe(roomId);
		expect(findMembership(after, late.user.matrix.userId)).toBe('join');
	});

	it('remove an internal user the chat no longer lists with the next message, when the event of their removal never reached the bridge', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'pia');
		const removedUser = await linkGuestWithSubscription(stack(), 'quin');
		const nils = await addTeamsUser(stack(), 'Nils');
		const { chatId, roomId } = await openGroupRoom(stack(), guest, nils, [
			nils.id,
			guest.teamsUserId,
			removedUser.teamsUserId
		]);
		const invite = await waitForInvite(removedUser);
		await removedUser.user.matrix.joinRoom(invite.roomId);
		// Teams tells the removal to each subscription of the chat's members and of the removed one.
		await stack().simulator.dropNextNotifications(2);

		await stack().simulator.changeMembers(chatId, { removed: [removedUser.teamsUserId] });
		await stack().simulator.postMessage(chatId, nils.id, '<p>Sans lui</p>');
		const members = await waitForMembers(
			guest,
			roomId,
			(listed) => findMembership(listed, removedUser.user.matrix.userId) === 'leave',
			'the internal user the chat no longer lists removed'
		);

		const nilsGhost = members.find(
			({ displayName }) => displayName === `${nils.displayName} (Teams)`
		);
		if (nilsGhost === undefined) throw new Error("Nils's ghost is not in the room");
		const written = await waitForValue(async () => {
			const messages = await guest.user.matrix.fetchMessages(roomId, nilsGhost.userId);
			return messages.some(({ body }) => body === 'Sans lui') ? messages : null;
		}, "Nils's message");
		expect(written.map(({ body }) => body)).toEqual(['Bonjour', 'Sans lui']);
		expect(findMembership(members, guest.user.matrix.userId)).toBe('join');
		expect(findGhostMembership(members, nils)).toBe('join');
		// The room followed from the message: the event of the removal was never handled.
		const followsOfEvents = parseLogLines(stack().bridge.process).filter(
			(line) =>
				line['msg'] === 'notification handled' &&
				line['outcome'] === 'members' &&
				line['roomId'] === roomId
		);
		expect(followsOfEvents).toEqual([]);
	});
});
