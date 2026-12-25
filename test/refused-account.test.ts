import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { followRedirect } from './harness/browser.js';
import { requestSignInUrls, signIn, waitForBotMessage } from './harness/linking.js';
import { fetchLinkId } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';

describe('a sign-in refused for another account than the entry’s', () => {
	const stack = useStack({ internalUsers: ['alice'] });

	it('names the account that signed in and sends its person to their organization admin, after which the same sign-in URL links it', async () => {
		const alice = await stack().registerInternalUser('alice');
		const { partner } = stack().teams;
		// The partner tenant invited the guest account at a personal address, where the entry has the
		// person's Twake address. An apostrophe is legal in an address, and the page that names it
		// must not take it for markup.
		const suffix = randomUUID().slice(0, 8);
		const invitedAt = `alice.o'perso-${suffix}@gmail.test`;
		const guestId = await stack().simulator.addUser(partner.id, invitedAt, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), alice);
		const url = urls.get(partner.name) ?? '';

		const refused = await signIn(stack(), url, invitedAt);

		expect(refused.status).toBe(403);
		expect(refused.html).toContain(`avec le compte alice.o&#39;perso-${suffix}@gmail.test,`);
		expect(refused.html).toMatch(
			/demandez à l’administrateur de votre organisation de remplacer l’adresse de votre entrée par celle de ce compte/
		);
		expect(refused.html).toMatch(
			/puis rouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée\u00A0: elle liera ce compte/
		);
		expect(await fetchLinkId(stack().databaseUrl, guestId)).toBeNull();

		// The organization admin changes the entry's address: the platform starts the bridge again
		// with it.
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({
			ALLOWLIST: JSON.stringify(
				stack().teams.allowlist.map((user) =>
					user.name === alice.entry.name
						? { ...toAllowlistSetting(user), email: invitedAt }
						: toAllowlistSetting(user)
				)
			)
		});

		const authorize = await followRedirect(url);
		stack().logGuard.addCanary(authorize.searchParams.get('state') ?? '');
		expect(authorize.searchParams.get('login_hint')).toBe(invitedAt);
		const linked = await signIn(stack(), url, invitedAt);

		expect(linked.status).toBe(200);
		const confirmation = await waitForBotMessage(stack(), alice, roomId, /^Liaison établie/);
		expect(confirmation.body).toBe(
			`Liaison établie avec ${partner.name} : la passerelle agit dans Teams par votre compte invité ${invitedAt}.`
		);
		expect(await fetchLinkId(stack().databaseUrl, guestId)).not.toBeNull();
	});
});
