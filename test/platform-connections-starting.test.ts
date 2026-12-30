import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { visit, type Page } from './harness/browser.js';
import { connectAs } from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import {
	startFakeWorkplace,
	type FakeWorkplace,
	type HeldUpdate
} from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-starting';
const REFUSED_ORGANIZATION = 'org-starting-refused';
const STOPPED_ORGANIZATION = 'org-starting-stopped';
const QUEUED_ORGANIZATION = 'org-starting-queued';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const WAITING = 'waiting for its home tenant';
// The Ingress gives up on a page long before the control plane ends its update, which takes
// minutes: a page that answers within this time answers at the time of the tenant admin.
const ANSWER_DEADLINE_MS = 20_000;
const START_TIMEOUT_MS = 180_000;
// Time for a platform to start a bridge it would start, had it to.
const SETTLING_MS = 3_000;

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
const WINGTIP = {
	id: randomUUID(),
	name: 'Wingtip Toys',
	verifiedDomains: ['wingtip.test'],
	admin: 'admin@wingtip.test'
};
const TAILSPIN = {
	id: randomUUID(),
	name: 'Tailspin Toys',
	verifiedDomains: ['tailspin.test'],
	admin: 'admin@tailspin.test'
};

// A bridge as the admin API tells it.
interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly tenants: unknown;
}

