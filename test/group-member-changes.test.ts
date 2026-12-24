import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { findLogLines } from './harness/log-lines.js';
import {
	INVITE_REVOKED_GROUP,
	MEMBER_ADDITION_UNSUPPORTED,
	MEMBER_REMOVAL_FAILED,
	MEMBER_REMOVAL_UNSUPPORTED
} from './harness/member-notices.js';
import {
	addTeamsUser,
	changePowerLevels,
	fetchPowerLevels,
	findGhostId,
	linkGuestWithSubscription,
	registerGhostOf,
	waitForInvite,
	waitForJoined,
	waitForLeave,
	waitForNotices,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Graph takes four additions a minute to a chat, "a sustained limit of approximately 83 percent of
// the listed value" over a longer window (Microsoft Graph service-specific throttling limits,
// updated 2026-11-19, read 2026-12-24): one each 18.1 seconds. The clocks of the test and of the
// bridge, and the polls, may part the two additions by a little less.
const ADDITION_SPACING_MS = 18_100;
const PACE_SLACK_MS = 1_000;
const RETRY_ATTEMPTS = 3;
// Past the pace of a chat's additions, which an addition that goes again waits for.
const LONG_WAIT_MS = 60_000;

interface GroupRoom {
	readonly chatId: string;
	readonly roomId: string;
	// The room's members once the ghosts of its Teams users joined, as its first internal user reads them.
	readonly members: Awaited<ReturnType<typeof waitForJoined>>;
}

// A group chat's portal room, opened by a first message of its first Teams user, which each linked
// internal user joined and in which every ghost joined too.
async function openGroupRoom(
	stack: Stack,
	linked: readonly [LinkedGuest, ...LinkedGuest[]],
	teamsUsers: readonly [TeamsUser, ...TeamsUser[]]
): Promise<GroupRoom> {
	const [first] = linked;
	const [writer] = teamsUsers;
	const chat = await stack.simulator.createChat(
		'group',
		[...teamsUsers.map(({ id }) => id), ...linked.map(({ teamsUserId }) => teamsUserId)],
		'Équipe'
	);
	await stack.simulator.postMessage(chat.id, writer.id, '<p>Bonjour à tous</p>');
	let roomId = '';
	for (const guest of linked) {
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		roomId = invite.roomId;
	}
	const members = await waitForJoined(
		() => first.user.matrix.fetchMembers(roomId),
		1 + teamsUsers.length + linked.length,
		teamsUsers
	);
	return { chatId: chat.id, roomId, members };
}

// The time at which the Teams chat held the user, once it does.
async function waitForTeamsMember(stack: Stack, chatId: string, userId: string): Promise<number> {
	return waitForValue(
		async () => {
			const chats = await stack.simulator.listChatsOf(userId);
			return chats.some(({ id }) => id === chatId) ? Date.now() : null;
		},
		'the user in the Teams chat',
		{ timeoutMs: LONG_WAIT_MS, intervalMs: 100 }
	);
}

// Once the user is out of the Teams chat.
async function waitForTeamsRemoval(stack: Stack, chatId: string, userId: string): Promise<void> {
	await waitUntil(
		async () => !(await stack.simulator.listChatsOf(userId)).some(({ id }) => id === chatId),
		'the user out of the Teams chat'
	);
}

// Once the user is invited to the room or in it, as after an invite that stands or a member who
// came back.
async function waitForInvitedOrJoined(
	guest: LinkedGuest,
	roomId: string,
	userId: string
): Promise<string> {
	return waitForValue(
		async () => {
			const membership = await guest.user.matrix.fetchMembership(roomId, userId);
			return membership === 'invite' || membership === 'join' ? membership : null;
		},
		`${userId} invited or in the room`,
		{ timeoutMs: LONG_WAIT_MS }
	);
}

// Once the user is in the room, as a ghost that came back.
async function waitForJoinedAgain(
	guest: LinkedGuest,
	roomId: string,
	userId: string
): Promise<void> {
	await waitUntil(
		async () => (await guest.user.matrix.fetchMembership(roomId, userId)) === 'join',
		`${userId} back in the room`,
		{ timeoutMs: LONG_WAIT_MS }
	);
}

// The bridge bot's notices in the room, once there are as many as expected.
async function waitForBotNotices(
	stack: Stack,
	guest: LinkedGuest,
	roomId: string,
	expected = 1
): Promise<(string | null)[]> {
	const room = { roomId, ghostUserId: stack.botUserId };
	return (await waitForNotices(stack, guest, room, expected)).map(({ body }) => body);
}

describe("a group portal room's members and the Teams chat's", () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'beth',
			'carl',
			'dora',
			'emil',
			'flora',
			'gina',
			'hugo',
			'ivo',
			'jade',
			'kai',
			'lena'
		],
		env: { TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("add a ghost, then an internal user, to the Teams chat through the inviter's link, four a minute at most, and the invites stand", async () => {
		const abel = await linkGuestWithSubscription(stack(), 'abel');
		const beth = await linkGuestWithSubscription(stack(), 'beth');
		const nora = await addTeamsUser(stack(), 'Nora');
		const paul = await addTeamsUser(stack(), 'Paul', stack().teams.partner);
		const { chatId, roomId } = await openGroupRoom(stack(), [abel], [nora]);
		const paulGhost = await registerGhostOf(stack(), paul.id);

		await abel.user.matrix.inviteUser(roomId, paulGhost.userId);
		const paulAddedAt = await waitForTeamsMember(stack(), chatId, paul.id);
		await abel.user.matrix.inviteUser(roomId, beth.user.matrix.userId);
		const bethAddedAt = await waitForTeamsMember(stack(), chatId, beth.teamsUserId);

		expect(bethAddedAt - paulAddedAt).toBeGreaterThanOrEqual(ADDITION_SPACING_MS - PACE_SLACK_MS);
		const [chat] = await stack().simulator.listChatsOf(paul.id);
		expect([...(chat?.guestIds ?? [])].sort()).toEqual([abel.teamsUserId, beth.teamsUserId].sort());
		await waitForInvitedOrJoined(abel, roomId, paulGhost.userId);
		await waitForInvitedOrJoined(abel, roomId, beth.user.matrix.userId);
		expect(await abel.user.matrix.fetchNotices(roomId, stack().botUserId)).toEqual([]);
		// The ghost's invite is carried to Teams, not declined as one into a room the bridge did not create.
		expect(findLogLines(stack(), 'roomId', roomId, 'invite of a ghost queued for decline')).toEqual(
			[]
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('revoke the invite of a ghost, with a notice that says Teams did not add them, when Teams refuses the addition', async () => {
		const carl = await linkGuestWithSubscription(stack(), 'carl');
		const nora = await addTeamsUser(stack(), 'Nora');
		const paul = await addTeamsUser(stack(), 'Paul', stack().teams.partner);
		const { chatId, roomId } = await openGroupRoom(stack(), [carl], [nora]);
		const paulGhost = await registerGhostOf(stack(), paul.id);
		await stack().simulator.scriptFaults('addMember', [{ kind: 'forbidden' }]);

		await carl.user.matrix.inviteUser(roomId, paulGhost.userId);
		await waitForLeave(carl.user.matrix, roomId, paulGhost.userId);

		expect(await waitForBotNotices(stack(), carl, roomId)).toEqual([MEMBER_ADDITION_UNSUPPORTED]);
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
		expect((await stack().simulator.listChatsOf(nora.id)).map(({ id }) => id)).toEqual([chatId]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('add a person once when Teams added them and the answer to the call was lost, which the next attempt finds out by reading the chat first', async () => {
		const dora = await linkGuestWithSubscription(stack(), 'dora');
		const nora = await addTeamsUser(stack(), 'Nora');
		const paul = await addTeamsUser(stack(), 'Paul', stack().teams.partner);
		const { chatId, roomId } = await openGroupRoom(stack(), [dora], [nora]);
		const paulGhost = await registerGhostOf(stack(), paul.id);
		await stack().simulator.scriptFaults('addMember', [{ kind: 'unanswered' }]);

		await dora.user.matrix.inviteUser(roomId, paulGhost.userId);
		const lines = await waitForValue(
			async () => {
				const done = findLogLines(stack(), 'roomId', roomId, 'member change carried out');
				return done.length > 0 ? done : null;
			},
			'the member change carried out',
			{ timeoutMs: LONG_WAIT_MS }
		);

		expect(lines[0]).toMatchObject({ outcome: 'done', reason: 'already in the chat' });
		expect(findLogLines(stack(), 'roomId', roomId, 'member change postponed')).toHaveLength(1);
		const [chat] = await stack().simulator.listChatsOf(paul.id);
		expect(chat?.id).toBe(chatId);
		expect(await waitForInvitedOrJoined(dora, roomId, paulGhost.userId)).toMatch(/^(invite|join)$/);
		expect(await dora.user.matrix.fetchNotices(roomId, stack().botUserId)).toEqual([]);
	});

	it('revoke at once, with a notice that says why, an invite of anyone who is neither a ghost nor an internal user with a link, and ask Teams nothing', async () => {
		const emil = await linkGuestWithSubscription(stack(), 'emil');
		const nora = await addTeamsUser(stack(), 'Nora');
		const { chatId, roomId } = await openGroupRoom(stack(), [emil], [nora]);
		const stranger = await stack().registerUser('stranger');

		await emil.user.matrix.inviteUser(roomId, stranger.userId);
		await waitForLeave(emil.user.matrix, roomId, stranger.userId);

		expect(await waitForBotNotices(stack(), emil, roomId)).toEqual([INVITE_REVOKED_GROUP]);
		const [chat] = await stack().simulator.listChatsOf(nora.id);
		expect(chat?.id).toBe(chatId);
		expect(chat?.memberIds).toHaveLength(2);
		expect(findLogLines(stack(), 'roomId', roomId, 'member change queued')).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('remove from the Teams chat a ghost that an internal user removes from the room, which stays out', async () => {
		const flora = await linkGuestWithSubscription(stack(), 'flora');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const { chatId, roomId, members } = await openGroupRoom(stack(), [flora], [nora, omar]);
		const noraGhost = findGhostId(members, nora);

		await flora.user.matrix.kickUser(roomId, noraGhost);
		await waitForTeamsRemoval(stack(), chatId, nora.id);

		expect((await stack().simulator.listChatsOf(omar.id))[0]?.memberIds).toEqual(
			expect.not.arrayContaining([nora.id])
		);
		expect(await flora.user.matrix.fetchMembership(roomId, noraGhost)).toBe('leave');
		expect(await flora.user.matrix.fetchNotices(roomId, stack().botUserId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('bring back a ghost whose removal Teams refuses, which joins again, with a notice', async () => {
		const gina = await linkGuestWithSubscription(stack(), 'gina');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const { chatId, roomId, members } = await openGroupRoom(stack(), [gina], [nora, omar]);
		const omarGhost = findGhostId(members, omar);
		await stack().simulator.scriptFaults('removeMember', [{ kind: 'forbidden' }]);

		await gina.user.matrix.kickUser(roomId, omarGhost);
		await waitForJoinedAgain(gina, roomId, omarGhost);

		expect(await waitForBotNotices(stack(), gina, roomId)).toEqual([MEMBER_REMOVAL_UNSUPPORTED]);
		expect((await stack().simulator.listChatsOf(omar.id)).map(({ id }) => id)).toEqual([chatId]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('bring back a ghost whose removal keeps failing before it reaches Teams, once the retries end, with a notice', async () => {
		const hugo = await linkGuestWithSubscription(stack(), 'hugo');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const { chatId, roomId, members } = await openGroupRoom(stack(), [hugo], [nora, omar]);
		const omarGhost = findGhostId(members, omar);
		const unsent = Array.from({ length: RETRY_ATTEMPTS }, () => ({ kind: 'unsent' }) as const);
		await stack().simulator.scriptFaults('removeMember', unsent);

		await hugo.user.matrix.kickUser(roomId, omarGhost);
		await waitForJoinedAgain(hugo, roomId, omarGhost);

		expect(await waitForBotNotices(stack(), hugo, roomId)).toEqual([MEMBER_REMOVAL_FAILED]);
		expect(findLogLines(stack(), 'roomId', roomId, 'member change postponed')).toHaveLength(
			RETRY_ATTEMPTS - 1
		);
		expect((await stack().simulator.listChatsOf(omar.id)).map(({ id }) => id)).toEqual([chatId]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('bring back by a new invite an internal user whom a member of a higher level removes from the room and Teams refuses to remove, with a notice', async () => {
		const ivo = await linkGuestWithSubscription(stack(), 'ivo');
		const jade = await linkGuestWithSubscription(stack(), 'jade');
		const nora = await addTeamsUser(stack(), 'Nora');
		const { chatId, roomId } = await openGroupRoom(stack(), [ivo, jade], [nora]);
		// Between internal users of one level, Matrix lets none remove another: the bridge bot, the room's
		// creator, raises the level of one of them for this.
		await changePowerLevels(stack(), stack().botUserId, roomId, (levels) => ({
			...levels,
			users: { ...levels.users, [ivo.user.matrix.userId]: 100 }
		}));
		await stack().simulator.scriptFaults('removeMember', [{ kind: 'forbidden' }]);

		await ivo.user.matrix.kickUser(roomId, jade.user.matrix.userId);
		const membership = await waitForInvitedOrJoined(ivo, roomId, jade.user.matrix.userId);

		expect(membership).toMatch(/^(invite|join)$/);
		expect(await waitForBotNotices(stack(), ivo, roomId)).toEqual([MEMBER_REMOVAL_UNSUPPORTED]);
		const [chat] = await stack().simulator.listChatsOf(nora.id);
		expect(chat?.id).toBe(chatId);
		expect(chat?.memberIds).toContain(jade.teamsUserId);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("give its internal users the power to invite and to remove people, and nothing of the bridge bot's", async () => {
		const kai = await linkGuestWithSubscription(stack(), 'kai');
		const nora = await addTeamsUser(stack(), 'Nora');
		const { roomId, members } = await openGroupRoom(stack(), [kai], [nora]);
		const noraGhost = findGhostId(members, nora);
		const message = await waitForValue(
			async () => (await kai.user.matrix.fetchMessages(roomId, noraGhost))[0] ?? null,
			"the ghost's message"
		);

		const levels = await fetchPowerLevels(kai.user.matrix, roomId);

		expect(levels.users[kai.user.matrix.userId]).toBe(50);
		expect(levels).toMatchObject({ invite: 50, ban: 100, redact: 100, state_default: 100 });
		const refused = /failed with 403/;
		await expect(
			kai.user.matrix.sendState(roomId, 'm.room.name', { name: 'Un autre nom' })
		).rejects.toThrow(refused);
		await expect(
			kai.user.matrix.sendState(roomId, 'm.room.topic', { topic: 'Un autre sujet' })
		).rejects.toThrow(refused);
		await expect(kai.user.matrix.redact(roomId, message.eventId)).rejects.toThrow(refused);
		await expect(kai.user.matrix.banUser(roomId, noraGhost)).rejects.toThrow(refused);
	});

	it('leave to everyone in the room an event the room lists at the level of anyone, as a homeserver may have its new rooms do', async () => {
		const lena = await linkGuestWithSubscription(stack(), 'lena');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const { chatId, roomId } = await openGroupRoom(stack(), [lena], [nora]);
		// The examples of Synapse's default_power_level_content_override list an event type at 0
		// (configuration manual, v1.160.0, read 2026-12-24).
		await changePowerLevels(stack(), stack().botUserId, roomId, (levels) => ({
			...levels,
			events: { ...levels.events, 'm.room.message': 0 }
		}));

		// The bridge gives the levels again as the room follows the chat's members, before the message.
		await stack().simulator.changeMembers(chatId, { added: [omar.id] });
		await stack().simulator.postMessage(chatId, omar.id, '<p>Me voici</p>');
		const members = await waitForJoined(() => lena.user.matrix.fetchMembers(roomId), 4, [
			nora,
			omar
		]);
		const message = await waitForValue(
			async () =>
				(await lena.user.matrix.fetchMessages(roomId, findGhostId(members, omar)))[0] ?? null,
			"the newcomer's message"
		);

		expect(message.body).toBe('Me voici');
		await lena.user.matrix.sendText(roomId, 'Bienvenue');
		const levels = await fetchPowerLevels(lena.user.matrix, roomId);
		expect(levels.events).toMatchObject({ 'm.room.message': 0, 'm.room.name': 100 });
	});
});
