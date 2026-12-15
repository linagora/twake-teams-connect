import { describe, expect, it } from 'vitest';

import { makeToken, runRegistrationCli } from './harness/bridge-process.js';
import { visit, type Page } from './harness/browser.js';
import { requestSignInUrls, signIn, waitForBotMessage } from './harness/linking.js';
import { getHomeserverProxy, useStack, type InternalUser, type Stack } from './harness/stack.js';

const NO_DOUBLE_PUPPET = 'l’administrateur de la passerelle doit terminer';

describe('the double-puppeting registration', () => {
	it('lists each allowlisted account in a namespace the bridge does not hold exclusively, and has no URL', async () => {
		const token = makeToken();
		const yaml = await runRegistrationCli(
			{
				APPSERVICE_ID: 'teams-connect',
				DOUBLE_PUPPET_AS_TOKEN: token,
				TENANTS: JSON.stringify({
					home: {
						id: '11111111-1111-1111-1111-111111111111',
						name: 'Contoso',
						emailDomains: ['contoso.test']
					}
				}),
				ALLOWLIST: JSON.stringify([
					{
						matrixUserId: '@alice.smith:example.org',
						email: 'alice@contoso.test',
						tenants: ['Contoso']
					},
					{ matrixUserId: '@bob:example.org', email: 'bob@contoso.test', tenants: ['Contoso'] }
				])
			},
			'double-puppet'
		);

		expect(yaml.replace(/^hs_token: ".+"$/mu, 'hs_token: <random>')).toBe(
			[
				'id: "teams-connect-double-puppet"',
				'url: null',
				`as_token: "${token}"`,
				'hs_token: <random>',
				'sender_localpart: "teamsbot-double-puppet"',
				'rate_limited: false',
				'namespaces:',
				'  users:',
				'    - exclusive: false',
				String.raw`      regex: "@alice\\.smith:example\\.org"`,
				'    - exclusive: false',
				String.raw`      regex: "@bob:example\\.org"`,
				'  aliases: []',
				'  rooms: []',
				''
			].join('\n')
		);
	});
});

describe('double puppeting', () => {
	// The homeserver runs the double-puppeting registration of an allowlist from before bob and dave
	// were on it, as when the platform did not load the registration of the allowlist's last change.
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'],
		doublePuppetUsers: ['alice', 'carol', 'erin', 'frank'],
		homeserverProxy: true
	});

	it('lets the bridge act as each account of the allowlist its registration came from, and as no other', async () => {
		const alice = await stack().registerInternalUser('alice');
		const bob = await stack().registerInternalUser('bob');
		const outsider = await stack().registerUser('outsider');

		expect(await askWhoAmIAs(stack(), alice.matrix.userId)).toBe(200);
		expect(await askWhoAmIAs(stack(), bob.matrix.userId)).toBe(403);
		expect(await askWhoAmIAs(stack(), outsider.userId)).toBe(403);
	});

	it('opens no sign-in for an account its registration does not cover, and says the bridge admin has to finish', async () => {
		const carol = await stack().registerInternalUser('carol');
		const dave = await stack().registerInternalUser('dave');

		const page = await openHomeSignInUrl(stack(), dave);

		expect(page.location).toBeNull();
		expect(page.status).toBe(403);
		expect(page.html).toContain(NO_DOUBLE_PUPPET);
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, carol.entry.email, 'Member');
		const carols = await requestSignInUrls(stack(), carol);
		await signIn(stack(), carols.urls.get(home.name) ?? '', carol.entry.email);
		await waitForBotMessage(stack(), carol, carols.roomId, /^Liaison établie/);
	});

	it('opens no sign-in when the homeserver answers for another user than the one it was asked about', async () => {
		const erin = await stack().registerInternalUser('erin');
		const proxy = getHomeserverProxy(stack());
		proxy.setWhoAmIFault('user_id_dropped');
		try {
			const page = await openHomeSignInUrl(stack(), erin);

			expect(page.status).toBe(403);
			expect(page.html).toContain(NO_DOUBLE_PUPPET);
		} finally {
			proxy.setWhoAmIFault('none');
		}
	});

	it('asks to try again later when the homeserver does not answer, and the same URL opens the sign-in once it does', async () => {
		const frank = await stack().registerInternalUser('frank');
		const { home } = stack().teams;
		const { urls } = await requestSignInUrls(stack(), frank);
		const url = urls.get(home.name) ?? '';
		const proxy = getHomeserverProxy(stack());
		proxy.setWhoAmIFault('server_error');
		let page: Page;
		try {
			page = await visit(url);
		} finally {
			proxy.setWhoAmIFault('none');
		}

		expect(page.status).toBe(500);
		expect(page.html).toContain('Rouvrez l’adresse de connexion dans quelques minutes');
		expect((await visit(url)).location?.pathname).toBe(`/${home.id}/oauth2/v2.0/authorize`);
	});
});

describe('double puppeting, before the homeserver loads its registration', () => {
	// The bridge holds a token that no registration the homeserver loaded has.
	const stack = useStack({
		internalUsers: ['grace'],
		env: { DOUBLE_PUPPET_AS_TOKEN: makeToken() }
	});

	it('opens no sign-in, and says the bridge admin has to finish', async () => {
		const grace = await stack().registerInternalUser('grace');

		const page = await openHomeSignInUrl(stack(), grace);

		expect(page.status).toBe(403);
		expect(page.html).toContain(NO_DOUBLE_PUPPET);
	});
});

// The page the user's sign-in URL of the home tenant opens, which the bridge bot sends for link.
async function openHomeSignInUrl(stack: Stack, user: InternalUser): Promise<Page> {
	const { urls } = await requestSignInUrls(stack, user);
	return visit(urls.get(stack.teams.home.name) ?? '');
}

// The status of a who-am-I in the user's name with the double-puppeting registration's token.
async function askWhoAmIAs(stack: Stack, userId: string): Promise<number> {
	const url = new URL('/_matrix/client/v3/account/whoami', stack.homeserverUrl);
	url.searchParams.set('user_id', userId);
	const response = await fetch(url, {
		headers: { authorization: `Bearer ${stack.doublePuppetToken}` }
	});
	await response.body?.cancel();
	return response.status;
}
