import { afterEach, describe, expect, it } from 'vitest';

import { READY_SIGN_IN_URLS_STARTS } from './harness/languages.js';
import {
	hideIssuedTokens,
	joinBotChat,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { useStack } from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';

const FIRST_MESSAGE = /^Bonjour/;

// A tenant admin who invited a guest account sent no email: the person's first sign-in at the bridge's
// sign-in URL redeems the invitation, as the runs of 2026-12-22 to 24 saw (docs/research/
// 2026-12-23-tenant-setup-run.md, section 8.1, Q1), and the simulator plays it.
describe('the sign-in URL of a guest account whose invitation is pending', () => {
	const stack = useStack({ internalUsers: ['ivan', 'judy'] });

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('accepts the invitation and makes the link', async () => {
		const ivan = await stack().registerInternalUser('ivan');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, ivan.entry.email, 'Member');
		const guestId = await stack().simulator.addPendingGuest(partner.id, ivan.entry.email);
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('PendingAcceptance');
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain();
		const roomId = await joinBotChat(stack(), ivan);
		const first = await waitForBotMessage(stack(), ivan, roomId, FIRST_MESSAGE);
		const urls = readSignInUrls(stack(), first.body);
		// The invitation outlives the bridge's restart, and no URL has redeemed it.
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('PendingAcceptance');

		const callback = await signIn(stack(), urls.get(partner.name) ?? '', ivan.entry.email);

		expect(callback.status).toBe(200);
		const linked = await waitForBotMessage(stack(), ivan, roomId, /^Liaison établie avec Fabrikam/);
		expect(linked.body).toBe(
			`Liaison établie avec ${partner.name} : la passerelle agit dans Teams par votre compte invité ${ivan.entry.email}.`
		);
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('Accepted');
	});

	it('is given once the account is ready, after the bot told that the access was being prepared, and the sign-in accepts the invitation as it makes the link', async () => {
		const judy = await stack().registerInternalUser('judy');
		const { home, partner } = stack().teams;
		const entry = (preparing: readonly string[]): object => ({
			...toAllowlistSetting(judy.entry),
			preparing
		});
		await stack().simulator.addUser(home.id, judy.entry.email, 'Member');
		const guestId = await stack().simulator.addPendingGuest(partner.id, judy.entry.email);
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ ALLOWLIST: JSON.stringify([entry([partner.name])]) });
		const roomId = await joinBotChat(stack(), judy);
		const first = await waitForBotMessage(stack(), judy, roomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([home.name]);
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('PendingAcceptance');

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ ALLOWLIST: JSON.stringify([entry([])]) });

		const ready = await waitForBotMessage(stack(), judy, roomId, READY_SIGN_IN_URLS_STARTS.fr);
		const urls = readSignInUrls(stack(), ready.body);
		expect([...urls.keys()]).toEqual([partner.name]);
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('PendingAcceptance');
		await signIn(stack(), urls.get(partner.name) ?? '', judy.entry.email);
		await waitForBotMessage(stack(), judy, roomId, /^Liaison établie avec Fabrikam/);
		expect(await stack().simulator.fetchExternalUserState(guestId)).toBe('Accepted');
	});
});
