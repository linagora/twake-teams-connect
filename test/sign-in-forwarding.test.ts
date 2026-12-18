import { describe, expect, it } from 'vitest';

import {
	completeSignIn,
	requestSignInUrls,
	startSignIn,
	waitForBotMessage
} from './harness/linking.js';
import { useStack } from './harness/stack.js';

// Where another service, as the platform, receives the sign-in's callback for the bridge.
const REDIRECT_URI = 'https://platform.example.test/signin/callback';
const STATE_PREFIX = '0123456789ab.';

describe('a sign-in whose callback another service forwards to the bridge', () => {
	const stack = useStack({
		internalUsers: ['hana'],
		env: { SIGN_IN_REDIRECT_URI: REDIRECT_URI, SIGN_IN_STATE_PREFIX: STATE_PREFIX }
	});

	it('sends the browser back to the redirect URI with a state that starts with the prefix, and links once the callback reaches the bridge', async () => {
		const hana = await stack().registerInternalUser('hana');
		const { partner } = stack().teams;
		await stack().simulator.addUser(partner.id, hana.entry.email, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), hana);

		const callback = await startSignIn(stack(), urls.get(partner.name) ?? '', hana.entry.email);
		// The forwarding service's part: the callback reaches the bridge's own, as it came.
		const page = await completeSignIn(
			stack(),
			new URL(`/signin/callback${callback.search}`, stack().bridge.httpUrl)
		);

		expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
		expect(callback.searchParams.get('state')).toMatch(/^0123456789ab\.[\w-]{43}$/);
		expect(page.status).toBe(200);
		await waitForBotMessage(stack(), hana, roomId, /^Liaison établie avec Fabrikam/);
	});
});
