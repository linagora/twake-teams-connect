import { createHash, randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';

import {
	CAPABILITIES,
	type AdapterResult,
	type Connection,
	type TeamsAdapter,
	type TeamsUserType
} from '../../src/product/port.js';

export interface ContractAccount {
	readonly tenantId: string;
	readonly email: string;
	readonly type: TeamsUserType;
}

// What the contract suite needs from an adapter under test, and from the Microsoft it reaches.
export interface ContractTarget {
	readonly adapter: TeamsAdapter;
	// The same adapter, sending another client secret than its app registration's.
	readonly adapterWithWrongSecret: TeamsAdapter;
	readonly redirectUri: string;
	readonly licensed: ContractAccount;
	readonly guest: ContractAccount;
	// Signs in as the given address on the page the URL opens, and returns where that page sends
	// the browser: the redirect URI, with the authorization code and the state.
	signIn(url: string, email: string): Promise<URL>;
}

interface Authorization {
	readonly code: string;
	readonly codeVerifier: string;
}

// The TeamsAdapter's contract, for any adapter: CI runs it against the simulator; it runs against
// Graph by hand, with accounts of a real tenant.
export function describeTeamsAdapterContract(
	name: string,
	makeTarget: () => Promise<ContractTarget>
): void {
	describe(`the TeamsAdapter contract: ${name}`, () => {
		let target: ContractTarget | null = null;
		beforeAll(async () => {
			target = await makeTarget();
		});
		const current = (): ContractTarget => {
			if (target === null) throw new Error('The contract target did not start');
			return target;
		};

		it('connects a licensed account, and reads its id, tenant, type and email address', async () => {
			const { adapter, licensed } = current();
			const connection = expectSuccess(
				await connect(adapter, current(), licensed, await authorize(current(), licensed))
			);

			expect(connection.account).toEqual({
				id: expect.any(String),
				tenantId: licensed.tenantId,
				type: 'Member',
				email: licensed.email
			});
			expect(connection.refreshToken).not.toBe('');
		});

		it('connects a guest account, in the tenant that invited it, with the address it was invited with', async () => {
			const { adapter, guest } = current();
			const connection = expectSuccess(
				await connect(adapter, current(), guest, await authorize(current(), guest))
			);

			expect(connection.account).toEqual({
				id: expect.any(String),
				tenantId: guest.tenantId,
				type: 'Guest',
				email: guest.email
			});
		});

		it('refuses a code redeemed twice', async () => {
			const { adapter, licensed } = current();
			const authorization = await authorize(current(), licensed);

			expect((await connect(adapter, current(), licensed, authorization)).ok).toBe(true);
			expect(await connect(adapter, current(), licensed, authorization)).toEqual({
				ok: false,
				failure: 'REFUSED'
			});
		});

		it('refuses a code with a verifier other than the one its challenge came from', async () => {
			const { adapter, licensed } = current();
			const authorization = await authorize(current(), licensed);
			const otherVerifier = randomBytes(32).toString('base64url');

			expect(
				await connect(adapter, current(), licensed, {
					...authorization,
					codeVerifier: otherVerifier
				})
			).toEqual({ ok: false, failure: 'REFUSED' });
		});

		it('refuses a client that sends another secret than its app registration', async () => {
			const { adapterWithWrongSecret, licensed } = current();
			const authorization = await authorize(current(), licensed);

			expect(await connect(adapterWithWrongSecret, current(), licensed, authorization)).toEqual({
				ok: false,
				failure: 'REFUSED'
			});
		});

		it('lists, for a link, only capabilities of the port', async () => {
			const { adapter, guest } = current();
			const { account } = expectSuccess(
				await connect(adapter, current(), guest, await authorize(current(), guest))
			);
			const capabilities = expectSuccess(
				await adapter.listCapabilities({ tenantId: account.tenantId, teamsUserId: account.id })
			);

			expect(capabilities.filter((capability) => !isKnownCapability(capability))).toEqual([]);
		});

		it('passes its health check', async () => {
			expect(await current().adapter.isHealthy()).toBe(true);
		});
	});
}

async function authorize(target: ContractTarget, account: ContractAccount): Promise<Authorization> {
	const codeVerifier = randomBytes(32).toString('base64url');
	const state = randomBytes(32).toString('base64url');
	const url = target.adapter.makeAuthorizeUrl({
		tenantId: account.tenantId,
		state,
		codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url'),
		loginHint: account.email,
		redirectUri: target.redirectUri
	});
	const redirect = await target.signIn(url, account.email);
	expect(`${redirect.origin}${redirect.pathname}`).toBe(target.redirectUri);
	expect(redirect.searchParams.get('state')).toBe(state);
	const code = redirect.searchParams.get('code');
	if (code === null) throw new Error('The sign-in gave no authorization code');
	return { code, codeVerifier };
}

async function connect(
	adapter: TeamsAdapter,
	target: ContractTarget,
	account: ContractAccount,
	authorization: Authorization
): Promise<AdapterResult<Connection>> {
	return adapter.connect({
		tenantId: account.tenantId,
		code: authorization.code,
		codeVerifier: authorization.codeVerifier,
		redirectUri: target.redirectUri
	});
}

function expectSuccess<T>(result: AdapterResult<T>): T {
	if (!result.ok) throw new Error(`The adapter answered ${result.failure}`);
	return result.value;
}

function isKnownCapability(capability: string): boolean {
	return (CAPABILITIES as readonly string[]).includes(capability);
}
