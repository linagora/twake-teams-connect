import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeOnboardingSettings } from './harness/certificates.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	readTenantAccounts,
	removeSavedAccount,
	removeTenantSetup,
	saveAssignedAccount,
	saveTenantSetup,
	setBridgeAllowlist
} from './harness/postgres.js';

const ORGANIZATION = 'org-update-urls';
const SERVER_NAME = `${ORGANIZATION}.example.com`;

// The tenants of the organization's bridge: its home tenant, a partner that a session set up, one that
// a session left incomplete, and one that was set up by hand.
const HOME = { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] };
const SET_UP = { id: randomUUID(), name: 'Fabrikam Partners', emailDomains: ['fabrikam.test'] };
const INCOMPLETE = { id: randomUUID(), name: 'Tailwind Partners', emailDomains: ['tailwind.test'] };
const BY_HAND = { id: randomUUID(), name: 'Wingtip Partners', emailDomains: ['wingtip.test'] };

function makeEntry(localpart: string, address: string, tenants: readonly string[]) {
	return { matrixUserId: `@${localpart}:${SERVER_NAME}`, email: address, tenants: [...tenants] };
}

// People of the allowlist: two of the set up tenant's, whose accounts its session assigned, one of the
// incomplete tenant's and one of the tenant set up by hand.
const ADA = makeEntry('ada', 'ada@elsewhere.test', [SET_UP.name]);
const GRACE = makeEntry('grace', 'grace@elsewhere.test', [SET_UP.name]);
const IRIS = makeEntry('iris', 'iris@elsewhere.test', [INCOMPLETE.name]);
const HEDY = makeEntry('hedy', 'hedy@elsewhere.test', [BY_HAND.name]);

interface ConnectionAnswer {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: string;
	readonly tenantId: string | null;
	readonly url: string;
	readonly expiresAt: string;
}

