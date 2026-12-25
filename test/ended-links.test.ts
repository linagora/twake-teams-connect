import { afterEach, describe, expect, it } from 'vitest';

import {
	expectPortalRoomClosedForNoLink,
	findMembership,
	waitForMembersAsBot
} from './harness/closed-rooms.js';
import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	relinkFromNotice,
	waitForBotMessage
} from './harness/linking.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	startGroup,
	waitForContents,
	waitForGhosts,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForRoomMessages,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { parseLogLines } from './harness/log-guard.js';
import { useStack, type Stack } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkAddedGuest,
	linkBothAccounts,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The unlinked account's ghost, which carries its Teams display name, the local part of its address.
function computeGhostName(guest: LinkedGuest): string {
	return `${guest.user.entry.localpart} (Teams)`;
}

// Once the subscription of the link has gone from Teams, as unlink deletes it after its commit.
async function waitForSubscriptionGone(stack: Stack, guest: LinkedGuest): Promise<void> {
	await waitUntil(
		async () => (await fetchSubscriptions(stack, guest.teamsUserId)).length === 0,
		'the subscription of the unlinked account deleted'
	);
}

describe('a link that ends', () => {
	const stack = useStack({
		internalUsers: [
			'ada',
			'bela',
			'cleo',
			'dan',
			'eve',
			'fred',
			'gina',
			'hugo',
			'ivan',
			'jade',
			'kira',
			'lena',
			'milo',
			'nora',
			'otis'
		]
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("takes its user out of a group's portal room, which another internal user's link keeps, and puts the ghost of their Teams account in their place", async () => {
		const unlinker = await linkGuestWithSubscription(stack(), 'ada');
		const keeper = await linkGuestWithSubscription(stack(), 'bela');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, unlinker.teamsUserId, keeper.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(roomId);
		await waitForInvite(unlinker);
		await unlinker.user.matrix.joinRoom(roomId);

		expect(await askBot(stack(), unlinker.user, unlinker.roomId, 'unlink')).toMatch(
			/^Liaison supprimée : /
		);

		const members = await waitForMembersAsBot(
			stack(),
			roomId,
			(listed) =>
				findMembership(listed, unlinker.user.matrix.userId) === 'leave' &&
				listed.some(
					({ displayName, membership }) =>
						displayName === computeGhostName(unlinker) && membership === 'join'
				),
			'the user out of the room, and the ghost of their Teams account in it'
		);
		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
		const [chatOfTeams] = (await stack().simulator.listChatsOf(keeper.teamsUserId)).filter(
			({ id }) => id === chat.id
		);
		expect(chatOfTeams?.memberIds.toSorted()).toEqual(
			[grace.id, unlinker.teamsUserId, keeper.teamsUserId].toSorted()
		);
	});

	it("closes a 1:1's portal room, with one notice of the bridge bot, its internal user, its ghost and the bot leaving, and opens another for the chat at a later link", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cleo', 'Sia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await askBot(stack(), guest.user, guest.roomId, 'unlink');

		await expectPortalRoomClosedForNoLink(stack(), room.roomId, [
			guest.user.matrix.userId,
			room.ghostUserId
		]);
		await waitForSubscriptionGone(stack(), guest);
		const relinked = await linkAddedGuest(stack(), guest);
		const invite = await waitForInvite(relinked);
		const messages = await waitForRoomMessages(relinked, invite.roomId, 2);
		expect(invite.roomId).not.toBe(room.roomId);
		expect(messages.map(({ body }) => body)).toContain('Bonjour');
	});

	it("closes a group's portal room when its last linked internal user unlinks, whatever Teams users it holds", async () => {
		const { guest, roomId } = await startGroup(stack(), 'dan');
		const ghostIds = await waitForGhosts(guest.user.matrix, roomId, 2);

		await askBot(stack(), guest.user, guest.roomId, 'unlink');

		await expectPortalRoomClosedForNoLink(stack(), roomId, [guest.user.matrix.userId, ...ghostIds]);
	});

	it("leaves alone the portal rooms of the user's other links", async () => {
		const user = await stack().registerInternalUser('eve');
		const { licensed, guest } = await linkBothAccounts(stack(), user);
		const { home, partner } = stack().teams;
		const sia = await addTeamsUser(stack(), 'Sia');
		const tom = await addTeamsUser(stack(), 'Tom', partner);
		const homeChat = await stack().simulator.createChat('oneOnOne', [sia.id, licensed.teamsUserId]);
		await stack().simulator.postMessage(homeChat.id, sia.id, '<p>Bonjour de Contoso</p>');
		const homeRoom = await joinPortalRoom(licensed);
		await waitForContents(licensed, homeRoom, 1);
		const partnerChat = await stack().simulator.createChat('oneOnOne', [tom.id, guest.teamsUserId]);
		await stack().simulator.postMessage(partnerChat.id, tom.id, '<p>Bonjour de Fabrikam</p>');
		const partnerRoom = await joinPortalRoom(guest);
		await waitForContents(guest, partnerRoom, 1);

		expect(await askBot(stack(), user, licensed.roomId, `unlink ${home.name}`)).toMatch(
			/^Liaison supprimée : /
		);

		await expectPortalRoomClosedForNoLink(stack(), homeRoom.roomId, [
			user.matrix.userId,
			homeRoom.ghostUserId
		]);
		await stack().simulator.postMessage(partnerChat.id, tom.id, '<p>Encore</p>');
		await waitForContents(guest, partnerRoom, 2);
		const members = await user.matrix.fetchMembers(partnerRoom.roomId);
		expect(findMembership(members, user.matrix.userId)).toBe('join');
		expect(findMembership(members, partnerRoom.ghostUserId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});

	it('leaves a broken link in its rooms, whose messages then reach them once it is relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'fred', 'Lou');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Avant</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Pendant</p>');
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);

		const members = await guest.user.matrix.fetchMembers(room.roomId);
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForContents(guest, room, 2);

		expect(findMembership(members, guest.user.matrix.userId)).toBe('join');
		expect(findMembership(members, room.ghostUserId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
		const after = await guest.user.matrix.fetchMembers(room.roomId);
		expect(findMembership(after, guest.user.matrix.userId)).toBe('join');
	});

	it("keeps a group's portal room open when its last Teams user without a link leaves the chat, and carries what its internal users write there to Teams", async () => {
		const [gina, hugo] = [
			await linkGuestWithSubscription(stack(), 'gina'),
			await linkGuestWithSubscription(stack(), 'hugo')
		];
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, gina.teamsUserId, hugo.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(gina);
		await gina.user.matrix.joinRoom(roomId);
		await waitForInvite(hugo);
		await hugo.user.matrix.joinRoom(roomId);

		const [graceGhostId] = await waitForGhosts(gina.user.matrix, roomId, 1);
		await stack().simulator.changeMembers(chat.id, { removed: [grace.id] });
		// A member event of a member who left holds no display name: the ghost is found by its id.
		await waitForValue(async () => {
			const members = await gina.user.matrix.fetchMembers(roomId);
			return findMembership(members, graceGhostId ?? '') === 'leave' ? members : null;
		}, "Grace's ghost to leave");
		const asked = await gina.user.matrix.sendText(roomId, stack().logGuard.makeCanary());

		await waitForTeamsCopy(stack(), chat.id, gina, asked);
		const members = await gina.user.matrix.fetchMembers(roomId);
		expect(findMembership(members, gina.user.matrix.userId)).toBe('join');
		expect(findMembership(members, hugo.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});

	it("keeps a group's portal room open while a broken link may still read its chat, and takes out the user whose link ended", async () => {
		const unlinker = await linkGuestWithSubscription(stack(), 'ivan');
		const keeper = await linkGuestWithSubscription(stack(), 'jade');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, unlinker.teamsUserId, keeper.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(roomId);
		await waitForInvite(unlinker);
		await unlinker.user.matrix.joinRoom(roomId);
		// Revoked once no pass keeps the access token it made for the link, so that the link's next use
		// breaks it, as in broken-link.test.ts: a message of the keeper, which no other link of the
		// chat reads for them, since the inbox reads a message through one link only.
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(keeper.teamsUserId);
		await keeper.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForBotMessage(stack(), keeper.user, keeper.roomId, LINK_BROKEN_NOTICE);

		await askBot(stack(), unlinker.user, unlinker.roomId, 'unlink');

		const members = await waitForMembersAsBot(
			stack(),
			roomId,
			(listed) => findMembership(listed, unlinker.user.matrix.userId) === 'leave',
			'the user whose link ended out of the room'
		);
		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
		expect(
			members.some(
				({ userId, membership }) => userId.startsWith('@teams_') && membership === 'join'
			)
		).toBe(true);
	});

	it("closes nothing while the bridge's own credentials are rejected, which tells nothing of the chat, and takes up the review once they are accepted again", async () => {
		const unlinker = await linkGuestWithSubscription(stack(), 'kira');
		const keeper = await linkGuestWithSubscription(stack(), 'lena');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, unlinker.teamsUserId, keeper.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(roomId);
		await waitForInvite(unlinker);
		await unlinker.user.matrix.joinRoom(roomId);
		await waitForInboxPassToEnd(stack());
		await stack().simulator.setClientRejected(true);

		await askBot(stack(), unlinker.user, unlinker.roomId, 'unlink');
		await waitUntil(
			async () =>
				parseLogLines(stack().bridge.process).some(
					(line) =>
						line['msg'] === 'room review postponed' && line['reason'] === 'search inconclusive'
				),
			'the review put off, as the answers of Microsoft tell nothing of the chat'
		);
		const waiting = await keeper.user.matrix.fetchMembers(roomId);
		await stack().simulator.setClientRejected(false);

		const members = await waitForMembersAsBot(
			stack(),
			roomId,
			(listed) =>
				findMembership(listed, unlinker.user.matrix.userId) === 'leave' &&
				listed.some(
					({ displayName, membership }) =>
						displayName === computeGhostName(unlinker) && membership === 'join'
				),
			'the user out of the room, and the ghost of their Teams account in it'
		);
		expect(findMembership(waiting, unlinker.user.matrix.userId)).toBe('join');
		expect(findMembership(waiting, stack().botUserId)).toBe('join');
		expect(findMembership(members, keeper.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});

	it("closes a group's portal room when its last linked internal user, who left it by themselves, unlinks", async () => {
		const { guest, roomId } = await startGroup(stack(), 'milo');
		const ghostIds = await waitForGhosts(guest.user.matrix, roomId, 2);
		await guest.user.matrix.leaveRoom(roomId);

		await askBot(stack(), guest.user, guest.roomId, 'unlink');

		await expectPortalRoomClosedForNoLink(stack(), roomId, ghostIds);
	});

	it("keeps a group's portal room that a linked internal user who left it still reads, when the last one in it unlinks, and does not invite the one who left", async () => {
		const leaver = await linkGuestWithSubscription(stack(), 'nora');
		const unlinker = await linkGuestWithSubscription(stack(), 'otis');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, leaver.teamsUserId, unlinker.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(unlinker);
		await unlinker.user.matrix.joinRoom(roomId);
		await waitForInvite(leaver);
		await leaver.user.matrix.joinRoom(roomId);
		await leaver.user.matrix.leaveRoom(roomId);

		await askBot(stack(), unlinker.user, unlinker.roomId, 'unlink');

		const members = await waitForMembersAsBot(
			stack(),
			roomId,
			(listed) =>
				findMembership(listed, unlinker.user.matrix.userId) === 'leave' &&
				listed.some(
					({ displayName, membership }) =>
						displayName === computeGhostName(unlinker) && membership === 'join'
				),
			'the user out of the room, and the ghost of their Teams account in it'
		);
		expect(findMembership(members, leaver.user.matrix.userId)).toBe('leave');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});
});
