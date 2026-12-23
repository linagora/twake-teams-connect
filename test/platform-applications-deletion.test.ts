import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication, type ApplicationAnswer } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeWorkplace,
	type FakeOrganization,
	type FakeWorkplace
} from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { setBridgeState } from './harness/postgres.js';
import {
	expectSample,
	listComparedSamplesOf,
	listSamplesOf,
	type AnswerMasks
} from './harness/samples.js';
import { waitUntil } from './harness/wait.js';

// What the Twake dashboard deletes of the platform, and what the platform does with the creations
// and the deletions that go on: a deletion is answered once the bridge is marked `deleting`, even
// while another change holds the bridge's turn, goes on after the answer, tells where and why it
// stopped, goes on when it is asked again, runs once, and is recorded once, in the name of the person
// who asked, which a platform that starts again after a stop does for the work it finds going on. The
// bridges run against a fake homeserver and a fake control plane. The suite runs in order: a test that
// needs the platform as the one before left it says so.
const DASHBOARD_TOKEN = makeToken();
// The control plane holds an update for the minutes that it deploys and checks an organization's
// releases, where a call of an application gives up after seconds.
const ANSWER_DEADLINE_MS = 20_000;
const START_TIMEOUT_MS = 180_000;
// Time for a platform that starts to do what it would do, had it to, before a test looks.
const SETTLING_MS = 3_000;

const ACME_HOME = {
	id: '6f2a1c64-0b5e-4a7d-9d41-1f3c8e5a7b20',
	name: 'Acme Industries',
	emailDomains: ['acme.example.com']
};
const STARK = {
	id: 'b83d5e07-92c1-4f6a-8a3e-5d7c1e9f0a42',
	name: 'Stark Partners',
	emailDomains: ['stark.example.com']
};
const GLOBEX_HOME = {
	id: randomUUID(),
	name: 'Globex Corporation',
	emailDomains: ['globex.example.com']
};
const INITECH_HOME = {
	id: randomUUID(),
	name: 'Initech',
	emailDomains: ['initech.example.com']
};
const VANDELAY_HOME = {
	id: randomUUID(),
	name: 'Vandelay Industries',
	emailDomains: ['vandelay.example.com']
};
const WAYNE_HOME = {
	id: randomUUID(),
	name: 'Wayne Enterprises',
	emailDomains: ['wayne.example.com']
};

// What the platform makes when it is asked, which a sample holds as a constant.
const SAMPLE_BRIDGE_ID = '5d2f8a1c9e47';
const SAMPLE_HOMESERVER = 'http://chat-org-acme-twake-synapse.saas-a.svc:8008';

// A platform admin as the Twake dashboard names them, whom no directory lists.
const PAULA = 'paula@umbrella.example.com';
const REFUSED_REGISTRATION = 'The control plane answered 503 to the registration of the bridge';
const REFUSED_UNREGISTRATION = 'The control plane answered 503 to the unregistration of the bridge';
const RESUMED_WORK = 'bridge work goes on after a stop of the platform';

const ORGANIZATIONS = [
	'acme',
	'globex',
	'hooli',
	'initech',
	'umbrella',
	'vandelay',
	'wayne'
] as const;
type OrganizationName = (typeof ORGANIZATIONS)[number];

// A bridge as the Twake dashboard reads it.
interface BridgeAnswer {
	readonly id: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly failedReason: string | null;
}

