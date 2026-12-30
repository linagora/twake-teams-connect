import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { makeToken } from './harness/bridge-process.js';
import { connectAs } from './harness/connections.js';
import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	linkGuest,
	makePlatformBridge,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { makeTestTeams, toAllowlistSetting, toTenantSetting } from './harness/teams.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-console-running';
const WAITING = 'waiting for its home tenant';
const TWAKE_CHAT_URL = 'https://chat.example.org';
// A bridge registers with the control plane's update, and starts, in minutes.
const BRIDGE_TIMEOUT_MS = 300_000;

const OLGA: FakePerson = { email: 'olga.owner@running.example.test', name: 'Olga Owner' };

const teams = makeTestTeams(['ana', 'ben']);
const [anaEntry, benEntry] = teams.allowlist as [
	(typeof teams.allowlist)[number],
	(typeof teams.allowlist)[number]
];
// A second partner tenant, which Ben has his guest account in.
const NORTHWIND = { id: randomUUID(), name: 'Northwind', emailDomain: 'northwind.test' };
const RENAMED_PARTNER = 'Fabrikam SA';

// What the Tenants section reads, with what these tests read of it.
interface SectionRead {
	readonly bridge: { readonly state: string; readonly failedStep: string | null } | null;
	readonly tenants: {
		readonly home: { readonly id: string; readonly name: string } | null;
		readonly partners: readonly { readonly id: string; readonly name: string }[];
	};
	readonly connections: readonly { readonly id: string }[];
}

