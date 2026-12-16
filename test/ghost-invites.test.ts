import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { findLogLines, waitForRoomLogLine } from './harness/log-lines.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	registerGhostOf,
	waitForLeave
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';

// The bridge bot's notice to an internal user who invited a ghost into a room the bridge did not
// create (#12).
const GHOST_INVITE_DECLINED =
	'Une personne de Microsoft Teams ne peut pas être invitée : pour lui écrire, envoyez ici chat <email>.';
const QUEUED_FOR_DECLINE = 'invite of a ghost queued for decline';

describe('a ghost invited into a room the bridge did not create', () => {
	const stack = useStack({ internalUsers: ['fanny', 'gaspard'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('declines, from a room as from a direct chat, and the bridge bot tells the inviter, in their latest direct chat with it, to use the chat command', async () => {
		const fanny = await linkGuestWithSubscription(stack(), 'fanny');
		const hugo = await addTeamsUser(stack(), 'Hugo', stack().teams.partner);
		const ghost = await registerGhostOf(stack(), hugo.id);
		const directChatId = await stack().openDirectChat(fanny.user.matrix);
		// The invite of someone else than a ghost, which reaches the bridge in a room its bot is in.
		const colleague = await stack().registerUser('colleague');
		await fanny.user.matrix.inviteUser(directChatId, colleague.userId);

		const roomId = await fanny.user.matrix.createRoom([ghost.userId]);
		const ghostDirectChatId = await fanny.user.matrix.createDirectChat(ghost.userId);

		await waitForLeave(fanny.user.matrix, roomId, ghost.userId);
		await waitForLeave(fanny.user.matrix, ghostDirectChatId, ghost.userId);
		const notice = await waitForBotMessage(
			stack(),
			fanny.user,
			directChatId,
			/^Une personne de Microsoft Teams/,
			2
		);
		expect(notice.body).toBe(GHOST_INVITE_DECLINED);
		expect(await fanny.user.matrix.fetchMembership(directChatId, colleague.userId)).toBe('invite');
		expect(findLogLines(stack(), 'roomId', directChatId, QUEUED_FOR_DECLINE)).toEqual([]);
	});

	it('declines with no notice when the inviter has no direct chat with the bridge bot', async () => {
		const gaspard = await stack().registerInternalUser('gaspard');
		const ines = await addTeamsUser(stack(), 'Ines', stack().teams.partner);
		const ghost = await registerGhostOf(stack(), ines.id);

		const roomId = await gaspard.matrix.createRoom([ghost.userId]);

		await waitForLeave(gaspard.matrix, roomId, ghost.userId);
		const queued = await waitForRoomLogLine(stack(), roomId, QUEUED_FOR_DECLINE);
		expect(queued['noticed']).toBe(false);
	});
});