// A record of the trace as the Twake dashboard reads it, with what these tests hold it to.
interface TraceRecordAnswer {
	readonly author: {
		readonly address: string | null;
		readonly application: string | null;
		readonly role: string | null;
	};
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

interface Failure {
	readonly step: string;
	readonly reason: string;
}

// What a record of the trace says of a change, whoever made it: the author, what it did and how it
// ended, without what it touched.
function makeRecord(
	author: TraceRecordAnswer['author'],
	action: string,
	outcome: string,
	failure: Failure | null
): unknown {
	return { author, action, outcome, step: failure?.step ?? null, reason: failure?.reason ?? null };
}
const BY_COMMAND_LINE = { address: null, application: 'command-line', role: null };
const BY_PAULA = { address: PAULA, application: 'dashboard', role: 'platform-admin' };
function byCommandLine(action: string, outcome: string, failure: Failure | null = null): unknown {
	return makeRecord(BY_COMMAND_LINE, action, outcome, failure);
}
function byPaula(action: string, outcome: string, failure: Failure | null = null): unknown {
	return makeRecord(BY_PAULA, action, outcome, failure);
}
function summarize({ author, action, outcome, step, reason }: TraceRecordAnswer): unknown {
	return makeRecord(
		author,
		action,
		outcome,
		step === null || reason === null ? null : { step, reason }
	);
}
const AT_REGISTRATION: Failure = { step: 'registrations', reason: REFUSED_REGISTRATION };
const AT_UNREGISTRATION: Failure = { step: 'registrations', reason: REFUSED_UNREGISTRATION };

describe('what the Twake dashboard deletes of the platform', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// The organizations the control plane deploys, which a test takes one out of.
	const deployed = new Map<string, FakeOrganization>();
	// The bridge the suite made last for each organization.
	const bridgeIds = new Map<OrganizationName, string>();

	const callDashboard = (
		method: string,
		path: string,
		body?: unknown
	): Promise<ApplicationAnswer> =>
		callApplication(platform, `/dashboard${path}`, {
			token: DASHBOARD_TOKEN,
			actor: encodeURIComponent(PAULA),
			method,
			...(body === undefined ? {} : { body })
		});
	const getBridgeId = (organization: OrganizationName): string => {
		const id = bridgeIds.get(organization);
		if (id === undefined) throw new Error(`The suite made no bridge for ${organization}`);
		return id;
	};
	// Acme's bridge is the one the samples tell of.
	const makeMasks = (): AnswerMasks => ({
		values: new Map([
			[homeserver.url, SAMPLE_HOMESERVER],
			[getBridgeId('acme'), SAMPLE_BRIDGE_ID]
		])
	});
	// The values a creation is asked with, which one that resumes a bridge keeps the tenants of.
	const makeCreationValues = (organization: OrganizationName) => ({
		serverName: `${organization}.example.com`,
		homeserverUrl: homeserver.url,
		twakeChatUrl: `https://chat.${organization}.example.com`
	});
	// Makes the bridge through the admin API, as the command line does, and answers once its steps ended.
	const createBridge = async (
		organization: OrganizationName,
		status: number,
		tenants?: unknown
	): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', {
			...makeCreationValues(organization),
			organizationId: organization,
			...(tenants === undefined ? {} : { tenants })
		});
		expect(answer.status).toBe(status);
		const created = answer.body as { id?: string; bridge?: { id: string } };
		const id = created.id ?? created.bridge?.id;
		if (id === undefined) throw new Error('The platform told no id for the bridge');
		bridgeIds.set(organization, id);
		return id;
	};
	// The organization's bridge as the Twake dashboard reads it, or null when it reads none, as for an
	// organization that the control plane does not deploy and that has none.
	const readBridge = async (organization: OrganizationName): Promise<BridgeAnswer | null> => {
		const answer = await callDashboard('GET', `/organizations/${organization}`);
		if (answer.status === 404) return null;
		expect(answer.status).toBe(200);
		return (answer.body as { bridge: BridgeAnswer | null }).bridge;
	};
	const listBridge = async (organization: OrganizationName): Promise<BridgeAnswer | null> => {
		const answer = await callDashboard('GET', '/organizations');
		expect(answer.status).toBe(200);
		const { organizations } = answer.body as {
			organizations: { id: string; bridge: BridgeAnswer | null }[];
		};
		return organizations.find(({ id }) => id === organization)?.bridge ?? null;
	};
	// Waits until the Twake dashboard reads no bridge for the organization, and gives the states it read
	// the bridge in meanwhile.
	const waitUntilDeleted = async (organization: OrganizationName): Promise<string[]> => {
		const seen: string[] = [];
		await waitUntil(
			async () => {
				const bridge = await readBridge(organization);
				if (bridge !== null && seen.at(-1) !== bridge.state) seen.push(bridge.state);
				return bridge === null;
			},
			`the bridge of ${organization} to be deleted`,
			{ timeoutMs: START_TIMEOUT_MS }
		);
		return seen;
	};
	// The records the organization's changes left in the trace, the oldest first.
	const readTrace = async (organization: OrganizationName): Promise<TraceRecordAnswer[]> => {
		const answer = await callDashboard('GET', `/trace?organization=${organization}&limit=200`);
		expect(answer.status).toBe(200);
		return (answer.body as { records: TraceRecordAnswer[] }).records.toReversed();
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		for (const organization of ORGANIZATIONS) {
			deployed.set(organization, {
				chartVersion: CHART_VERSION,
				domain: `${organization}.example.com`
			});
		}
		workplace = await startFakeWorkplace(deployed);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN }
		});
		// The platform keeps the people it acts for in its trace, and tells none in its logs.
		for (const secret of [DASHBOARD_TOKEN, PAULA]) platform.logGuard.addCanary(secret);
	}, 600_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it(
		'answers once the bridge is marked, while a creation holds its turn, which does not turn the bridge back, answers again as it did while the deletion goes on, and deletes the bridge once the creation ended',
		async () => {
			// A creation that stopped at its registrations, which the Twake dashboard resumes while the
			// control plane holds the update that registers the bridge.
			workplace.refuseNextUpdate();
			await createBridge('acme', 502, { home: ACME_HOME, partners: [STARK] });
			const held = workplace.holdNextUpdate();
			try {
				const resumed = await callDashboard(
					'POST',
					'/organizations/acme/bridge',
					makeCreationValues('acme')
				);
				expect(resumed.status).toBe(202);
				await held.taken;

				const answer = await Promise.race([
					callDashboard('DELETE', '/organizations/acme/bridge'),
					sleep(ANSWER_DEADLINE_MS, null)
				]);
				if (answer === null) {
					throw new Error('The platform did not answer the deletion while the update was held');
				}
				const during = [await readBridge('acme'), await listBridge('acme')];
				const again = await callDashboard('DELETE', '/organizations/acme/bridge');

				await expectSample('dashboard-bridge-deletion-started', answer, makeMasks());
				for (const bridge of during) {
					expect(bridge).toMatchObject({ state: 'deleting', failedStep: null, failedReason: null });
				}
				expect({ status: again.status, body: again.body }).toEqual({
					status: answer.status,
					body: answer.body
				});
			} finally {
				held.release();
			}

			// The creation goes on to its end, which leaves the bridge as the deletion marked it, and the
			// deletion follows.
			const seen = await waitUntilDeleted('acme');
			expect(seen.filter((state) => state !== 'deleting')).toEqual([]);
			expect(await platform.databaseExists(`teamsconnect_${getBridgeId('acme')}`)).toBe(false);
			// The update of the creation, and the one of the deletion, which was asked twice and ran once.
			expect(workplace.updates.map(({ organizationId }) => organizationId)).toEqual([
				'acme',
				'acme'
			]);
			expect((await readTrace('acme')).map(summarize)).toEqual([
				byCommandLine('bridge.create', 'failed', AT_REGISTRATION),
				byPaula('bridge.create', 'done'),
				byPaula('bridge.delete', 'done')
			]);
		},
		START_TIMEOUT_MS
	);

	it(
		'leaves a bridge as a deletion marked it when the steps of a creation that began before the mark end, which the command line deletes all the same',
		async () => {
			workplace.refuseNextUpdate();
			const bridge = await createBridge('wayne', 502, { home: WAYNE_HOME, partners: [] });
			const held = workplace.holdNextUpdate();
			try {
				const resumed = await callDashboard(
					'POST',
					'/organizations/wayne/bridge',
					makeCreationValues('wayne')
				);
				expect(resumed.status).toBe(202);
				await held.taken;
				// The mark of a deletion, with no run of the deletion behind it that would mark the bridge
				// again: nothing but the end of the creation's steps could turn it back.
				await setBridgeState(platform.databaseUrl, bridge, 'deleting');
			} finally {
				held.release();
			}

			await waitUntil(async () => (await readTrace('wayne')).length === 2, 'the creation to end', {
				timeoutMs: START_TIMEOUT_MS
			});
			expect(await readBridge('wayne')).toMatchObject({
				state: 'deleting',
				failedStep: null,
				failedReason: null
			});
			// Nothing runs a deletion that goes on and that nobody asked for, which the command line's does.
			const deleted = await platform.callApi('DELETE', `/bridges/${bridge}`);
			expect(deleted.status).toBe(200);
			expect(await readBridge('wayne')).toBeNull();
			expect(await platform.databaseExists(`teamsconnect_${bridge}`)).toBe(false);
		},
		START_TIMEOUT_MS
	);

	it(
		'tells where and why a deletion stopped, leaves it stopped when the platform starts again, does what is left when it is asked again, and records both runs in the name of its person',
		async () => {
			await createBridge('acme', 201, { home: ACME_HOME, partners: [STARK] });
			workplace.refuseNextUpdate();

			const asked = await callDashboard('DELETE', '/organizations/acme/bridge');

			expect(asked.status).toBe(202);
			await waitUntil(
				async () => (await readBridge('acme'))?.failedStep === 'registrations',
				'the deletion to stop at its registrations',
				{ timeoutMs: START_TIMEOUT_MS }
			);
			await expectSample(
				'dashboard-organization-deletion-stopped',
				await callDashboard('GET', '/organizations/acme'),
				makeMasks()
			);
			expect(await listBridge('acme')).toMatchObject({
				state: 'deleting',
				failedStep: 'registrations',
				failedReason: REFUSED_UNREGISTRATION
			});
			const updates = workplace.updates.length;
			await platform.restart();
			await sleep(SETTLING_MS);
			// A deletion that stopped at a step waits to be asked again.
			expect(await readBridge('acme')).toMatchObject({
				state: 'deleting',
				failedStep: 'registrations',
				failedReason: REFUSED_UNREGISTRATION
			});
			expect(workplace.updates).toHaveLength(updates);

			const resumed = await callDashboard('DELETE', '/organizations/acme/bridge');

			expect(resumed.status).toBe(202);
			expect(resumed.body).toMatchObject({
				bridge: { state: 'deleting', failedStep: null, failedReason: null }
			});
			await waitUntilDeleted('acme');
			const bridge = getBridgeId('acme');
			const records = (await readTrace('acme')).slice(-2);
			expect(records.map(summarize)).toEqual([
				byPaula('bridge.delete', 'failed', AT_UNREGISTRATION),
				byPaula('bridge.delete', 'done')
			]);
			expect(records.map(({ targets }) => targets)).toEqual([
				[{ kind: 'bridge', id: bridge, change: 'changed' }],
				[{ kind: 'bridge', id: bridge, change: 'removed' }]
			]);
		},
		START_TIMEOUT_MS
	);

	it(
		'deletes a bridge that waits for its home tenant when the control plane no longer deploys its organization, and one whose creation stopped, and tells an organization with no bridge so, in the trace too',
		async () => {
			await createBridge('hooli', 201);
			deployed.delete('hooli');
			const updates = workplace.updates.length;

			const gone = await callDashboard('DELETE', '/organizations/hooli/bridge');

			expect(gone.status).toBe(202);
			expect(gone.body).toMatchObject({ bridge: { state: 'deleting', failedStep: null } });
			await waitUntilDeleted('hooli');
			expect(await platform.databaseExists(`teamsconnect_${getBridgeId('hooli')}`)).toBe(false);
			// The control plane renders no Synapse for an organization it does not deploy.
			expect(workplace.updates).toHaveLength(updates);

			workplace.refuseNextUpdate();
			await createBridge('vandelay', 502, { home: VANDELAY_HOME, partners: [] });
			const stopped = await callDashboard('DELETE', '/organizations/vandelay/bridge');

			expect(stopped.status).toBe(202);
			await waitUntilDeleted('vandelay');
			expect(await platform.databaseExists(`teamsconnect_${getBridgeId('vandelay')}`)).toBe(false);

			const none = await callDashboard('DELETE', '/organizations/umbrella/bridge');
			const deleted = await callDashboard('DELETE', '/organizations/hooli/bridge');
			await expectSample('refusal-not-found', none);
			await expectSample('refusal-not-found', deleted);
			expect((await readTrace('hooli')).map(summarize)).toEqual([
				byCommandLine('bridge.create', 'done'),
				byPaula('bridge.delete', 'done'),
				byPaula('bridge.delete', 'not found')
			]);
			expect((await readTrace('vandelay')).map(summarize)).toEqual([
				byCommandLine('bridge.create', 'failed', AT_REGISTRATION),
				byPaula('bridge.delete', 'done')
			]);
			const umbrella = await readTrace('umbrella');
			expect(umbrella.map(summarize)).toEqual([byPaula('bridge.delete', 'not found')]);
			expect(umbrella.map(({ targets }) => targets)).toEqual([[]]);
		},
		START_TIMEOUT_MS
	);

	it(
		'goes on by itself with a deletion that a stop of the platform interrupted, and records it once, in the name of the person who asked',
		async () => {
			await createBridge('globex', 201, { home: GLOBEX_HOME, partners: [] });
			const held = workplace.holdNextUpdate();
			try {
				const asked = await callDashboard('DELETE', '/organizations/globex/bridge');
				expect(asked.status).toBe(202);
				await held.taken;
				await platform.restart();
			} finally {
				held.release();
			}

			await waitUntilDeleted('globex');
			expect(platform.findLogLines(RESUMED_WORK)).toMatchObject([
				{ bridge: getBridgeId('globex'), organization: 'globex', work: 'deletion' }
			]);
			expect(await platform.databaseExists(`teamsconnect_${getBridgeId('globex')}`)).toBe(false);
			expect((await readTrace('globex')).map(summarize)).toEqual([
				byCommandLine('bridge.create', 'done'),
				byPaula('bridge.delete', 'done')
			]);
		},
		START_TIMEOUT_MS
	);

	it(
		'goes on by itself with a creation that a stop of the platform interrupted, and records it once, in the name of the person who asked',
		async () => {
			workplace.refuseNextUpdate();
			await createBridge('initech', 502, { home: INITECH_HOME, partners: [] });
			const held = workplace.holdNextUpdate();
			try {
				const resumed = await callDashboard(
					'POST',
					'/organizations/initech/bridge',
					makeCreationValues('initech')
				);
				expect(resumed.status).toBe(202);
				await held.taken;
				await platform.restart();
			} finally {
				held.release();
			}

			await waitUntil(
				async () => (await readBridge('initech'))?.state === 'running',
				'the creation to go on to its end',
				{ timeoutMs: START_TIMEOUT_MS }
			);
			const id = getBridgeId('initech');
			expect(await readBridge('initech')).toMatchObject({ failedStep: null, failedReason: null });
			expect(platform.findLogLines(RESUMED_WORK)).toContainEqual(
				expect.objectContaining({ bridge: id, organization: 'initech', work: 'creation' })
			);
			// The platform that was interrupted never reached the start: the one that goes on made it.
			expect(platform.findBridgeStarts(id)).toHaveLength(1);
			expect((await readTrace('initech')).map(summarize)).toEqual([
				byCommandLine('bridge.create', 'failed', AT_REGISTRATION),
				byPaula('bridge.create', 'done')
			]);
		},
		START_TIMEOUT_MS
	);

	it(
		'goes on with a deletion that a platform which kept nobody who asked left going on, and records nothing',
		async () => {
			const bridge = await createBridge('umbrella', 201);
			const records = (await readTrace('umbrella')).length;
			await setBridgeState(platform.databaseUrl, bridge, 'deleting');

			await platform.restart();

			await waitUntilDeleted('umbrella');
			expect(await platform.databaseExists(`teamsconnect_${bridge}`)).toBe(false);
			expect(await readTrace('umbrella')).toHaveLength(records);
		},
		START_TIMEOUT_MS
	);

	it('has compared every sample of the deletion with the answer of the platform', async () => {
		expect(listComparedSamplesOf('deletion')).toEqual(await listSamplesOf('deletion'));
	});
});