interface TracedChange {
	readonly action: string;
	readonly outcome: string;
	readonly author: { readonly kind: string; readonly email?: string };
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

// The tests run in their order, on one organization's bridge: it waits for its home tenant, which a
// tenant admin connects through a URL the organization admin asked for in the console, and then
// holds a partner tenant, a correction, and two disconnections that end the links made in them.
describe("the console's tenants of an organization whose bridge runs", () => {
	// The simulator keeps Graph's state across the bridge's starts, as Graph does.
	const stateFile = join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`);
	let sso: FakeSso;
	let directory: FakeLdapRest;
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let olga: ConsoleSession;
	let bridgeId = '';
	let bridge: PlatformBridge;
	let ana: LinkedGuest | null = null;
	let ben: LinkedGuest | null = null;

	const getLinked = (guest: LinkedGuest | null): LinkedGuest => {
		if (guest === null) throw new Error('The internal user did not link');
		return guest;
	};
	const readSection = async (): Promise<SectionRead> =>
		(await olga.call('GET', `/organizations/${ORGANIZATION}/tenants`)).body as SectionRead;
	const waitForState = (state: string): Promise<SectionRead> =>
		waitForValue(
			async () => {
				const read = await readSection();
				return read.bridge?.state === state ? read : null;
			},
			`the bridge to be ${state}`,
			{ timeoutMs: BRIDGE_TIMEOUT_MS }
		);
	// A bridge the platform started again takes a while to listen.
	const waitUntilReady = (): Promise<void> =>
		waitUntil(
			async () => {
				const start = platform.findBridgeStarts(bridgeId).at(-1);
				if (start === undefined) return false;
				try {
					return (await fetch(`http://127.0.0.1:${start.httpPort}/health/ready`)).ok;
				} catch {
					return false;
				}
			},
			'the bridge to be ready',
			{ timeoutMs: BRIDGE_TIMEOUT_MS }
		);
	const waitForRestarts = async (starts: number): Promise<void> => {
		await waitUntil(
			async () => platform.findBridgeStarts(bridgeId).length >= starts + 1,
			'the bridge to start again',
			{ timeoutMs: BRIDGE_TIMEOUT_MS }
		);
		await waitUntilReady();
	};
	// Asks a connection URL for the role as the organization admin.
	const askUrl = async (role: 'home' | 'partner'): Promise<string> => {
		const asked = await olga.call('POST', `/organizations/${ORGANIZATION}/connections`, { role });
		expect(asked.status).toBe(201);
		const { url } = (asked.body as { connection: { url: string } }).connection;
		platform.logGuard.addCanary(url.split('/').at(-1) ?? '');
		return url;
	};
	// The newest record of a change by a person that the trace tells once it ended.
	const waitForPersonChange = (isIt: (record: TracedChange) => boolean): Promise<TracedChange> =>
		waitForValue(
			async () => {
				const page = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
				return (
					(page.body as { records: TracedChange[] }).records.find(
						(record) => record.author.kind === 'person' && isIt(record)
					) ?? null
				);
			},
			'the trace to tell the change',
			{ timeoutMs: BRIDGE_TIMEOUT_MS }
		);
	const hasTarget = (
		{ targets }: Pick<TracedChange, 'targets'>,
		kind: string,
		id: string,
		change: string
	): boolean =>
		targets.some((target) => target.kind === kind && target.id === id && target.change === change);

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		directory.setDirectory([
			{
				id: ORGANIZATION,
				name: 'Running Industries',
				domain: 'running.example.test',
				users: [{ uid: 'olga', displayName: OLGA.name, mail: OLGA.email, role: 'owner' }]
			}
		]);
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: ['ada.admin@example.test'], ldapRest: directory },
			bridgeSettings: { BRIDGE_SIMULATOR_STATE_FILE: stateFile },
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		// The tenants of Microsoft that tenant admins connect, each with its administrator.
		for (const tenant of [teams.home, teams.partner]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, [tenant.emailDomain]);
			await microsoft.control.addUser(
				tenant.id,
				`admin@${tenant.emailDomain}`,
				'Member',
				[],
				null,
				true
			);
		}
		olga = makeConsoleClient(platform, sso).signIn(OLGA);
		// The organization's bridge waits for its home tenant.
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
		bridge = makePlatformBridge(platform, synapse, bridgeId);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		await directory?.close();
		await sso?.close();
		await rm(stateFile, { force: true });
		expect(failures).toEqual([]);
	});

	it(
		'registers and starts the bridge once the tenant admin connects the home tenant, which the section follows from its wait to its run',
		async () => {
			const url = await askUrl('home');

			const connected = await connectAs(url, `admin@${teams.home.emailDomain}`, {
				'accept-language': 'en'
			});

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connected');
			// The page answered once the tenant was saved: the bridge registers and starts after it.
			const starting = await readSection();
			expect(starting).toMatchObject({
				bridge: { state: WAITING, failedStep: null },
				tenants: { home: { id: teams.home.id, name: teams.home.name }, partners: [] },
				connections: []
			});
			expect((await waitForState('running')).bridge).toEqual({
				state: 'running',
				failedStep: null
			});
			hideRegistrationTokens(platform, workplace, bridgeId);
			await waitUntilReady();
			const use = await waitForPersonChange(({ action }) => action === 'connection.use');
			expect(use).toMatchObject({
				outcome: 'done',
				author: { email: OLGA.email },
				targets: expect.arrayContaining([
					{ kind: 'bridge', id: bridgeId, change: 'changed' },
					{ kind: 'tenant', id: teams.home.id, change: 'added' }
				]) as unknown[]
			});
		},
		BRIDGE_TIMEOUT_MS
	);

	it(
		'connects a partner tenant of the running bridge, which starts again with it',
		async () => {
			const starts = platform.findBridgeStarts(bridgeId).length;
			const url = await askUrl('partner');

			const connected = await connectAs(url, `admin@${teams.partner.emailDomain}`, {
				'accept-language': 'en'
			});

			expect(connected.status).toBe(200);
			await waitForRestarts(starts);
			const read = await readSection();
			expect(read.bridge).toEqual({ state: 'running', failedStep: null });
			expect(read.tenants.partners).toMatchObject([
				{ id: teams.partner.id, name: teams.partner.name }
			]);
			// Another partner tenant, which the console's section does not connect from here, and the
			// internal users who may link in them.
			const tenanted = await platform.callApi('PUT', `/bridges/${bridgeId}/tenants`, {
				home: toTenantSetting(teams.home),
				partners: [
					toTenantSetting(teams.partner),
					{ id: NORTHWIND.id, name: NORTHWIND.name, emailDomains: [NORTHWIND.emailDomain] }
				]
			});
			expect(tenanted.status).toBe(200);
			const allowed = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, [
				toAllowlistSetting(anaEntry),
				{ ...toAllowlistSetting(benEntry), tenants: [teams.home.name, NORTHWIND.name] }
			]);
			expect(allowed.status).toBe(200);
			ana = await linkGuest(platform, bridge, anaEntry, teams.partner);
			ben = await linkGuest(platform, bridge, benEntry, NORTHWIND);
			await hideIssuedTokens(bridge);
		},
		BRIDGE_TIMEOUT_MS
	);

	it(
		'corrects the name of a partner tenant, which restarts the bridge with it, keeps the links made in it and has the allowlist follow',
		async () => {
			const linked = getLinked(ana);
			const starts = platform.findBridgeStarts(bridgeId).length;

			const answer = await olga.call(
				'PUT',
				`/organizations/${ORGANIZATION}/tenants/${teams.partner.id}`,
				{ name: RENAMED_PARTNER, emailDomains: [teams.partner.emailDomain] }
			);

			expect(answer).toMatchObject({
				status: 200,
				body: {
					progress: 'restarting',
					tenants: {
						partners: [{ id: teams.partner.id, name: RENAMED_PARTNER }, { id: NORTHWIND.id }]
					}
				}
			});
			await waitForRestarts(starts);
			expect(await askBot(bridge, linked.user, linked.roomId, 'status')).toContain(
				`• ${RENAMED_PARTNER} : active`
			);
			const allowlist = (await platform.callApi('GET', `/bridges/${bridgeId}/allowlist`)).body as {
				allowlist: { email: string; tenants: { name: string }[] }[];
			};
			expect(
				allowlist.allowlist
					.find(({ email }) => email === anaEntry.email)
					?.tenants.map(({ name }) => name)
			).toEqual([teams.home.name, RENAMED_PARTNER]);
			const record = await waitForPersonChange(({ targets }) =>
				hasTarget({ targets }, 'tenant', teams.partner.id, 'changed')
			);
			expect(record).toMatchObject({ action: 'tenants.set', outcome: 'done' });
		},
		BRIDGE_TIMEOUT_MS
	);

	it(
		'disconnects a partner tenant of the running bridge, which ends the links made in it and tells their users, as a change of its tenants does',
		async () => {
			const linked = getLinked(ana);
			const other = getLinked(ben);
			const starts = platform.findBridgeStarts(bridgeId).length;

			const answer = await olga.call(
				'DELETE',
				`/organizations/${ORGANIZATION}/tenants/${teams.partner.id}`
			);

			expect(answer).toMatchObject({
				status: 200,
				body: { progress: 'restarting', tenants: { partners: [{ id: NORTHWIND.id }] } }
			});
			await waitForRestarts(starts);
			await waitForBotMessage(
				bridge,
				linked.user,
				linked.roomId,
				/^La liste d’autorisation de la passerelle ne permet plus votre liaison avec un tenant retiré de la passerelle :/
			);
			await waitForValue(
				async () =>
					(await bridge.simulator.listSubscriptions()).some(
						({ userId }) => userId === linked.teamsUserId
					)
						? null
						: true,
				'the end of the removed tenant link’s subscription'
			);
			// The other tenant's link stays.
			expect(await askBot(bridge, other.user, other.roomId, 'status')).toContain(
				`• ${NORTHWIND.name} : active`
			);
			const record = await waitForPersonChange(({ targets }) =>
				hasTarget({ targets }, 'tenant', teams.partner.id, 'removed')
			);
			expect(record).toMatchObject({ action: 'tenants.set', outcome: 'done' });
		},
		BRIDGE_TIMEOUT_MS
	);

	it(
		'disconnects the home tenant, which ends every link, stops the bridge and has it wait for a home tenant again, the partner tenants kept',
		async () => {
			const other = getLinked(ben);

			const answer = await olga.call(
				'DELETE',
				`/organizations/${ORGANIZATION}/tenants/${teams.home.id}`
			);

			expect(answer).toMatchObject({
				status: 200,
				body: { progress: 'waiting', tenants: { home: null, partners: [{ id: NORTHWIND.id }] } }
			});
			const waiting = await waitForValue(
				async () => {
					const read = await readSection();
					return read.bridge?.state === WAITING && read.bridge.failedStep === null ? read : null;
				},
				'the bridge to wait for a home tenant',
				{ timeoutMs: BRIDGE_TIMEOUT_MS }
			);
			expect(waiting.tenants.home).toBeNull();
			await waitForBotMessage(
				bridge,
				other.user,
				other.roomId,
				/^La liste d’autorisation de la passerelle ne permet plus votre liaison avec Northwind :/
			);
			const record = await waitForPersonChange(({ targets }) =>
				hasTarget({ targets }, 'tenant', teams.home.id, 'removed')
			);
			expect(record).toMatchObject({ action: 'tenants.set', outcome: 'done' });
			// Its home tenant can be asked for again, and no link is left to bill.
			const asked = await olga.call('POST', `/organizations/${ORGANIZATION}/connections`, {
				role: 'home'
			});
			expect(asked.status).toBe(201);
		},
		BRIDGE_TIMEOUT_MS
	);
});
