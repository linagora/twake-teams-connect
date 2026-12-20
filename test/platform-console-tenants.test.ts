import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

const WAITING = 'waiting for its home tenant';

const ADA: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const OLGA: FakePerson = { email: 'olga.owner@acme.example.test', name: 'Olga Owner' };
const GINA: FakePerson = { email: 'gina.owner@globex.example.test', name: 'Gina Globex' };

// A partner tenant that the bridge of Acme holds from the start, whose id is its own.
const FABRIKAM = {
	id: randomUUID(),
	name: 'Fabrikam Partners',
	emailDomains: ['fabrikam.test', 'fabrikam.example.test']
};

describe("the console's tenants of an organization", () => {
	let sso: FakeSso;
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let ada: ConsoleSession;
	let olga: ConsoleSession;
	let gina: ConsoleSession;
	let anonymous: ReturnType<typeof makeConsoleClient>['callWithoutToken'];

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		directory.setDirectory([
			{
				id: 'acme',
				name: 'Acme Industries',
				domain: 'acme.example.test',
				users: [
					{
						uid: 'olga',
						displayName: OLGA.name,
						mail: OLGA.email,
						role: 'owner'
					}
				]
			},
			{
				id: 'globex',
				name: 'Globex',
				domain: 'globex.example.test',
				users: [{ uid: 'gina', displayName: GINA.name, mail: GINA.email, role: 'owner' }]
			}
		]);
		workplace = await startFakeWorkplace(new Map());
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email], ldapRest: directory },
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		const client = makeConsoleClient(platform, sso);
		ada = client.signIn(ADA);
		olga = client.signIn(OLGA);
		gina = client.signIn(GINA);
		anonymous = client.callWithoutToken;
		// Acme's bridge waits for its home tenant and holds a partner tenant; Globex has no bridge.
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: 'acme',
			serverName: 'acme.example.test',
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: 'https://chat.acme.example.test'
		});
		expect(created.status).toBe(201);
		const bridgeId = (created.body as { id: string }).id;
		const tenanted = await platform.callApi('PUT', `/bridges/${bridgeId}/tenants`, {
			partners: [FABRIKAM]
		});
		expect(tenanted.status).toBe(200);
	}, 180_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await directory?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	describe('what the section reads', () => {
		it("tells an organization admin their bridge's state, its tenants and the connection URLs not used yet, with the app's id", async () => {
			const answer = await olga.call('GET', '/organizations/acme/tenants');

			expect(answer.status).toBe(200);
			expect(answer.body).toEqual({
				bridge: { state: WAITING, failedStep: null },
				tenants: { home: null, partners: [FABRIKAM] },
				connections: [],
				appId: microsoft.clientId
			});
		});

		it('tells an organization without a bridge so, with no tenant', async () => {
			const answer = await gina.call('GET', '/organizations/globex/tenants');

			expect(answer.body).toEqual({
				bridge: null,
				tenants: { home: null, partners: [] },
				connections: [],
				appId: microsoft.clientId
			});
		});

		it("tells a platform admin the tenants of any organization, and turns away an organization's admin from another's, and a caller without a token", async () => {
			const asPlatformAdmin = await ada.call('GET', '/organizations/acme/tenants');
			const asOtherAdmin = await gina.call('GET', '/organizations/acme/tenants');
			const withoutToken = await anonymous('GET', '/organizations/acme/tenants');

			expect(asPlatformAdmin.status).toBe(200);
			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			expect(withoutToken.status).toBe(401);
		});
	});
});