// A record of the trace, as the admin API tells it.
interface TraceRecord {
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

// The page of a tenant's connection answers once the tenant is saved, and the bridge starts after,
// in its turn: the control plane's update takes minutes, which the Ingress's timeout does not wait for.
describe('a tenant admin whose connection starts the bridge', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';

	const createWaitingBridge = async (organizationId: string): Promise<string> => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		const { id } = created.body as { id: string };
		await signAgreement(platform, id);
		return id;
	};
	// A URL for a tenant to connect, with its id, whose token joins the canaries: no log line may hold it.
	const askConnection = async (
		id: string,
		role: 'home' | 'partner'
	): Promise<{ readonly id: string; readonly url: string }> => {
		const asked = await platform.callApi('POST', `/bridges/${id}/connections`, { role });
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const connection = asked.body as { id: string; url: string };
		platform.logGuard.addCanary(new URL(connection.url).pathname.split('/').at(-1) ?? '');
		return connection;
	};
	const askUrl = async (id: string, role: 'home' | 'partner'): Promise<string> =>
		(await askConnection(id, role)).url;
	const listPendingIds = async (id: string): Promise<string[]> =>
		(
			(await platform.callApi('GET', `/bridges/${id}/connections`)).body as {
				connections: { id: string }[];
			}
		).connections.map((connection) => connection.id);
	const readBridge = async (id: string): Promise<Bridge> =>
		(await platform.callApi('GET', `/bridges/${id}`)).body as Bridge;
	// The records of the connection URLs' uses, oldest first.
	const readUses = async (organizationId: string): Promise<TraceRecord[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${organizationId}&limit=200`);
		return (page.body as { records: TraceRecord[] }).records
			.filter(({ action }) => action === 'connection.use')
			.reverse();
	};
	// What the tenant admin's browser got, unless it got nothing in time.
	const answeredInTime = (page: Promise<Page>): Promise<Page | null> =>
		Promise.race([page, sleep(ANSWER_DEADLINE_MS, null)]);
	// Whatever the work does, the update is released after it: the platform and the fake end with it.
	const whileHeld = async <T>(held: HeldUpdate, work: () => Promise<T>): Promise<T> => {
		try {
			return await work();
		} finally {
			held.release();
		}
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map(
				[ORGANIZATION, REFUSED_ORGANIZATION, STOPPED_ORGANIZATION, QUEUED_ORGANIZATION].map(
					(organizationId) => [organizationId, { chartVersion: CHART_VERSION, synapse }]
				)
			)
		);
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [CONTOSO, FABRIKAM, WINGTIP, TAILSPIN]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
		}
		bridgeId = await createWaitingBridge(ORGANIZATION);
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

	it('tells the tenant admin of a partner tenant that the bridge starts once the home tenant is connected', async () => {
		const url = await askUrl(bridgeId, 'partner');

		const connected = await connectAs(url, FABRIKAM.admin, { 'accept-language': 'en' });
		const inFrench = await connectAs(await askUrl(bridgeId, 'partner'), WINGTIP.admin);

		expect(connected.status).toBe(200);
		expect(connected.html).toContain(
			'The organization’s bridge starts once its home tenant is connected'
		);
		expect(inFrench.html).toContain(
			'La passerelle de l’organisation démarrera une fois son tenant d’accueil connecté'
		);
		expect(await readBridge(bridgeId)).toMatchObject({ state: WAITING, running: false });
	});

	it(
		'answers once the home tenant is saved, while the control plane holds the update, says the bridge is being started, and starts it once the update ends, with the trace telling how',
		async () => {
			const held = workplace.holdNextUpdate();
			const connecting = connectAs(await askUrl(bridgeId, 'home'), CONTOSO.admin, {
				'accept-language': 'en'
			});
			// What the tenant admin and a platform admin see while the control plane holds the update.
			const seen = await whileHeld(held, async () => ({
				answered: await answeredInTime(connecting),
				bridge: await readBridge(bridgeId),
				uses: await readUses(ORGANIZATION)
			}));
			await connecting;

			expect(seen.answered?.status).toBe(200);
			expect(seen.answered?.html).toContain('Tenant connected');
			expect(seen.answered?.html).toContain('is being started, which takes a few minutes');
			// The tenant is saved with the bridge still waiting, as the control plane has not ended its update.
			expect(seen.bridge).toMatchObject({
				state: WAITING,
				failedStep: null,
				running: false,
				tenants: {
					home: { id: CONTOSO.id, name: CONTOSO.name, emailDomains: ['contoso.test'] }
				}
			});
			expect(platform.findBridgeStarts(bridgeId)).toHaveLength(0);
			// Nothing of the home tenant's use is in the trace before the bridge has run with it.
			expect(seen.uses.flatMap(({ targets }) => targets.map(({ id }) => id))).not.toContain(
				CONTOSO.id
			);
			await waitUntil(
				async () => (await readBridge(bridgeId)).state === 'running',
				'the bridge to run',
				{ timeoutMs: START_TIMEOUT_MS }
			);
			const uses = await waitForValue(async () => {
				const found = await readUses(ORGANIZATION);
				return found.length >= 2 ? found : null;
			}, 'the trace to tell the home tenant’s use');
			expect(await readBridge(bridgeId)).toMatchObject({
				state: 'running',
				running: true,
				failedStep: null
			});
			expect(uses.at(-1)).toMatchObject({
				outcome: 'done',
				targets: [
					{ kind: 'bridge', id: bridgeId, change: 'changed' },
					{ kind: 'tenant', id: CONTOSO.id, change: 'added' },
					{ kind: 'connection', id: expect.any(String) as string, change: 'removed' }
				]
			});
		},
		START_TIMEOUT_MS
	);

	it(
		'tells the tenant admin of a partner tenant that the bridge restarts with their tenant, which the trace tells once it did',
		async () => {
			const starts = platform.findBridgeStarts(bridgeId).length;
			const uses = (await readUses(ORGANIZATION)).length;

			const connected = await connectAs(await askUrl(bridgeId, 'partner'), TAILSPIN.admin, {
				'accept-language': 'en'
			});

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('restarting with your tenant, which takes a few seconds');
			await waitForValue(
				async () => ((await readUses(ORGANIZATION)).length > uses ? true : null),
				'the trace to tell the partner tenant’s use'
			);
			expect(platform.findBridgeStarts(bridgeId).length).toBeGreaterThan(starts);
			expect((await readBridge(bridgeId)).tenants).toMatchObject({
				partners: [{ id: FABRIKAM.id }, { id: WINGTIP.id }, { id: TAILSPIN.id }]
			});
		},
		START_TIMEOUT_MS
	);

	it(
		'answers all the same when a step of the start fails afterwards, which the bridge’s failed step and the trace tell, and ends the start once the same tenants are set again',
		async () => {
			const id = await createWaitingBridge(REFUSED_ORGANIZATION);
			workplace.refuseNextUpdate();
			const url = await askUrl(id, 'home');

			const connected = await connectAs(url, CONTOSO.admin, { 'accept-language': 'en' });
			const failed = await waitForValue(async () => {
				const bridge = await readBridge(id);
				return bridge.failedStep === null ? null : bridge;
			}, 'the bridge to tell the step that failed');
			const [use] = await readUses(REFUSED_ORGANIZATION);
			const opened = await visit(url, { 'accept-language': 'en' });

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('is being started');
			expect(failed).toMatchObject({
				state: WAITING,
				failedStep: 'registrations',
				running: false,
				tenants: { home: { id: CONTOSO.id } }
			});
			expect(use).toMatchObject({
				outcome: 'failed',
				step: 'registrations',
				reason: 'The control plane answered 503 to the registration of the bridge',
				targets: [
					{ kind: 'bridge', id, change: 'changed' },
					{ kind: 'tenant', id: CONTOSO.id, change: 'added' },
					{ kind: 'connection', id: expect.any(String) as string, change: 'removed' }
				]
			});
			// The URL connected the tenant, whatever happened to the bridge's start.
			expect(opened.status).toBe(410);
			const again = await platform.callApi('PUT', `/bridges/${id}/tenants`, failed.tenants);
			expect(again).toMatchObject({ status: 200, body: { state: 'running', failedStep: null } });
		},
		START_TIMEOUT_MS
	);

	it(
		'leaves the bridge waiting with its home tenant saved when the platform stops while the control plane holds the update, until the same tenants are set again',
		async () => {
			const id = await createWaitingBridge(STOPPED_ORGANIZATION);
			const held = workplace.holdNextUpdate();
			const connecting = connectAs(await askUrl(id, 'home'), CONTOSO.admin);
			// The platform stops once the control plane took the update, and the update ends after.
			const stopped = await whileHeld(held, async () => {
				await answeredInTime(connecting);
				await Promise.race([held.taken, sleep(ANSWER_DEADLINE_MS)]);
				await platform.restart();
				held.release();
				await sleep(SETTLING_MS);
				return readBridge(id);
			});

			expect(stopped).toMatchObject({
				state: WAITING,
				failedStep: null,
				running: false,
				tenants: { home: { id: CONTOSO.id } }
			});
			expect(platform.findBridgeStarts(id)).toHaveLength(0);
			const again = await platform.callApi('PUT', `/bridges/${id}/tenants`, stopped.tenants);
			expect(again).toMatchObject({ status: 200, body: { state: 'running', failedStep: null } });
		},
		START_TIMEOUT_MS
	);

	it(
		'answers a revocation with used while a partner tenant’s connection waits for the bridge’s turn behind the home tenant’s start, and connects that tenant once the turn comes',
		async () => {
			const id = await createWaitingBridge(QUEUED_ORGANIZATION);
			const held = workplace.holdNextUpdate();
			const homeConnecting = connectAs(await askUrl(id, 'home'), CONTOSO.admin);
			const queued = await whileHeld(held, async () => {
				await answeredInTime(homeConnecting);
				await Promise.race([held.taken, sleep(ANSWER_DEADLINE_MS)]);
				// The partner tenant's connection claims its URL, then waits for the bridge's turn, which the
				// home tenant's start holds: the platform has claimed it once the URL is no longer pending.
				const partner = await askConnection(id, 'partner');
				const partnerConnecting = connectAs(partner.url, WINGTIP.admin, {
					'accept-language': 'en'
				});
				await waitUntil(
					async () => !(await listPendingIds(id)).includes(partner.id),
					'the platform to claim the URL'
				);
				const revocation = await platform.callApi(
					'DELETE',
					`/bridges/${id}/connections/${partner.id}`
				);
				return { partnerConnecting, revocation };
			});

			// The turn comes once the control plane ends its update, and the tenant connects.
			const connected = await queued.partnerConnecting;
			expect(queued.revocation).toEqual({ status: 409, body: { error: 'used' } });
			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connected');
			expect((await readBridge(id)).tenants).toMatchObject({
				home: { id: CONTOSO.id },
				partners: [{ id: WINGTIP.id }]
			});
		},
		START_TIMEOUT_MS
	);
});
