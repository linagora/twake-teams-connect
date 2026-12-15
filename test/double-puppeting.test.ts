import { describe, expect, it } from 'vitest';

import { makeToken, runRegistrationCli } from './harness/bridge-process.js';
import { useStack, type Stack } from './harness/stack.js';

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
	// The homeserver runs the double-puppeting registration of an allowlist from before bob was on
	// it, as when the platform did not load the registration of the allowlist's last change.
	const stack = useStack({ internalUsers: ['alice', 'bob'], doublePuppetUsers: ['alice'] });

	it('lets the bridge act as each account of the allowlist its registration came from, and as no other', async () => {
		const alice = await stack().registerInternalUser('alice');
		const bob = await stack().registerInternalUser('bob');
		const outsider = await stack().registerUser('outsider');

		expect(await askWhoAmIAs(stack(), alice.matrix.userId)).toBe(200);
		expect(await askWhoAmIAs(stack(), bob.matrix.userId)).toBe(403);
		expect(await askWhoAmIAs(stack(), outsider.userId)).toBe(403);
	});
});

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
