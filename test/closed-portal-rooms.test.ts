import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { findLogLines } from './harness/log-lines.js';
import type { TestMatrixUser } from './harness/matrix-user.js';
import {
	addTeamsUser,
	changePowerLevels,
	fetchPowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	registerGhostOf,
	waitForInvite,
	waitForLeave,
	waitForNotices
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// What every portal room says of itself under its name (#12).
const TOPIC =
	'Relié à une discussion Microsoft Teams. Ce salon n’est pas chiffré de bout en bout : vos messages quittent Twake Chat pour Teams.';
// The bridge bot's notice once it revoked an invite it did not send.
const INVITE_REVOKED =
	'Invitation retirée : seule la passerelle invite dans ce salon, et seulement les personnes de la discussion Teams à laquelle il est relié.';

describe('a portal room', () => {
	const stack = useStack({ internalUsers: ['amelie', 'bruno', 'chloe', 'denis', 'emma'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('of a 1:1 opens unencrypted and invite only, with the history visibility that shows a member the room from their invite, says that it is bridged to Teams, and lets its internal user neither invite, encrypt it nor change its power levels', async () => {
		const amelie = await linkGuestWithSubscription(stack(), 'amelie');
		const grace = await addTeamsUser(stack(), 'Grace');
		const stranger = await stack().registerUser('stranger');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, amelie.teamsUserId]);

		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(amelie);
		await amelie.user.matrix.joinRoom(roomId);

		await expectClosedPortalRoom(stack(), amelie.user.matrix, roomId, chat.id);
		await expect(amelie.user.matrix.inviteUser(roomId, stranger.userId)).rejects.toThrow(
			/failed with 403/
		);
	});

	it('of a group chat opens just as closed', async () => {
		const bruno = await linkGuestWithSubscription(stack(), 'bruno');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const chat = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, bruno.teamsUserId],
			'Projet'
		);

		await stack().simulator.postMessage(chat.id, nora.id, '<p>Bonjour à tous</p>');
		const { roomId } = await waitForInvite(bruno);
		await bruno.user.matrix.joinRoom(roomId);

		await expectClosedPortalRoom(stack(), bruno.user.matrix, roomId, chat.id);
	});

	it('of a 1:1 opened before #12, whose members may invite, gets the invite its internal user sends revoked at once, with a notice that says why', async () => {
		const chloe = await linkGuestWithSubscription(stack(), 'chloe');
		const grace = await addTeamsUser(stack(), 'Grace');
		const stranger = await stack().registerUser('stranger');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, chloe.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(chloe);
		await waitForBridgeBot(stack(), chloe.user.matrix, room.roomId);
		await openInvitesToMembers(stack(), room.ghostUserId, room.roomId);

		await chloe.user.matrix.inviteUser(room.roomId, stranger.userId);

		await waitForLeave(chloe.user.matrix, room.roomId, stranger.userId);
		const notices = await waitForNotices(stack(), chloe, room);
		expect(notices.map(({ body }) => body)).toEqual([INVITE_REVOKED]);
	});

	it("of a group whose members may invite gets every invite the bridge did not send revoked at once, a linked internal user's and a ghost's too, with the notice", async () => {
		const denis = await linkGuestWithSubscription(stack(), 'denis');
		const emma = await linkGuestWithSubscription(stack(), 'emma');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const paul = await addTeamsUser(stack(), 'Paul');
		const stranger = await stack().registerUser('stranger');
		// The ghost of a Teams user outside the chat.
		const ghost = await registerGhostOf(stack(), paul.id);
		const chat = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, denis.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, nora.id, '<p>Bonjour à tous</p>');
		const room = await joinPortalRoom(denis);
		await openInvitesToMembers(stack(), stack().botUserId, room.roomId);

		await denis.user.matrix.inviteUser(room.roomId, emma.user.matrix.userId);
		await denis.user.matrix.inviteUser(room.roomId, stranger.userId);
		await denis.user.matrix.inviteUser(room.roomId, ghost.userId);

		await waitForLeave(denis.user.matrix, room.roomId, emma.user.matrix.userId);
		await waitForLeave(denis.user.matrix, room.roomId, stranger.userId);
		await waitForLeave(denis.user.matrix, room.roomId, ghost.userId);
		const notices = await waitForNotices(stack(), denis, room, 3);
		expect(notices.map(({ body }) => body)).toEqual([
			INVITE_REVOKED,
			INVITE_REVOKED,
			INVITE_REVOKED
		]);
		// The ghost's invite is revoked, not declined as one into a room the bridge did not create.
		expect(
			findLogLines(stack(), 'roomId', room.roomId, 'invite of a ghost queued for decline')
		).toEqual([]);
	});
});

// What the room's state shows a member: no encryption; an invite-only room, read from one's invite;
// the topic; and the bridge information of MSC2346, under the proposal's type and under the one it
// lets a bridge use in its place. The member's attempt to encrypt the room, or to raise their own
// power level, is refused.
async function expectClosedPortalRoom(
	stack: Stack,
	member: TestMatrixUser,
	roomId: string,
	chatId: string
): Promise<void> {
	expect(await member.fetchState(roomId, 'm.room.encryption')).toBeNull();
	expect(await member.fetchState(roomId, 'm.room.join_rules')).toEqual({ join_rule: 'invite' });
	expect(await member.fetchState(roomId, 'm.room.history_visibility')).toEqual({
		history_visibility: 'invited'
	});
	expect(await member.fetchState(roomId, 'm.room.topic')).toMatchObject({ topic: TOPIC });
	const stateKey = `com.linagora.twake_teams_connect://msteams/${encodeURIComponent(chatId)}`;
	const bridgeInfo = {
		bridgebot: stack.botUserId,
		protocol: { id: 'msteams', displayname: 'Microsoft Teams' },
		channel: { id: chatId }
	};
	expect(await member.fetchState(roomId, 'm.bridge', stateKey)).toEqual(bridgeInfo);
	expect(await member.fetchState(roomId, 'uk.half-shot.bridge', stateKey)).toEqual(bridgeInfo);
	await expect(
		member.sendState(roomId, 'm.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' })
	).rejects.toThrow(/failed with 403/);
	const powerLevels = await fetchPowerLevels(member, roomId);
	await expect(
		member.sendState(roomId, 'm.room.power_levels', {
			...powerLevels,
			users: { ...powerLevels.users, [member.userId]: 100 }
		})
	).rejects.toThrow(/failed with 403/);
}

// A 1:1 opened before #12 holds the bridge bot, which reads the room's state to revoke an invite,
// and a new room gets it only after it invited its internal user: an invite sent before the bot
// joins gets its revocation refused for good.
async function waitForBridgeBot(
	stack: Stack,
	member: TestMatrixUser,
	roomId: string
): Promise<void> {
	await waitUntil(
		async () => (await member.fetchMembership(roomId, stack.botUserId)) === 'join',
		'the bridge bot to join the portal room'
	);
}

// The room's creator lets every member invite, as the preset's own power levels did in a 1:1 opened
// before #12.
async function openInvitesToMembers(
	stack: Stack,
	creatorUserId: string,
	roomId: string
): Promise<void> {
	await changePowerLevels(stack, creatorUserId, roomId, (levels) => ({ ...levels, invite: 0 }));
}
