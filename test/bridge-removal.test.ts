import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { fetchLinkId } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { linkPartnerGuest, waitForSubscription } from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

// What the bridge bot tells an internal user in their direct chat once their bridge is removed.
const BRIDGE_REMOVED_NOTICE =
	/^La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible/;
// What it tells them once the allowlist no longer allows a link.
const LINKS_ENDED_NOTICE = /^La liste d’autorisation de la passerelle ne permet plus/;

// The bridge starts once more, as the platform starts the one it deletes: told that it is being
// removed, it closes what it opened in Twake Chat.
describe('a bridge that starts as being removed', () => {
	const stack = useStack({ internalUsers: ['rose'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('ends every link whatever its allowlist says, and tells its internal user in the direct chat where they linked that the bridge is removed, not that the allowlist changed, before the bot leaves the chat', async () => {
		const rose = await linkPartnerGuest(stack(), 'rose');
		await waitForSubscription(stack(), rose.teamsUserId);

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });

		await waitForBotMessage(stack(), rose.user, rose.roomId, BRIDGE_REMOVED_NOTICE);
		await waitUntil(
			async () =>
				(await rose.user.matrix.fetchMembership(rose.roomId, stack().botUserId)) === 'leave',
			'the bridge bot out of the direct chat'
		);
		expect(await fetchLinkId(stack().databaseUrl, rose.teamsUserId)).toBeNull();
		expect(await stack().simulator.listSubscriptions()).toEqual([]);
		const said = await rose.user.matrix.fetchMessages(rose.roomId, stack().botUserId);
		expect(said.filter(({ body }) => LINKS_ENDED_NOTICE.test(body ?? ''))).toEqual([]);
		expect(said.filter(({ body }) => BRIDGE_REMOVED_NOTICE.test(body ?? ''))).toHaveLength(1);
	});
});
