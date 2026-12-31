import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	linkGuest,
	makePlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type ApiAnswer, type RunningPlatform } from './harness/platform.js';
import { joinPortalRoom, waitForContents } from './harness/portal-rooms.js';
import { refuseConnections } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import {
	makeTestTeams,
	toAllowlistSetting,
	toTenantSetting,
	type AllowlistedUser
} from './harness/teams.js';
import { waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-trace';
// An organization the control plane deploys no Twake Chat for, whose bridge stays `creating`.
const UNDEPLOYED_ORGANIZATION = 'org-undeployed';

const teams = makeTestTeams(['ana', 'ben', 'cleo']);
const TENANTS = { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] };
const RENAMED_PARTNER = 'Fabrikam SA';
const NORTHWIND = { id: randomUUID(), name: 'Northwind', emailDomains: ['northwind.test'] };

// A record of the trace, as the admin API tells it.
interface TraceRecord {
	readonly id: number;
	readonly at: string;
	readonly author: { readonly kind: string };
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
}

interface TracePage {
	readonly records: readonly TraceRecord[];
	readonly next: number | null;
}

describe("the platform's trace of each change of its admin API", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	const putAllowlist = (entries: readonly object[]) =>
		platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, entries);
	const putTenants = (tenants: object) =>
		platform.callApi('PUT', `/bridges/${bridgeId}/tenants`, tenants);
	const readTrace = async (query = ''): Promise<TracePage> => {
		const answer = await platform.callApi('GET', `/trace${query}`);
		expect(answer.status).toBe(200);
		return answer.body as TracePage;
	};
	// Every record, page after page.
	const readAllRecords = async (): Promise<TraceRecord[]> => {
		const records: TraceRecord[] = [];
		let page = await readTrace('?limit=200');
		records.push(...page.records);
		while (page.next !== null) {
			page = await readTrace(`?limit=200&before=${page.next}`);
			records.push(...page.records);
		}
		return records;
	};
	// What the API tells of the trace, and what the database keeps of it, holds none of the canaries:
	// the platform's secrets, the bridges' tokens, the sign-ins' and the text of a message.
	const expectTraceHoldsNoCanary = async (): Promise<void> => {
		const told = JSON.stringify(await readAllRecords());
		const lines = (await platform.dumpDatabase()).split('\n');
		const header = lines.indexOf('platform.trace');
		expect(header).toBeGreaterThan(-1);
		const kept = lines[header + 1] ?? '';
		// Both reads are of the trace: they name the bridge, which the trace names.
		expect(told).toContain(bridgeId);
		expect(kept).toContain(bridgeId);
		const leaked = platform.logGuard.canaries.filter(
			(canary) => told.includes(canary) || kept.includes(canary)
		);
		expect(leaked).toEqual([]);
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		// The simulator keeps Graph's state across the bridge's starts, as Graph does.
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			bridgeSettings: {
				BRIDGE_SIMULATOR_STATE_FILE: join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`)
			}
		});
		// The password of the Postgres server's admin, which the platform holds in its settings.
		platform.logGuard.addCanary(new URL(inject('postgresAdminUrl')).password);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("records a bridge's creation from the command line, which the command line reads back", async () => {
		const tenants = await platform.writeJsonFile('tenants', TENANTS);

		const created = JSON.parse(
			await platform.runCli([
				'bridges',
				'create',
				'--organization',
				ORGANIZATION,
				'--server-name',
				SERVER_NAME,
				'--homeserver-url',
				synapse.url,
				'--twake-chat-url',
				teams.twakeChatUrl,
				'--tenants',
				tenants
			])
		) as { id: string };
		bridgeId = created.id;
		hideRegistrationTokens(platform, workplace, bridgeId);

		const page = JSON.parse(await platform.runCli(['trace', 'list'])) as TracePage;

		expect(page).toEqual({
			records: [
				{
					id: expect.any(Number),
					at: expect.any(String),
					author: { kind: 'command-line' },
					organizationId: ORGANIZATION,
					action: 'bridge.create',
					targets: [
						{ kind: 'bridge', id: bridgeId, change: 'added' },
						{ kind: 'tenant', id: teams.home.id, change: 'added' },
						{ kind: 'tenant', id: teams.partner.id, change: 'added' }
					],
					outcome: 'done',
					step: null,
					reason: null
				}
			],
			next: null
		});
		expect(Math.abs(Date.now() - Date.parse(page.records[0]?.at ?? ''))).toBeLessThan(60_000);
	}, 300_000);

	it('records an allowlist change with the entries it adds, changes and removes, newest first, and one that changes nothing', async () => {
		const [ana, ben, cleo] = teams.allowlist as [AllowlistedUser, AllowlistedUser, AllowlistedUser];
		// Ana's Teams accounts carry another address now, and Cleo has an account in the partner tenant
		// alone.
		const anaAtPartner = { ...toAllowlistSetting(ana), email: `ana@${teams.partner.emailDomain}` };
		const cleoAtPartner = { ...toAllowlistSetting(cleo), tenants: [teams.partner.name] };
		const file = await platform.writeJsonFile('allowlist', [ana, ben].map(toAllowlistSetting));

		await platform.runCli(['bridges', 'set-allowlist', bridgeId, '--allowlist', file]);
		expect((await putAllowlist([anaAtPartner, cleoAtPartner])).status).toBe(200);
		expect((await putAllowlist([anaAtPartner, cleoAtPartner])).status).toBe(200);

		const { records } = await readTrace();

		expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
			['allowlist.set', 'done'],
			['allowlist.set', 'done'],
			['allowlist.set', 'done'],
			['bridge.create', 'done']
		]);
		expect(records.map(({ author }) => author)).toEqual(
			records.map(() => ({ kind: 'command-line' }))
		);
		expect(records.map(({ organizationId }) => organizationId)).toEqual(
			records.map(() => ORGANIZATION)
		);
		expect(records.map(({ id }) => id)).toEqual(
			[...records.map(({ id }) => id)].sort((a, b) => b - a)
		);
		expect(records.slice(0, 3).map(({ targets }) => targets)).toEqual([
			[{ kind: 'bridge', id: bridgeId, change: null }],
			[
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'matrix-user', id: cleo.matrixUserId, change: 'added' },
				{ kind: 'matrix-user', id: ana.matrixUserId, change: 'changed' },
				{ kind: 'matrix-user', id: ben.matrixUserId, change: 'removed' }
			],
			[
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'matrix-user', id: ana.matrixUserId, change: 'added' },
				{ kind: 'matrix-user', id: ben.matrixUserId, change: 'added' }
			]
		]);
	}, 300_000);

	it("holds no message's text, no token and no secret of the platform, its bridges or a sign-in, once a link is made and a message crosses", async () => {
		const [ana] = teams.allowlist as [AllowlistedUser];
		const bridge = makePlatformBridge(platform, synapse, bridgeId);
		// Ana's Teams accounts carry the address the allowlist gives them now.
		const guest = await linkGuest(
			platform,
			bridge,
			{ ...ana, email: `ana@${teams.partner.emailDomain}` },
			teams.partner
		);
		const colleagueId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		const chat = await bridge.simulator.createChat('oneOnOne', [colleagueId, guest.teamsUserId]);
		const text = platform.logGuard.makeCanary();
		await bridge.simulator.postMessage(chat.id, colleagueId, `<p>${text}</p>`);
		const [received] = await waitForContents(guest, await joinPortalRoom(guest), 1);
		await hideIssuedTokens(bridge);

		expect(received?.content['body']).toBe(text);
		await expectTraceHoldsNoCanary();
	}, 300_000);

	it('records a change of the tenants with the tenants it adds, changes and removes, and the entries that follow a removed tenant out, but none a renamed tenant only renames', async () => {
		const [ana, , cleo] = teams.allowlist as [AllowlistedUser, AllowlistedUser, AllowlistedUser];
		const renamedPartner = { ...toTenantSetting(teams.partner), name: RENAMED_PARTNER };
		const file = await platform.writeJsonFile('tenants', {
			home: toTenantSetting(teams.home),
			partners: [renamedPartner]
		});

		await platform.runCli(['bridges', 'set-tenants', bridgeId, '--tenants', file]);
		expect(
			(await putTenants({ home: toTenantSetting(teams.home), partners: [NORTHWIND] })).status
		).toBe(200);

		const [swapped, renamed] = (await readTrace()).records;

		expect(renamed).toMatchObject({
			action: 'tenants.set',
			organizationId: ORGANIZATION,
			outcome: 'done',
			targets: [
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'tenant', id: teams.partner.id, change: 'changed' }
			]
		});
		expect(swapped).toMatchObject({
			action: 'tenants.set',
			outcome: 'done',
			targets: [
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'tenant', id: NORTHWIND.id, change: 'added' },
				{ kind: 'tenant', id: teams.partner.id, change: 'removed' },
				{ kind: 'matrix-user', id: ana.matrixUserId, change: 'changed' },
				{ kind: 'matrix-user', id: cleo.matrixUserId, change: 'removed' }
			]
		});
	}, 300_000);

	it('records the changes the platform refuses or fails, with why, and names no bridge by what is not its id', async () => {
		const [ana] = teams.allowlist as [AllowlistedUser];
		const request = {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: TENANTS
		};
		const post = (body: object) => platform.callApi('POST', '/bridges', body);
		const unreadable = await post({ ...request, organizationId: 'Org Trace' });
		const mistyped = await post({ ...request, twakeChatUrl: 'chat' });
		const existing = await post(request);
		const undeployed = await post({ ...request, organizationId: UNDEPLOYED_ORGANIZATION });
		const creatingId = (undeployed.body as { bridge: { id: string } }).bridge.id;
		const answers = [
			await platform.callApi('PUT', `/bridges/${creatingId}/allowlist`, []),
			await platform.callApi('PUT', '/bridges/0123456789ab/allowlist', []),
			await platform.callApi('PUT', '/bridges/not-a-bridge/tenants', TENANTS),
			await putAllowlist([{ ...toAllowlistSetting(ana), matrixUserId: '@ana:elsewhere.example' }]),
			await putTenants({ home: {} })
		];

		expect([unreadable, mistyped, existing, undeployed].map(({ status }) => status)).toEqual([
			400, 400, 409, 502
		]);
		expect(answers.map(({ status }) => status)).toEqual([409, 404, 404, 400, 400]);
		const records = (await readTrace()).records.slice(0, 9).reverse();
		const unknown = { kind: 'bridge', id: '0123456789ab', change: null };
		expect(records).toMatchObject([
			{ action: 'bridge.create', outcome: 'invalid', organizationId: null, targets: [] },
			{ action: 'bridge.create', outcome: 'invalid', organizationId: ORGANIZATION, targets: [] },
			{
				action: 'bridge.create',
				outcome: 'exists',
				organizationId: ORGANIZATION,
				targets: [{ kind: 'bridge', id: bridgeId, change: null }]
			},
			{
				action: 'bridge.create',
				outcome: 'failed',
				step: 'registrations',
				reason: 'The control plane deploys no Twake Chat for the organization',
				organizationId: UNDEPLOYED_ORGANIZATION,
				targets: [
					{ kind: 'bridge', id: creatingId, change: 'added' },
					{ kind: 'tenant', id: teams.home.id, change: 'added' },
					{ kind: 'tenant', id: teams.partner.id, change: 'added' }
				]
			},
			{
				action: 'allowlist.set',
				outcome: 'not running',
				organizationId: UNDEPLOYED_ORGANIZATION,
				targets: [{ kind: 'bridge', id: creatingId, change: null }]
			},
			{ action: 'allowlist.set', outcome: 'not found', organizationId: null, targets: [unknown] },
			{ action: 'tenants.set', outcome: 'not found', organizationId: null, targets: [] },
			{
				action: 'allowlist.set',
				outcome: 'invalid',
				organizationId: ORGANIZATION,
				targets: [{ kind: 'bridge', id: bridgeId, change: null }]
			},
			{
				action: 'tenants.set',
				outcome: 'invalid',
				organizationId: ORGANIZATION,
				targets: [{ kind: 'bridge', id: bridgeId, change: null }]
			}
		]);
		// Only a failure says a step and why.
		for (const { outcome, step, reason } of records) {
			if (outcome !== 'failed') expect([step, reason]).toEqual([null, null]);
		}
	}, 300_000);

	it("records a change saved whose bridge did not start again, with what it changed, the step and why, until the bridge's database takes connections again", async () => {
		const [ana, ben] = teams.allowlist as [AllowlistedUser, AllowlistedUser];
		// Ana is on the allowlist as the changes before left her, in the home tenant alone.
		const anaNow = {
			...toAllowlistSetting(ana),
			email: `ana@${teams.partner.emailDomain}`,
			tenants: [teams.home.name]
		};
		const benAtHome = { ...toAllowlistSetting(ben), tenants: [teams.home.name] };

		// The bridge's database refuses the bridge's connections, as a database that is down would.
		const databaseUrl = new URL(inject('postgresAdminUrl'));
		databaseUrl.pathname = `/teamsconnect_${bridgeId}`;
		const allowConnections = await refuseConnections(inject('postgresAdminUrl'), databaseUrl.href);
		let failed: ApiAnswer;
		try {
			failed = await putAllowlist([anaNow, benAtHome]);
		} finally {
			await allowConnections();
		}

		expect(failed).toMatchObject({
			status: 502,
			body: { error: 'failed', step: 'restart', reason: 'The bridge ended before it was ready' }
		});
		const [record] = (await readTrace()).records;
		expect(record).toMatchObject({
			action: 'allowlist.set',
			organizationId: ORGANIZATION,
			outcome: 'failed',
			step: 'restart',
			reason: 'The bridge ended before it was ready',
			targets: [
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'matrix-user', id: ben.matrixUserId, change: 'added' }
			]
		});
		// The platform starts the bridge again by itself, with the change that stayed saved.
		await waitUntil(
			async () =>
				(
					(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
						running: boolean;
						allowlist: unknown[];
					}
				).running,
			'the bridge to run again',
			{ timeoutMs: 120_000 }
		);
	}, 300_000);

	it('records a deletion the control plane interrupted, then the one that ended it, a repeated one that removes nothing, and one of a bridge that does not exist, and keeps them once the bridge is gone', async () => {
		workplace.refuseNextUpdate();

		const interrupted = await platform.callApi('DELETE', `/bridges/${bridgeId}`);
		const ended = JSON.parse(await platform.runCli(['bridges', 'delete', bridgeId])) as {
			state: string;
		};
		const repeated = await platform.callApi('DELETE', `/bridges/${bridgeId}`);
		const unknown = await platform.callApi('DELETE', '/bridges/0123456789ab');

		expect([interrupted.status, ended.state, repeated.status, unknown.status]).toEqual([
			502,
			'deleted',
			200,
			404
		]);
		const [notFound, again, done, failed] = (await readTrace()).records;
		expect(again).toMatchObject({
			action: 'bridge.delete',
			organizationId: ORGANIZATION,
			outcome: 'done',
			targets: [{ kind: 'bridge', id: bridgeId, change: null }]
		});
		expect(failed).toMatchObject({
			action: 'bridge.delete',
			organizationId: ORGANIZATION,
			outcome: 'failed',
			step: 'registrations',
			reason: 'The control plane answered 503 to the unregistration of the bridge',
			targets: [{ kind: 'bridge', id: bridgeId, change: 'changed' }]
		});
		expect(done).toMatchObject({
			action: 'bridge.delete',
			organizationId: ORGANIZATION,
			outcome: 'done',
			step: null,
			reason: null,
			targets: [{ kind: 'bridge', id: bridgeId, change: 'removed' }]
		});
		expect(notFound).toMatchObject({
			action: 'bridge.delete',
			organizationId: null,
			outcome: 'not found',
			targets: [{ kind: 'bridge', id: '0123456789ab', change: null }]
		});
	}, 300_000);

	it('reads the trace a page at a time, for every organization or for one, from the API and from the command line, and refuses a page it does not know', async () => {
		const everything = await readAllRecords();
		let page = await readTrace('?limit=4');
		const pages = [page];
		while (page.next !== null) {
			page = await readTrace(`?limit=4&before=${page.next}`);
			pages.push(page);
		}
		const ofOrganization = (await readTrace(`?organization=${ORGANIZATION}&limit=200`)).records;
		const ofUndeployed = (await readTrace(`?organization=${UNDEPLOYED_ORGANIZATION}`)).records;

		expect(pages.length).toBeGreaterThan(2);
		expect(pages.slice(0, -1).map(({ records }) => records.length)).toEqual(
			pages.slice(0, -1).map(() => 4)
		);
		expect(pages.at(-1)?.next).toBeNull();
		expect(pages.flatMap(({ records }) => records)).toEqual(everything);
		expect(ofOrganization.length).toBeGreaterThan(0);
		expect(ofOrganization).toEqual(
			everything.filter(({ organizationId }) => organizationId === ORGANIZATION)
		);
		expect(ofUndeployed.map(({ action, outcome }) => [action, outcome])).toEqual([
			['allowlist.set', 'not running'],
			['bridge.create', 'failed']
		]);
		expect((await readTrace('?organization=org-nothing')).records).toEqual([]);
		const listed = JSON.parse(
			await platform.runCli(['trace', 'list', '--organization', ORGANIZATION, '--limit', '2'])
		) as TracePage;
		expect(listed).toEqual({ records: ofOrganization.slice(0, 2), next: ofOrganization[1]?.id });
		for (const query of [
			'?limit=0',
			'?limit=201',
			'?limit=ten',
			'?before=0',
			'?before=next',
			// Past the integers that a cursor holds exactly: the largest id of 64 bits, and the one after.
			'?before=9223372036854775807',
			'?before=9223372036854775808',
			'?organization=Org%20Trace',
			'?org=org-trace',
			'?page=2',
			// The filters of the Twake dashboard's trace are the dashboard's alone.
			'?person=adam%40acme.example.com',
			'?action=allowlist.set',
			'?outcome=done',
			'?from=2026-12-18T10%3A20%3A00Z',
			'?to=2026-12-18T10%3A20%3A00Z'
		]) {
			const answer = await platform.callApi('GET', `/trace${query}`);
			expect([query, answer.status]).toEqual([query, 400]);
			expect(answer.body).toMatchObject({
				error: 'invalid',
				issues: [{ path: expect.any(String) }]
			});
		}
		expect((await platform.callApi('GET', '/trace', undefined, {})).status).toBe(401);
		const refused = await platform.runCliToItsEnd(['trace', 'list', '--limit', '0']);
		expect(refused.exitCode).toBe(1);
		expect(JSON.parse(refused.stdout)).toMatchObject({ error: 'invalid' });
		const misspelled = await platform.runCliToItsEnd(['trace', 'show']);
		expect(misspelled.exitCode).toBe(1);
		expect(misspelled.stderr.join('\n')).toMatch(/usage: platform bridges list/);
	}, 300_000);

	it('holds ids alone, once every change ran: no tenant name or domain, no address, no URL, and none of the canaries', async () => {
		const told = JSON.stringify(await readAllRecords());
		const addresses = [
			...teams.allowlist.map(({ email }) => email),
			`ana@${teams.partner.emailDomain}`
		];
		const names = [teams.home.name, teams.partner.name, RENAMED_PARTNER, NORTHWIND.name];
		const domains = [teams.home.emailDomain, teams.partner.emailDomain, ...NORTHWIND.emailDomains];

		for (const text of [...addresses, ...names, ...domains]) expect(told).not.toContain(text);
		expect(told).not.toMatch(/https?:/);
		await expectTraceHoldsNoCanary();
	}, 300_000);
});
