import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeGraphAdapter } from '../src/product/graph/adapter.js';
import type { AccountAddress, AdapterResult } from '../src/product/port.js';

// The address that the Graph adapter gives of a link's account, from the answers Graph gives for it.
// No Docker: the simulator's adapter never reaches the Graph client, so this runs the Graph adapter
// as it runs against Graph, with the answers of its fetch made here.

const GRAPH_URL = 'https://graph.test/v1.0';
const ACCESS = { tenantId: 'tenant', teamsUserId: 'user', accessToken: 'access-token' };
const GUEST_NAME = 'ada_partner.test#EXT#@contoso.test';

const requested: string[] = [];

function readAddressOf(answer: Response): Promise<AdapterResult<AccountAddress>> {
	vi.stubGlobal(
		'fetch',
		vi.fn((input: string | URL | Request) => {
			requested.push(String(input));
			return Promise.resolve(answer);
		})
	);
	const adapter = makeGraphAdapter({
		client: { clientId: 'app', clientSecret: 'client-secret' },
		logger: pino({ level: 'silent' }),
		graphUrl: GRAPH_URL
	});
	return adapter.readAccountEmail(ACCESS);
}

describe("the address of a link's account", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		requested.length = 0;
	});

	it('is the one of its mailbox, which a guest account was invited at, and nothing else is asked', async () => {
		const read = await readAddressOf(
			Response.json({ mail: 'ada@partner.test', userPrincipalName: GUEST_NAME })
		);

		expect(read).toEqual({ ok: true, value: { email: 'ada@partner.test' } });
		expect(requested.map(decodeURIComponent)).toEqual([
			`${GRAPH_URL}/me?$select=mail,userPrincipalName`
		]);
	});

	it.each([
		['none', { userPrincipalName: 'ada@contoso.test' }],
		['a null one', { mail: null, userPrincipalName: 'ada@contoso.test' }],
		['an empty one', { mail: '', userPrincipalName: 'ada@contoso.test' }]
	])(
		'is its user principal name for an account whose mailbox has %s',
		async (_description, answer) => {
			expect(await readAddressOf(Response.json(answer))).toEqual({
				ok: true,
				value: { email: 'ada@contoso.test' }
			});
		}
	);

	it('is not told once Microsoft refuses the access token, which breaks the link', async () => {
		const refused = Response.json(
			{ error: { code: 'InvalidAuthenticationToken' } },
			{ status: 401 }
		);

		expect(await readAddressOf(refused)).toMatchObject({
			ok: false,
			failure: 'SIGN_IN_REQUIRED'
		});
	});
});
