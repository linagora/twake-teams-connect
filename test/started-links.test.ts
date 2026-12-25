import { afterEach, describe, expect, it } from 'vitest';

import { findMembership, waitForMembersAsBot, actAsBridgeBot } from './harness/closed-rooms.js';
import { askBot, hideIssuedTokens, linkAccount } from './harness/linking.js';
import {
	addTeamsUser,
	changePowerLevels,
	fetchPowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForGhosts,
	waitForInvite,
	waitForLeave,
	waitForNotices,
	waitForTeamsMessages
} from './harness/portal-rooms.js';
import { forgetPortalRoomGhost } from './harness/postgres.js';
import { getHomeserverProxy, useStack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, linkHomeAccount } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// Older than the thirty days that the read of a new link lists the chats of.
const FORTY_DAYS_MS = 40 * 24 * 60 * 60_000;

describe('a link that starts', () => {
	const stack = useStack({
		internalUsers: [
			...['pia', 'quinn', 'rex', 'sam', 'tess', 'uma', 'vera', 'walt', 'yara', 'zoe'],
			...['amy', 'ben', 'cyd', 'dot', 'eli', 'fay', 'gus'],
			...['hal', 'ida']
		],
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("takes the ghost of its Teams account out of a group's portal room and puts its Matrix account in its place, for a chat that the link's first read lists no more", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'pia');
		const late = await addPartnerGuest(stack(), 'quinn');
		const jon = await addTeamsUser(stack(), 'Jon');
		// Its last message is forty days old, so that nothing but the link itself can bring the room's
		// members up to date.
		const lastMessageAt = new Date(Date.now() - FORTY_DAYS_MS);
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, keeper.teamsUserId, late.teamsUserId],
			'Ancien',
			new Date(lastMessageAt.getTime() - 5 * 60_000)
		);
		await stack().simulator.postMessageAt(
			chat.id,
			jon.id,
			'<p>Il y a quarante jours</p>',
			lastMessageAt
		);
		const { roomId } = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(roomId);
		const ghostIds = await waitForGhosts(keeper.user.matrix, roomId, 2);
		const lateGhostId = ghostIds.find((userId) => userId.includes(late.teamsUserId.toLowerCase()));

		await linkAccount(stack(), late.user, stack().teams.partner.name);

		const members = await waitForMembersAsBot(
			stack(),
			roomId,
			(listed) =>
				findMembership(listed, lateGhostId ?? '') === 'leave' &&
				findMembership(listed, late.user.matrix.userId) === 'join',
			'the ghost of the account out of the room, and its Matrix account in it'
		);
		expect(lateGhostId).toBeDefined();
		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});

	it("takes the ghost of its Teams account out of a 1:1's portal room, which made the room, and puts its Matrix account in its place, the room's power then the bridge bot's, and what both internal users write there crosses to Teams", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'rex');
		const late = await addPartnerGuest(stack(), 'sam');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);

		const linked = await linkAddedGuest(stack(), late);

		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost of the account out of the room, and its Matrix account in it'
		);
		const levels = await fetchPowerLevels(keeper.user.matrix, room.roomId);
		await keeper.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await linked.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const keeperCopies = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[keeper.teamsUserId],
			1
		);
		const lateCopies = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[late.teamsUserId],
			2
		);

		expect(levels.users[stack().botUserId]).toBe(100);
		expect(keeperCopies).toHaveLength(1);
		expect(lateCopies).toHaveLength(2);
	});

	it("revokes an invite into a 1:1's portal room whose creator left, as the bridge bot, which then holds the room's power", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'tess');
		const late = await addPartnerGuest(stack(), 'uma');
		const stranger = await stack().registerUser('stranger');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);
		await linkAddedGuest(stack(), late);
		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) => findMembership(listed, room.ghostUserId) === 'leave',
			'the ghost of the account out of the room'
		);
		// The room's creator lets every member invite, as the preset's own power levels did in a 1:1
		// opened before #12; the creator has left, so the bridge bot, which holds the power, does it.
		await changePowerLevels(stack(), stack().botUserId, room.roomId, (levels) => ({
			...levels,
			invite: 0
		}));

		await keeper.user.matrix.inviteUser(room.roomId, stranger.userId);

		await waitForLeave(actAsBridgeBot(stack()), room.roomId, stranger.userId);
		const notices = await waitForNotices(stack(), keeper, room);
		expect(notices).toHaveLength(1);
	});

	it("takes the ghost of a second account out of a group's portal room that holds the user already, through their first link", async () => {
		const first = await linkHomeAccount(stack(), 'yara', 'Member');
		const keeper = await linkGuestWithSubscription(stack(), 'zoe');
		const jon = await addTeamsUser(stack(), 'Jon');
		const secondId = await stack().simulator.addUser(
			stack().teams.partner.id,
			first.user.entry.email,
			'Guest'
		);
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, keeper.teamsUserId, first.teamsUserId, secondId],
			'Deux comptes'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(invite.roomId);
		const firstInvite = await waitForInvite(first);
		await first.user.matrix.joinRoom(firstInvite.roomId);
		const ghostIds = await waitForGhosts(keeper.user.matrix, invite.roomId, 2);
		const secondGhostId = ghostIds.find((userId) => userId.includes(secondId.toLowerCase()));

		await linkAccount(stack(), first.user, stack().teams.partner.name);

		const members = await waitForMembersAsBot(
			stack(),
			invite.roomId,
			(listed) => findMembership(listed, secondGhostId ?? '') === 'leave',
			"the ghost of the user's second account out of the room"
		);
		expect(firstInvite.roomId).toBe(invite.roomId);
		expect(secondGhostId).toBeDefined();
		expect(findMembership(members, first.user.matrix.userId)).toBe('join');
		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
	});

	it("takes the ghost of a second account out of a 1:1's portal room, for a user who has a link already", async () => {
		const first = await linkHomeAccount(stack(), 'amy', 'Member');
		const keeper = await linkGuestWithSubscription(stack(), 'ben');
		const secondId = await stack().simulator.addUser(
			stack().teams.partner.id,
			first.user.entry.email,
			'Guest'
		);
		const chat = await stack().simulator.createChat('oneOnOne', [secondId, keeper.teamsUserId]);
		await stack().simulator.postMessage(chat.id, secondId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);

		await linkAccount(stack(), first.user, stack().teams.partner.name);

		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, first.user.matrix.userId) === 'join',
			'the ghost of the second account out of the room, and the user in it'
		);
		await first.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const copies = await waitForTeamsMessages(stack().simulator, chat.id, [secondId], 2);
		expect(copies).toHaveLength(2);
	});

	it("keeps a group's portal room open when its last participant without a link links, and carries what its internal users write there to Teams", async () => {
		const first = await linkGuestWithSubscription(stack(), 'cyd');
		const second = await linkGuestWithSubscription(stack(), 'dot');
		const late = await addPartnerGuest(stack(), 'eli');
		const chat = await stack().simulator.createChat(
			'group',
			[first.teamsUserId, second.teamsUserId, late.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const invite = await waitForInvite(first);
		await first.user.matrix.joinRoom(invite.roomId);
		await second.user.matrix.joinRoom((await waitForInvite(second)).roomId);
		const [ghostId] = await waitForGhosts(first.user.matrix, invite.roomId, 1);

		const linked = await linkAddedGuest(stack(), late);

		await waitForMembersAsBot(
			stack(),
			invite.roomId,
			(listed) =>
				findMembership(listed, ghostId ?? '') === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost of the last participant without a link out of the room, and the user in it'
		);
		await first.user.matrix.sendText(invite.roomId, stack().logGuard.makeCanary());
		await linked.user.matrix.sendText(invite.roomId, stack().logGuard.makeCanary());
		const firstCopies = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[first.teamsUserId],
			1
		);
		const lateCopies = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[late.teamsUserId],
			2
		);

		expect(firstCopies).toHaveLength(1);
		expect(lateCopies).toHaveLength(2);
	});

	it("takes the ghost out of a 1:1's portal room opened before the room recorded the Teams user its ghost stands for", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'fay');
		const late = await addPartnerGuest(stack(), 'gus');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);
		await forgetPortalRoomGhost(stack().databaseUrl, room.roomId);

		const linked = await linkAddedGuest(stack(), late);

		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost of the account out of the room, and its Matrix account in it'
		);
		const levels = await fetchPowerLevels(keeper.user.matrix, room.roomId);
		expect(levels.users[stack().botUserId]).toBe(100);
	});

	it("finishes the hand-over of a 1:1's portal room when the leave of its ghost fails, the bridge bot redacting there meanwhile", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'hal');
		const late = await addPartnerGuest(stack(), 'ida');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		const posted = await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		const [before] = await waitForContents(keeper, room, 1);
		const proxy = getHomeserverProxy(stack());
		proxy.setLeaveFault({ userId: room.ghostUserId, times: 1_000, answer: 'server_error' });

		const linked = await linkAddedGuest(stack(), late);
		await waitForValue(async () => {
			const levels = await fetchPowerLevels(keeper.user.matrix, room.roomId);
			return levels.users[stack().botUserId] === 100 ? levels : null;
		}, 'the power of the room handed to the bridge bot');
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForValue(async () => {
			const found = await keeper.user.matrix.fetchRedactions(room.roomId);
			return found.length >= 1 ? found : null;
		}, "the redaction of the ghost's message");
		const during = await keeper.user.matrix.fetchMembers(room.roomId);
		proxy.setLeaveFault('none');

		const after = await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost out of the room, and the user who linked in it'
		);

		expect(findMembership(during, room.ghostUserId)).toBe('join');
		expect(redactions).toEqual([
			expect.objectContaining({ sender: stack().botUserId, redacts: before?.eventId })
		]);
		expect(findMembership(after, keeper.user.matrix.userId)).toBe('join');
	});

	it("brings the ghost back into a 1:1's portal room when the user who took its place unlinks, and the room carries what each side writes again", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'vera');
		const late = await addPartnerGuest(stack(), 'walt');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);
		const linked = await linkAddedGuest(stack(), late);
		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost of the account out of the room, and its Matrix account in it'
		);

		await askBot(stack(), linked.user, linked.roomId, 'unlink');

		const members = await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'join' &&
				findMembership(listed, linked.user.matrix.userId) === 'leave',
			'the ghost of the account back in the room, and the user who unlinked out of it'
		);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>De retour</p>');
		await waitForContents(keeper, room, 2);
		await keeper.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const keeperCopies = await waitForTeamsMessages(
			stack().simulator,
			chat.id,
			[keeper.teamsUserId],
			1
		);

		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
		expect(keeperCopies).toHaveLength(1);
	});
});
