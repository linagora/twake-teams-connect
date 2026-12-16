import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { hideIssuedTokens } from './harness/linking.js';
import type { TestMatrixUser } from './harness/matrix-user.js';
import { addTeamsUser, linkGuestWithSubscription, waitForInvite } from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';

// What every portal room says of itself under its name (#12).
const TOPIC =
	'Relié à une discussion Microsoft Teams. Ce salon n’est pas chiffré de bout en bout : vos messages quittent Twake Chat pour Teams.';

describe('a portal room', () => {
	const stack = useStack({ internalUsers: ['amelie', 'bruno'] });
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
	const powerLevels = powerLevelsContent.parse(
		await member.fetchState(roomId, 'm.room.power_levels')
	);
	await expect(
		member.sendState(roomId, 'm.room.power_levels', {
			...powerLevels,
			users: { ...powerLevels.users, [member.userId]: 100 }
		})
	).rejects.toThrow(/failed with 403/);
}

const powerLevelsContent = z.looseObject({ users: z.record(z.string(), z.number()) });
