import { describe, expect, it } from 'vitest';

import { makeOpenedAnswer } from './harness/chat-answers.js';
import { askBot } from './harness/linking.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { addTeamsUser, linkGuestWithSubscription, waitForInvite } from './harness/portal-rooms.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

describe('linked internal users joined to their portal rooms in their name', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'gina', 'hugo', 'ines'],
		homeserverProxy: true
	});

	it("joins the internal user to a 1:1's portal room, as a direct chat with the Teams user's ghost, before the room's first message", async () => {
		const alice = await linkGuestWithSubscription(stack(), 'alice');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, alice.teamsUserId]);

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(alice);

		expect(await waitForMembership(stack(), room.inviter, room.roomId, alice)).toBe('join');
		expect(await alice.user.matrix.fetchDirectRooms(room.inviter)).toEqual([room.roomId]);
		await waitForBodies(alice.user.matrix, room.roomId, ['Bonjour']);
		const kinds = await alice.user.matrix.fetchTimelineKinds(room.roomId);
		const joinedAt = kinds.findIndex(
			({ type, stateKey, membership }) =>
				type === 'm.room.member' && stateKey === alice.user.matrix.userId && membership === 'join'
		);
		expect(joinedAt).toBeGreaterThan(-1);
		expect(joinedAt).toBeLessThan(kinds.findIndex(({ type }) => type === 'm.room.message'));
	});

	it("joins the linked internal user to a group's portal room, which stays out of their direct chats", async () => {
		const bob = await linkGuestWithSubscription(stack(), 'bob');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, bob.teamsUserId],
			'Projet'
		);

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour à tous</p>');
		const room = await waitForInvite(bob);

		expect(await waitForMembership(stack(), room.inviter, room.roomId, bob)).toBe('join');
		expect(room).toMatchObject({ inviter: stack().botUserId, isDirect: false });
	});

	it('leaves an internal user who left the room by themselves out of it, after a restart too', async () => {
		const carol = await linkGuestWithSubscription(stack(), 'carol');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, carol.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Premier</p>');
		const room = await waitForInvite(carol);
		await waitForMembership(stack(), room.inviter, room.roomId, carol);
		await carol.user.matrix.leaveRoom(room.roomId);
		await stack().stopBridge();
		await stack().startBridgeAgain();

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Second</p>');
		const ghost = actAs(stack(), room.inviter);
		await waitForBodies(ghost, room.roomId, ['Premier', 'Second']);

		expect(await ghost.fetchMembership(room.roomId, carol.user.matrix.userId)).toBe('leave');
	});

	it('brings an internal user who left the room of a 1:1 back into it when they ask for the chat, before the answer, without what was written meanwhile', async () => {
		const hugo = await linkGuestWithSubscription(stack(), 'hugo');
		const grace = await addTeamsUser(stack(), 'Grace', stack().teams.partner);
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, hugo.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Premier</p>');
		const room = await waitForInvite(hugo);
		await waitForBodies(hugo.user.matrix, room.roomId, ['Premier']);
		await hugo.user.matrix.leaveRoom(room.roomId);
		const ghost = actAs(stack(), room.inviter);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Entre-temps</p>');
		await waitForBodies(ghost, room.roomId, ['Premier', 'Entre-temps']);

		const answer = await askBot(stack(), hugo.user, hugo.roomId, `chat ${grace.email}`);

		expect(answer).toBe(makeOpenedAnswer(grace.email));
		expect(await ghost.fetchMembership(room.roomId, hugo.user.matrix.userId)).toBe('join');
		expect(await hugo.user.matrix.fetchDirectRooms(room.inviter)).toEqual([room.roomId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Second</p>');
		await waitForBodies(hugo.user.matrix, room.roomId, ['Premier', 'Second']);
		const shown = await hugo.user.matrix.fetchRoomMessages(room.roomId);
		expect(shown.map(({ body }) => body)).not.toContain('Entre-temps');
	});

	it('sends no new invite to an internal user still invited to the room of the 1:1 they ask for', async () => {
		const ines = await linkGuestWithSubscription(stack(), 'ines');
		const grace = await addTeamsUser(stack(), 'Grace', stack().teams.partner);
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, ines.teamsUserId]);
		getHomeserverProxy(stack()).setJoinFault({
			userId: ines.user.matrix.userId,
			times: 1,
			answer: 'forbidden'
		});
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(ines);
		const ghost = actAs(stack(), room.inviter);
		await waitForBodies(ghost, room.roomId, ['Bonjour']);

		const answer = await askBot(stack(), ines.user, ines.roomId, `chat ${grace.email}`);

		expect(answer).toBe(makeOpenedAnswer(grace.email));
		const kinds = await ghost.fetchTimelineKinds(room.roomId);
		const invites = kinds.filter(
			({ stateKey, membership }) => stateKey === ines.user.matrix.userId && membership === 'invite'
		);
		expect(invites).toHaveLength(1);
	});

	it('posts the message when the homeserver refuses to join the user, who stays invited, and joins them at the next message of a later process', async () => {
		const dave = await linkGuestWithSubscription(stack(), 'dave');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, dave.teamsUserId]);
		getHomeserverProxy(stack()).setJoinFault({
			userId: dave.user.matrix.userId,
			times: 1,
			answer: 'forbidden'
		});

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Premier</p>');
		const room = await waitForInvite(dave);
		const ghost = actAs(stack(), room.inviter);
		await waitForBodies(ghost, room.roomId, ['Premier']);

		expect(await ghost.fetchMembership(room.roomId, dave.user.matrix.userId)).toBe('invite');
		await stack().stopBridge();
		await stack().startBridgeAgain();
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Second</p>');
		expect(await waitForMembership(stack(), room.inviter, room.roomId, dave)).toBe('join');
		await waitForBodies(dave.user.matrix, room.roomId, ['Premier', 'Second']);
	});

	it('holds the message back while the join fails for now, and posts it once the user joined', async () => {
		const erin = await linkGuestWithSubscription(stack(), 'erin');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, erin.teamsUserId]);
		getHomeserverProxy(stack()).setJoinFault({
			userId: erin.user.matrix.userId,
			times: 2,
			answer: 'server_error'
		});

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(erin);

		expect(await waitForMembership(stack(), room.inviter, room.roomId, erin)).toBe('join');
		await waitForBodies(erin.user.matrix, room.roomId, ['Bonjour']);
	});

	it('joins again an internal user whom the chat adds back after removing them', async () => {
		const frank = await linkGuestWithSubscription(stack(), 'frank');
		const gina = await linkGuestWithSubscription(stack(), 'gina');
		const iris = await addTeamsUser(stack(), 'Iris');
		const chat = await stack().simulator.createChat(
			'group',
			[iris.id, frank.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, iris.id, '<p>Bonjour</p>');
		const room = await waitForInvite(frank);
		const bot = actAs(stack(), stack().botUserId);
		const membershipOf = (): Promise<string | null> =>
			bot.fetchMembership(room.roomId, gina.user.matrix.userId);
		const waitForGina = (membership: string): Promise<boolean> =>
			waitForValue(
				async () => ((await membershipOf()) === membership ? true : null),
				`the internal user's membership ${membership}`
			);

		await stack().simulator.changeMembers(chat.id, { added: [gina.teamsUserId] });
		await waitForGina('join');
		await stack().simulator.changeMembers(chat.id, { removed: [gina.teamsUserId] });
		await waitForGina('leave');
		await stack().simulator.changeMembers(chat.id, { added: [gina.teamsUserId] });
		await waitForGina('join');

		expect(await membershipOf()).toBe('join');
	});
});

// The user's membership in the room once it settles, as the room's inviter, its ghost or the
// bridge bot, reads it: an invite the bridge has not acted on yet does not count.
async function waitForMembership(
	stack: Stack,
	inviter: string,
	roomId: string,
	guest: LinkedGuest
): Promise<string> {
	const reader = actAs(stack, inviter);
	return waitForValue(async () => {
		const membership = await reader.fetchMembership(roomId, guest.user.matrix.userId);
		return membership === null || membership === 'invite' ? null : membership;
	}, "the internal user's membership settled");
}

// A user of the bridge, its bot or a ghost, to read a room whatever the internal user's
// membership.
function actAs(stack: Stack, userId: string): TestMatrixUser {
	return new TestMatrixUser(stack.homeserverUrl, userId, stack.appserviceToken, true);
}

// Waits until the room shows the bodies to the reader.
async function waitForBodies(
	reader: TestMatrixUser,
	roomId: string,
	bodies: readonly string[]
): Promise<void> {
	await waitForValue(
		async () => {
			const shown = (await reader.fetchRoomMessages(roomId)).map(({ body }) => body);
			return bodies.every((body) => shown.includes(body)) ? shown : null;
		},
		`the messages ${bodies.join(', ')}`
	);
}
