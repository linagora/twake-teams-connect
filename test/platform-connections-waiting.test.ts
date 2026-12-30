import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { visit } from './harness/browser.js';
import { connectAs } from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION, hideRegistrationTokens } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-home-connection';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const WAITING = 'waiting for its home tenant';
// Registering the bridge takes the control plane's update, and the page waits for it.
const REGISTRATION_TIMEOUT_MS = 300_000;

// Tenants of Microsoft, each with an administrator, whose organization Graph reads.
const CONTOSO = {
	id: randomUUID(),
	name: 'Contoso Home',
	verifiedDomains: ['contoso.test'],
	admin: 'admin@contoso.test'
};
const FABRIKAM = {
	id: randomUUID(),
	name: 'Fabrikam Partners',
	verifiedDomains: ['fabrikam.test'],
	admin: 'admin@fabrikam.test'
};

interface TracedUse {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

// The bridge of an organization created without tenants waits for its home tenant: a connection
// URL for it is for that tenant, and the tenant admin's connection makes the bridge start.
describe('a tenant admin connects the home tenant of a bridge that waits for it', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	// URLs asked while the bridge waits: for its home tenant, for it again, and for a partner tenant.
	let homeUrl = '';
	let secondHomeUrl = '';
	let partnerUrl = '';

	const ask = (role: string) =>
		platform.callApi('POST', `/bridges/${bridgeId}/connections`, { role });
	const askUrl = async (role: 'home' | 'partner'): Promise<string> => {
		const asked = await ask(role);
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	const readBridge = async (): Promise<unknown> =>
		(await platform.callApi('GET', `/bridges/${bridgeId}`)).body;
	const readUses = async (): Promise<TracedUse[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
		const records = (page.body as { records: TracedUse[] }).records;
		return records.filter(({ action }) => action === 'connection.use').reverse();
	};
	// The trace tells a use once the bridge ran with the tenant, after the page answered.
	const waitForUses = (count: number): Promise<TracedUse[]> =>
		waitForValue(
			async () => {
				const uses = await readUses();
				return uses.length >= count ? uses : null;
			},
			'the trace to tell the uses',
			{ timeoutMs: REGISTRATION_TIMEOUT_MS }
		);

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [CONTOSO, FABRIKAM]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
		}
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it(
		'gives a URL for either role, and a partner tenant joins the tenants of the bridge, which keeps waiting',
		async () => {
			homeUrl = await askUrl('home');
			secondHomeUrl = await askUrl('home');
			partnerUrl = await askUrl('partner');

			const connected = await connectAs(partnerUrl, FABRIKAM.admin);

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connecté');
			expect(await readBridge()).toMatchObject({
				state: WAITING,
				running: false,
				tenants: {
					partners: [{ id: FABRIKAM.id, name: FABRIKAM.name, emailDomains: ['fabrikam.test'] }]
				}
			});
			expect(platform.findBridgeStarts(bridgeId)).toEqual([]);
		},
		REGISTRATION_TIMEOUT_MS
	);

	it(
		'registers and starts the bridge once the tenant admin connects its home tenant, and refuses every other URL for it',
		async () => {
			const connected = await connectAs(homeUrl, CONTOSO.admin, { 'accept-language': 'en' });
			// The page answers once the tenant is saved: the control plane's update ends after.
			await waitUntil(
				async () => ((await readBridge()) as { state: string }).state === 'running',
				'the bridge to run',
				{ timeoutMs: REGISTRATION_TIMEOUT_MS }
			);
			hideRegistrationTokens(platform, workplace, bridgeId);
			const askedAgain = await ask('home');
			const refused = await visit(secondHomeUrl, { 'accept-language': 'en' });

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connected');
			expect(connected.html).toContain(CONTOSO.name);
			expect(await readBridge()).toMatchObject({
				state: 'running',
				running: true,
				failedStep: null,
				tenants: {
					home: { id: CONTOSO.id, name: CONTOSO.name, emailDomains: ['contoso.test'] },
					partners: [{ id: FABRIKAM.id }]
				}
			});
			expect(platform.findBridgeStarts(bridgeId).length).toBeGreaterThan(0);
			expect(workplace.listSecretNames().some((name) => name.includes(bridgeId))).toBe(true);
			// A bridge that has its home tenant takes no other: a URL asked since, or before, is refused.
			expect(askedAgain).toMatchObject({ status: 409, body: { error: 'home tenant exists' } });
			expect(refused.status).toBe(409);
			expect(refused.html).toContain('Home tenant already connected');
			// The trace has both uses, by ids: the partner tenant, then the home tenant, and the visit of the
			// URL the bridge refused, which failed at once.
			const uses = await waitForUses(3);
			expect(uses.filter(({ outcome }) => outcome === 'failed')).toMatchObject([
				{ step: 'open', reason: 'home tenant exists' }
			]);
			expect(uses.filter(({ outcome }) => outcome === 'done')).toMatchObject([
				{
					outcome: 'done',
					targets: [
						{ kind: 'bridge', id: bridgeId, change: 'changed' },
						{ kind: 'tenant', id: FABRIKAM.id, change: 'added' },
						{ kind: 'connection', id: expect.any(String) as string, change: 'removed' }
					]
				},
				{
					outcome: 'done',
					targets: [
						{ kind: 'bridge', id: bridgeId, change: 'changed' },
						{ kind: 'tenant', id: CONTOSO.id, change: 'added' },
						{ kind: 'connection', id: expect.any(String) as string, change: 'removed' }
					]
				}
			]);
		},
		REGISTRATION_TIMEOUT_MS
	);
});
