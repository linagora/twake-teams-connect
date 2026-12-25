import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	relinkFromNotice,
	waitForBotMessage
} from './harness/linking.js';
import { addTeamsUser, linkGuestWithSubscription } from './harness/portal-rooms.js';
import { fetchLinkPeriods } from './harness/postgres.js';
import { useStack } from './harness/stack.js';

describe("a link's period, which the platform's statements read", () => {
	const stack = useStack({ internalUsers: ['lena'] });

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('opens when the link is made, goes on through a break and a relink, and closes when the link ends', async () => {
		const before = new Date();
		const guest = await linkGuestWithSubscription(stack(), 'lena');
		const matrixUserId = guest.user.entry.matrixUserId;
		const [opened, ...others] = await fetchLinkPeriods(stack().databaseUrl, matrixUserId);
		expect(others).toEqual([]);
		expect(opened).toMatchObject({ tenantId: stack().teams.partner.id, endedAt: null });
		expect(opened?.startedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1_000);

		// Revoked before the chat comes, as in broken-link.test.ts: the inbox pass that reads the
		// chat's creation keeps the link's access token for the rest of the pass, and would read the
		// chat's next message with it.
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		const teamsUser = await addTeamsUser(stack(), 'Marc');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		const broken = await fetchLinkPeriods(stack().databaseUrl, matrixUserId);
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);
		const relinked = await fetchLinkPeriods(stack().databaseUrl, matrixUserId);

		expect(broken).toEqual([opened]);
		expect(relinked).toEqual([opened]);

		const unlinked = await askBot(stack(), guest.user, guest.roomId, 'unlink');

		expect(unlinked).toBe(
			`Liaison supprimée : ${stack().teams.partner.name}. Vous quittez les salons de ce tenant.`
		);
		const [ended, ...more] = await fetchLinkPeriods(stack().databaseUrl, matrixUserId);
		expect(more).toEqual([]);
		expect(ended).toMatchObject({
			id: opened?.id,
			linkId: opened?.linkId,
			startedAt: opened?.startedAt
		});
		expect(ended?.endedAt).toBeInstanceOf(Date);
		expect(ended?.endedAt?.getTime()).toBeGreaterThanOrEqual(opened?.startedAt.getTime() ?? 0);
	}, 180_000);
});
