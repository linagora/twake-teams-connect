import { afterEach, describe, expect, it } from 'vitest';

import {
	expectPortalRoomClosedForNoLink,
	findMembership,
	waitForMembersAsBot
} from './harness/closed-rooms.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForInvite
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';

describe('the portal rooms of the links the allowlist no longer allows', () => {
	const stack = useStack({ internalUsers: ['dora', 'edgar'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("are left by their user when the bridge starts, the ghost of their Teams account taking their place in a group that another internal user's link keeps, and a room that has no linked internal user left closes", async () => {
		const dora = await linkGuestWithSubscription(stack(), 'dora');
		const edgar = await linkGuestWithSubscription(stack(), 'edgar');
		const sia = await addTeamsUser(stack(), 'Sia');
		const grace = await addTeamsUser(stack(), 'Grace');
		const direct = await stack().simulator.createChat('oneOnOne', [sia.id, dora.teamsUserId]);
		await stack().simulator.postMessage(direct.id, sia.id, '<p>Bonjour</p>');
		const directRoom = await joinPortalRoom(dora);
		await waitForContents(dora, directRoom, 1);
		const group = await stack().simulator.createChat(
			'group',
			[grace.id, dora.teamsUserId, edgar.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(group.id, grace.id, '<p>Salut</p>');
		const { roomId: groupRoomId } = await waitForInvite(dora);
		await dora.user.matrix.joinRoom(groupRoomId);
		await waitForInvite(edgar);
		await edgar.user.matrix.joinRoom(groupRoomId);

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({
			ALLOWLIST: JSON.stringify([toAllowlistSetting(edgar.user.entry)])
		});

		await expectPortalRoomClosedForNoLink(stack(), directRoom.roomId, [
			dora.user.matrix.userId,
			directRoom.ghostUserId
		]);
		const members = await waitForMembersAsBot(
			stack(),
			groupRoomId,
			(listed) =>
				findMembership(listed, dora.user.matrix.userId) === 'leave' &&
				listed.some(
					({ displayName, membership }) =>
						displayName === `${dora.user.entry.localpart} (Teams)` && membership === 'join'
				),
			'the user out of the group, and the ghost of their Teams account in it'
		);
		expect(findMembership(members, edgar.user.matrix.userId)).toBe('join');
		expect(findMembership(members, stack().botUserId)).toBe('join');
	});
});