interface ViewedTenant {
	readonly id: string;
	readonly setup: string;
	readonly changes?: readonly { readonly kind: string; readonly matrixUserId: string }[];
}

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe('the update URLs and the changes waiting of a tenant that a session set up', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	const ask = (body: unknown) => platform.callApi('POST', `/bridges/${bridgeId}/connections`, body);
	const readTenants = async (): Promise<ViewedTenant[]> => {
		const view = (await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
			tenants: { home?: ViewedTenant; partners: ViewedTenant[] };
		};
		return [
			...(view.tenants.home === undefined ? [] : [view.tenants.home]),
			...view.tenants.partners
		];
	};
	const readTenant = async (id: string): Promise<ViewedTenant | undefined> =>
		(await readTenants()).find((tenant) => tenant.id === id);
	const readRecords = async (): Promise<TracedRecord[]> =>
		(
			(await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`)).body as {
				records: TracedRecord[];
			}
		).records.reverse();

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }]])
		);
		// The platform knows an onboarding app, whose sessions these tests do not run.
		const onboarding = makeOnboardingSettings();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: onboarding.settings
		});
		platform.logGuard.addCanary(onboarding.keyCanary);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`,
			tenants: { home: HOME, partners: [SET_UP, INCOMPLETE, BY_HAND] }
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, IRIS, HEDY]);
		// A session set up one partner tenant and assigned its two people, and stopped at a step in another.
		await saveTenantSetup(platform.databaseUrl, bridgeId, SET_UP.id, {
			state: 'done',
			failedStep: null
		});
		await saveTenantSetup(platform.databaseUrl, bridgeId, INCOMPLETE.id, {
			state: 'incomplete',
			failedStep: 'invitation'
		});
		for (const person of [ADA, GRACE]) {
			await saveAssignedAccount(platform.databaseUrl, bridgeId, SET_UP.id, {
				matrixUserId: person.matrixUserId,
				address: person.email
			});
		}
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('shows a tenant that a session set up as done while the allowlist asks for nothing more, and one set up by hand as such, with no change for the people it names', async () => {
		const [home, setUp, incomplete, byHand] = [HOME, SET_UP, INCOMPLETE, BY_HAND].map(
			async ({ id }) => readTenant(id)
		);

		expect(await setUp).toMatchObject({ setup: 'done' });
		expect(await setUp).not.toHaveProperty('changes');
		expect(await incomplete).toMatchObject({ setup: 'incomplete' });
		// Nobody set the home tenant and the third partner up: no record says what was done there, so
		// that no person reads as waiting, which no update session would ask to be.
		expect(await home).toMatchObject({ setup: 'byHand' });
		expect(await byHand).toMatchObject({ setup: 'byHand' });
		expect(await byHand).not.toHaveProperty('changes');
	});

	it('puts the tenant in changes waiting where a person is added or an address changes, the earlier address a departure, and removes nothing', async () => {
		const grace = makeEntry('grace', 'grace.new@elsewhere.test', [SET_UP.name]);
		const dana = makeEntry('dana', 'dana@elsewhere.test', [SET_UP.name]);

		await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, grace, dana, IRIS, HEDY]);

		const waiting = await readTenant(SET_UP.id);
		expect(waiting).toMatchObject({ setup: 'waiting' });
		// The person added, and the one whose address changed, whose earlier account stays recorded, assigned,
		// and is a departure: the account at the earlier address leaves where the one at the new is added.
		expect(waiting?.changes).toEqual([
			{ kind: 'person added', matrixUserId: grace.matrixUserId },
			{ kind: 'person added', matrixUserId: dana.matrixUserId },
			{ kind: 'person left', matrixUserId: grace.matrixUserId }
		]);
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[SET_UP.id] ?? [];
		expect(kept.map(({ address }) => address).sort()).toEqual([ADA.email, GRACE.email].sort());
		expect((await readTenant(INCOMPLETE.id))?.setup).toBe('incomplete');

		await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, IRIS, HEDY]);
		expect((await readTenant(SET_UP.id))?.setup).toBe('done');
	});

	it('puts the tenant in changes waiting where a person is no longer named, a person put back before a session removed anything not being one, and removes nothing', async () => {
		await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, IRIS, HEDY]);

		const waiting = await readTenant(SET_UP.id);

		expect(waiting).toMatchObject({ setup: 'waiting' });
		expect(waiting?.changes).toEqual([{ kind: 'person left', matrixUserId: GRACE.matrixUserId }]);
		// The answer removes nothing: the account stays recorded, assigned, for the session to remove.
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[SET_UP.id] ?? [];
		expect(kept.map(({ address, isAssigned }) => [address, isAssigned]).sort()).toEqual(
			[
				[ADA.email, true],
				[GRACE.email, true]
			].sort()
		);

		await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, IRIS, HEDY]);
		const back = await readTenant(SET_UP.id);
		expect(back?.setup).toBe('done');
		expect(back).not.toHaveProperty('changes');
	});

	it('counts the unticking of a tenant in a person’s entry as that person leaving that tenant, and no other', async () => {
		// A person whom two set up tenants name, whose account each session assigned.
		await saveTenantSetup(platform.databaseUrl, bridgeId, HOME.id, {
			state: 'done',
			failedStep: null
		});
		await saveAssignedAccount(platform.databaseUrl, bridgeId, HOME.id, {
			matrixUserId: ADA.matrixUserId,
			address: ADA.email
		});
		const inBoth = makeEntry('ada', ADA.email, [SET_UP.name, HOME.name]);
		try {
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [inBoth, GRACE, IRIS, HEDY]);
			expect((await readTenant(SET_UP.id))?.setup).toBe('done');
			expect((await readTenant(HOME.id))?.setup).toBe('done');

			const unticked = makeEntry('ada', ADA.email, [HOME.name]);
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [unticked, GRACE, IRIS, HEDY]);

			expect((await readTenant(SET_UP.id))?.changes).toEqual([
				{ kind: 'person left', matrixUserId: ADA.matrixUserId }
			]);
			expect(await readTenant(HOME.id)).toMatchObject({ setup: 'done' });
			expect(await readTenant(HOME.id)).not.toHaveProperty('changes');
		} finally {
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, IRIS, HEDY]);
			await removeTenantSetup(platform.databaseUrl, bridgeId, HOME.id);
			await removeSavedAccount(
				platform.databaseUrl,
				bridgeId,
				HOME.id,
				`account-${ADA.matrixUserId}`
			);
		}
	});

	it('keeps a tenant done where the account of a person who left is no longer assigned, the guest account that the session made staying in the tenant', async () => {
		await saveAssignedAccount(
			platform.databaseUrl,
			bridgeId,
			SET_UP.id,
			{ matrixUserId: `@gone:${SERVER_NAME}`, address: 'gone@fabrikam.test' },
			{ isCreated: true, isAssigned: false, accountId: 'guest-of-gone' }
		);
		try {
			const view = await readTenant(SET_UP.id);

			expect(view).toMatchObject({ setup: 'done' });
			expect(view).not.toHaveProperty('changes');
		} finally {
			await removeSavedAccount(platform.databaseUrl, bridgeId, SET_UP.id, 'guest-of-gone');
		}
	});

	it('judges a departure by the address, in lowercase, and not by the person: an address that passes to another Matrix account is no departure, and its new account is the one added', async () => {
		const address = 'zoe@fabrikam.test';
		await saveAssignedAccount(
			platform.databaseUrl,
			bridgeId,
			SET_UP.id,
			{ matrixUserId: `@zoe:${SERVER_NAME}`, address },
			{ accountId: 'account-of-zoe' }
		);
		try {
			// The address is named in capitals, by the entry of its person.
			const zoe = makeEntry('zoe', 'Zoe@Fabrikam.TEST', [SET_UP.name]);
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, zoe, IRIS, HEDY]);
			expect((await readTenant(SET_UP.id))?.setup).toBe('done');

			const heir = makeEntry('heir', address, [SET_UP.name]);
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, heir, IRIS, HEDY]);

			expect((await readTenant(SET_UP.id))?.changes).toEqual([
				{ kind: 'person added', matrixUserId: heir.matrixUserId }
			]);
		} finally {
			await setBridgeAllowlist(platform.databaseUrl, bridgeId, [ADA, GRACE, IRIS, HEDY]);
			await removeSavedAccount(platform.databaseUrl, bridgeId, SET_UP.id, 'account-of-zoe');
		}
	});

	it('asks for an update URL through the admin API and the command line, lists it with its tenant, revokes it, and records each step with the tenant', async () => {
		const before = (await readRecords()).length;

		const asked = await ask({ tenantId: SET_UP.id });
		const fromCommandLine = JSON.parse(
			await platform.runCli(['bridges', 'connection-url', bridgeId, '--tenant', INCOMPLETE.id])
		) as ConnectionAnswer;
		const connection = asked.body as ConnectionAnswer;
		for (const { url } of [connection, fromCommandLine]) {
			platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		}
		const listed = (await platform.callApi('GET', `/bridges/${bridgeId}/connections`)).body as {
			connections: { id: string; role: string; tenantId: string | null }[];
		};
		const printed = JSON.parse(await platform.runCli(['bridges', 'connection-urls', bridgeId])) as {
			connections: unknown;
		};
		const revoked = await platform.callApi(
			'DELETE',
			`/bridges/${bridgeId}/connections/${connection.id}`
		);
		const revokedAgain = await platform.callApi(
			'DELETE',
			`/bridges/${bridgeId}/connections/${connection.id}`
		);

		expect(asked.status).toBe(201);
		expect(connection).toMatchObject({ bridgeId, role: 'partner', tenantId: SET_UP.id });
		expect(connection.url).toMatch(/\/connect\/[A-Za-z0-9_-]{43}$/);
		expect(fromCommandLine).toMatchObject({ role: 'partner', tenantId: INCOMPLETE.id });
		expect(listed.connections).toEqual([
			expect.objectContaining({ id: connection.id, role: 'partner', tenantId: SET_UP.id }),
			expect.objectContaining({ id: fromCommandLine.id, role: 'partner', tenantId: INCOMPLETE.id })
		]);
		expect(printed.connections).toEqual(listed.connections);
		expect(JSON.stringify(listed)).not.toContain(
			new URL(connection.url).pathname.split('/').at(-1)
		);
		expect(revoked).toMatchObject({
			status: 200,
			body: { id: connection.id, tenantId: SET_UP.id }
		});
		expect(revokedAgain).toEqual({ status: 409, body: { error: 'revoked' } });
		const records = (await readRecords()).slice(before);
		expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
			['connection.ask', 'done'],
			['connection.ask', 'done'],
			['connection.revoke', 'done'],
			['connection.revoke', 'revoked']
		]);
		for (const record of records.slice(0, 3)) {
			expect(record.targets.some(({ kind }) => kind === 'tenant')).toBe(true);
		}
		expect(records[0]?.targets).toContainEqual({ kind: 'tenant', id: SET_UP.id, change: null });
		expect(records[0]?.targets).toContainEqual({
			kind: 'connection',
			id: connection.id,
			change: 'added'
		});
	});

	it('refuses an update URL for a tenant set up by hand, for one that the bridge does not hold, and for a body that asks for both kinds or neither, and records each', async () => {
		const before = (await readRecords()).length;

		const byHand = await ask({ tenantId: BY_HAND.id });
		const home = await ask({ tenantId: HOME.id });
		const unknown = await ask({ tenantId: randomUUID() });
		const both = await ask({ role: 'partner', tenantId: SET_UP.id });
		const neither = await ask({});
		const fromCommandLine = await platform.runCliToItsEnd([
			'bridges',
			'connection-url',
			bridgeId,
			'--role',
			'partner',
			'--tenant',
			SET_UP.id
		]);

		expect([byHand, home, unknown].map(({ status, body }) => [status, body])).toEqual([
			[409, { error: 'by hand' }],
			[409, { error: 'by hand' }],
			[404, { error: 'tenant not found' }]
		]);
		expect([both.status, neither.status]).toEqual([400, 400]);
		expect(fromCommandLine.exitCode).not.toBe(0);
		expect(fromCommandLine.stderr.join('\n')).toMatch(/connection-url <bridge id> --tenant/);
		expect(
			(await readRecords())
				.slice(before)
				.map(({ action, outcome }) => [action, outcome])
				.slice(0, 5)
		).toEqual([
			['connection.ask', 'by hand'],
			['connection.ask', 'by hand'],
			['connection.ask', 'not found'],
			['connection.ask', 'invalid'],
			['connection.ask', 'invalid']
		]);
	});

	it('refuses an update URL for a tenant that a session set up where the platform no longer names an onboarding app, since no session runs', async () => {
		// The first start named one, which the deployment then takes away: the tenant's record stays.
		await platform.restart({
			ONBOARDING_MICROSOFT_CLIENT_ID: '',
			ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: '',
			ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: ''
		});
		const before = (await readRecords()).length;

		const asked = await ask({ tenantId: SET_UP.id });

		expect(asked).toEqual({ status: 409, body: { error: 'by hand' } });
		expect(
			(await readRecords()).slice(before).map(({ action, outcome }) => [action, outcome])
		).toEqual([['connection.ask', 'by hand']]);
		expect((await readTenant(SET_UP.id))?.setup).toBe('done');
	}, 300_000);
});
