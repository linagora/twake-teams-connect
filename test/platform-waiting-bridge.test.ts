import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { parse } from 'yaml';

import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	linkGuest,
	makePlatformBridge
} from './harness/platform-bridge.js';
import {
	formatNextMonth,
	PLATFORM_ACTOR,
	startPlatform,
	type ApiAnswer,
	type RunningPlatform
} from './harness/platform.js';
import { fetchWhoAmIStatus, readAsToken } from './harness/registrations.js';
import type { LinkedGuest } from './harness/subscriptions.js';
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
import { waitForValue, waitUntil } from './harness/wait.js';

// The organization whose bridge the API creates, the one whose bridge the command line does, and
// the one whose creation is asked again.
const ORGANIZATION = 'org-waiting';
const COMMAND_LINE_ORGANIZATION = 'org-waiting-cli';
const RETRIED_ORGANIZATION = 'org-waiting-retried';
// The one a platform that reaches neither Kubernetes nor the control plane creates a bridge for.
const OFFLINE_ORGANIZATION = 'org-waiting-offline';
const TWAKE_CHAT_URL = 'https://chat.example.org';
// What a bridge that has no home tenant yet is in, as the admin API and the command line say it.
const WAITING = 'waiting for its home tenant';
// The exit code of a bridge that found a port in use, Linux's EADDRINUSE.
const PORT_IN_USE = 98;
// Time for the platform to start a bridge it would start, had it to.
const SETTLING_MS = 3_000;

const teams = makeTestTeams(['ana']);
const [anaEntry] = teams.allowlist as [AllowlistedUser];
const TENANTS = { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] };
// The tenants once the home tenant is disconnected: the partner tenant stays.
const PARTNER_TENANTS = { partners: [toTenantSetting(teams.partner)] };

// The organization's values name another application service, which the platform leaves as it is.
const ORGANIZATION_VALUES = [
	'synapse:',
	'  extraAppServices:',
	'    - name: otherService',
	'      secretName: other-registration',
	''
].join('\n');

// A record of the trace, as the admin API tells it, with what these tests read of it.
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

// A bridge as the admin API tells it.
interface Bridge {
	readonly id: string;
	readonly organizationId: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly links: number | null;
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// The tests run in their order, on one organization's bridge: it is created without tenants, gets
// its home tenant, loses it, and gets it again. The command line's bridge never leaves its wait.
describe('a bridge created without tenants', () => {
	// The simulator keeps Graph's state across the bridge's starts, as Graph does: a start that ends
	// the links deletes at Graph the subscription the bridge made before it.
	const stateFile = join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`);
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// The bridge the API creates, and the internal user who links in it; the bridge the command
	// line creates.
	let createdId: string | null = null;
	let ana: LinkedGuest | null = null;
	let commandLineId: string | null = null;

	const getCreatedId = (): string => {
		if (createdId === null) throw new Error('The bridge was not created');
		return createdId;
	};
	const getCommandLineId = (): string => {
		if (commandLineId === null) throw new Error('The command line did not create a bridge');
		return commandLineId;
	};
	// A bridge the platform started again without waiting for it takes a while to listen.
	const waitUntilReady = (bridgeId: string): Promise<void> =>
		waitUntil(async () => {
			const start = platform.findBridgeStarts(bridgeId).at(-1);
			if (start === undefined) return false;
			try {
				return (await fetch(`http://127.0.0.1:${start.httpPort}/health/ready`)).ok;
			} catch {
				return false;
			}
		}, 'the bridge to be ready');
	// Postgres refuses the bridge's role the password the platform keeps, until it sets it again.
	const spoilDatabasePassword = async (bridgeId: string): Promise<void> => {
		const sql = postgres(inject('postgresAdminUrl'), { max: 1, onnotice: () => undefined });
		try {
			await sql.unsafe(`alter role "teamsconnect_${bridgeId}" with password 'spoiled'`);
		} finally {
			await sql.end({ timeout: 5 });
		}
	};
	const getBridgeSecrets = (bridgeId: string): string[] =>
		workplace.listSecretNames().filter((name) => name.includes(bridgeId));
	// The Secrets of the organization's values' application services, in their order.
	const listAppServiceSecrets = (organizationId: string): unknown[] => {
		const values = parse(
			workplace.readSecret(`twake-chat-values-${organizationId}`)?.['values.yaml'] ?? '',
			{ version: '1.1' }
		) as { synapse?: { extraAppServices?: { secretName?: unknown }[] } } | null;
		return (values?.synapse?.extraAppServices ?? []).map(({ secretName }) => secretName);
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map(
				[ORGANIZATION, COMMAND_LINE_ORGANIZATION, RETRIED_ORGANIZATION].map((organizationId) => [
					organizationId,
					{ chartVersion: CHART_VERSION, synapse }
				])
			)
		);
		workplace.writeSecret(`twake-chat-values-${ORGANIZATION}`, {
			'values.yaml': ORGANIZATION_VALUES
		});
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			bridgeSettings: { BRIDGE_SIMULATOR_STATE_FILE: stateFile }
		});
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
		// Each stop of the bridge's process was a SIGTERM's, which it ends with 0, without a kill. A
		// start that found a port in use, which another run of the tests on the machine may hold,
		// ended with the code the platform starts it again on other ports for.
		if (createdId !== null) {
			expect(
				platform
					.findBridgeEnds(createdId)
					.filter(
						({ exitCode, signal }) =>
							(exitCode !== 0 && exitCode !== PORT_IN_USE) || signal !== null
					)
			).toEqual([]);
		}
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		await rm(stateFile, { force: true });
		expect(failures).toEqual([]);
	});

	it('is answered once its database exists, and waits for its home tenant, registered nowhere and without a process', async () => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});

		expect(answer.status).toBe(201);
		const bridge = answer.body as Bridge;
		createdId = bridge.id;
		expect(bridge).toMatchObject({
			organizationId: ORGANIZATION,
			state: WAITING,
			failedStep: null,
			running: false,
			links: null,
			tenants: { partners: [] },
			allowlist: []
		});
		expect(await platform.databaseExists(`teamsconnect_${bridge.id}`)).toBe(true);
		expect(getBridgeSecrets(bridge.id)).toEqual([]);
		expect(workplace.readSecret(`twake-chat-values-${ORGANIZATION}`)).toEqual({
			'values.yaml': ORGANIZATION_VALUES
		});
		expect(workplace.updates).toEqual([]);
		expect(synapse.restarts).toBe(0);
		expect(platform.findBridgeStarts(bridge.id)).toEqual([]);
		expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
			id: bridge.id,
			state: WAITING,
			running: false
		});
		expect((await platform.callApi('GET', '/bridges')).body).toMatchObject({
			bridges: [{ id: bridge.id, state: WAITING, running: false, links: null }]
		});
	});

	it('is created from the command line without tenants, which tells its state, and refuses an allowlist and a second creation until its home tenant comes', async () => {
		const printed = await platform.runCli([
			'bridges',
			'create',
			'--organization',
			COMMAND_LINE_ORGANIZATION,
			'--server-name',
			SERVER_NAME,
			'--homeserver-url',
			synapse.url,
			'--twake-chat-url',
			TWAKE_CHAT_URL
		]);

		const bridge = JSON.parse(printed) as Bridge;
		commandLineId = bridge.id;
		expect(bridge).toMatchObject({
			organizationId: COMMAND_LINE_ORGANIZATION,
			state: WAITING,
			running: false
		});
		expect(await platform.databaseExists(`teamsconnect_${bridge.id}`)).toBe(true);
		expect(JSON.parse(await platform.runCli(['bridges', 'show', bridge.id]))).toMatchObject({
			id: bridge.id,
			state: WAITING
		});
		const listed = JSON.parse(await platform.runCli(['bridges', 'list'])) as {
			readonly bridges: readonly Bridge[];
		};
		expect(listed.bridges.map(({ state }) => state)).toEqual([WAITING, WAITING]);
		const metrics = await (await fetch(`${platform.internalUrl}/metrics`)).text();
		expect(metrics).toContain(`teams_connect_platform_bridges{state="${WAITING}"} 2`);
		const again = await platform.callApi('POST', '/bridges', {
			organizationId: COMMAND_LINE_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		const allowlist = await platform.callApi('PUT', `/bridges/${bridge.id}/allowlist`, []);
		expect(again).toMatchObject({
			status: 409,
			body: { error: 'exists', bridge: { state: WAITING } }
		});
		expect(allowlist).toMatchObject({
			status: 409,
			body: { error: 'not running', bridge: { state: WAITING } }
		});
		expect(getBridgeSecrets(bridge.id)).toEqual([]);
		expect(workplace.updates).toEqual([]);
	});

	it('refuses a creation whose body names a key it does not know, so that a mistyped tenants make no bridge that waits', async () => {
		const bridges = async (): Promise<readonly Bridge[]> =>
			((await platform.callApi('GET', '/bridges')).body as { readonly bridges: Bridge[] }).bridges;
		const before = await bridges();

		const answer = await platform.callApi('POST', '/bridges', {
			organizationId: RETRIED_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenant: TENANTS
		});

		expect(answer).toMatchObject({
			status: 400,
			body: { error: 'invalid', issues: [{ path: '', message: 'Unrecognized key: "tenant"' }] }
		});
		expect(await bridges()).toEqual(before);
	});

	it('registers and starts once its tenants name a home tenant, and answers with the bridge running, or with the step that failed', async () => {
		const id = getCreatedId();
		workplace.refuseNextUpdate();

		const refused = await platform.callApi('PUT', `/bridges/${id}/tenants`, TENANTS);

		expect(refused.status).toBe(502);
		expect(refused.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: 'The control plane answered 503 to the forced update',
			bridge: { id, state: WAITING, failedStep: 'registrations', running: false }
		});
		expect(platform.findBridgeStarts(id)).toEqual([]);
		// The bridge holds its home tenant and its registrations' Secrets, yet no start of the platform
		// takes it for a bridge to run.
		await platform.restart();
		await sleep(SETTLING_MS);
		expect((await platform.callApi('GET', `/bridges/${id}`)).body).toMatchObject({
			state: WAITING,
			failedStep: 'registrations',
			running: false,
			tenants: TENANTS
		});
		expect(platform.findBridgeStarts(id)).toEqual([]);

		const started = await platform.callApi('PUT', `/bridges/${id}/tenants`, TENANTS);

		expect(started.status).toBe(200);
		expect(started.body).toMatchObject({
			id,
			state: 'running',
			failedStep: null,
			running: true,
			tenants: TENANTS
		});
		hideRegistrationTokens(platform, workplace, id);
		expect(getBridgeSecrets(id)).toEqual([
			`twake-teams-connect-${id}`,
			`twake-teams-connect-${id}-double-puppet`
		]);
		expect(listAppServiceSecrets(ORGANIZATION)).toEqual([
			'other-registration',
			`twake-teams-connect-${id}`,
			`twake-teams-connect-${id}-double-puppet`
		]);
		expect(workplace.updates).toEqual([
			{
				organizationId: ORGANIZATION,
				app: 'twake-chat',
				version: CHART_VERSION,
				force: true,
				actor: PLATFORM_ACTOR
			}
		]);
		expect(platform.findBridgeStarts(id)).toHaveLength(1);
		// The organization's Synapse loaded the registrations: the bridge bot answers.
		const bridge = makePlatformBridge(platform, synapse, id);
		const alice = await TestMatrixUser.register(synapse.url, 'alice');
		const roomId = await bridge.openDirectChat(alice);
		await alice.sendText(roomId, 'help');
		expect((await bridge.waitForAnswer(alice, roomId)).body).toMatch(/^Commandes/);
	}, 300_000);

	it('ends every link, stops, unregisters and waits again once its tenants lose their home tenant, and answers with the step that failed until the control plane takes the update', async () => {
		const id = getCreatedId();
		const bridge = makePlatformBridge(platform, synapse, id);
		const allowed = await platform.callApi('PUT', `/bridges/${id}/allowlist`, [
			toAllowlistSetting(anaEntry)
		]);
		expect(allowed.status).toBe(200);
		ana = await linkGuest(platform, bridge, anaEntry, teams.partner);
		await hideIssuedTokens(bridge);
		const { user, roomId, teamsUserId } = ana;
		const subscription = await waitForValue(
			async () =>
				(await bridge.simulator.listSubscriptions()).find(({ userId }) => userId === teamsUserId) ??
				null,
			"the link's subscription"
		);
		const asToken = readAsToken(workplace, id);
		expect(await fetchWhoAmIStatus(synapse.url, asToken)).toBe(200);
		const starts = platform.findBridgeStarts(id).length;
		const updates = workplace.updates.length;
		workplace.refuseNextUpdate();

		const refused = await platform.callApi('PUT', `/bridges/${id}/tenants`, PARTNER_TENANTS);

		// The links ended and the bridge stopped, the registrations still to take away.
		expect(refused.status).toBe(502);
		expect(refused.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: 'The control plane answered 503 to the forced update',
			bridge: {
				id,
				state: WAITING,
				failedStep: 'registrations',
				running: false,
				tenants: PARTNER_TENANTS,
				allowlist: [{ ...toAllowlistSetting(anaEntry), tenants: [teams.partner.name] }]
			}
		});
		expect(platform.findBridgeStarts(id)).toHaveLength(starts + 1);

		const waiting = await platform.callApi('PUT', `/bridges/${id}/tenants`, PARTNER_TENANTS);

		expect(waiting.status).toBe(200);
		expect(waiting.body).toMatchObject({
			id,
			state: WAITING,
			failedStep: null,
			running: false,
			links: null,
			tenants: PARTNER_TENANTS
		});
		await waitForBotMessage(
			bridge,
			user,
			roomId,
			/^La liste d’autorisation de la passerelle ne permet plus votre liaison avec Fabrikam :/
		);
		expect(
			platform
				.findBridgeLogLines(id, 'subscription deleted')
				.filter((line) => line['subscriptionId'] === subscription.id)
				.map((line) => line['result'])
		).toEqual(['done']);
		// The entry the allowlist kept names the partner tenant alone, whose link ended.
		expect((await platform.callApi('GET', `/bridges/${id}/allowlist`)).body).toEqual({
			allowlist: [
				{
					matrixUserId: anaEntry.matrixUserId,
					email: anaEntry.email,
					tenants: [{ id: teams.partner.id, name: teams.partner.name, link: { state: 'not made' } }]
				}
			]
		});
		// The period of the link ended with it: no month to come bills the internal user.
		const nextMonth = formatNextMonth(new Date());
		expect(
			(await platform.callApi('GET', `/bridges/${id}/statements/${nextMonth}`)).body
		).toMatchObject({ billedInternalUsers: 0 });
		expect(getBridgeSecrets(id)).toEqual([]);
		expect(listAppServiceSecrets(ORGANIZATION)).toEqual(['other-registration']);
		expect(workplace.updates).toHaveLength(updates + 1);
		await waitUntil(
			async () => (await fetchWhoAmIStatus(synapse.url, asToken)) === 401,
			"Synapse's refusal of the bridge's token"
		);
		expect(await platform.databaseExists(`teamsconnect_${id}`)).toBe(true);
		expect(platform.findBridgeStarts(id)).toHaveLength(starts + 1);
	}, 300_000);

	it('keeps its bridges waiting when the platform starts again, registered nowhere and without a process', async () => {
		const id = getCreatedId();
		const starts = platform.findBridgeStarts(id).length;
		const updates = workplace.updates.length;

		await platform.restart();
		await sleep(SETTLING_MS);

		const { bridges } = (await platform.callApi('GET', '/bridges')).body as {
			readonly bridges: readonly Bridge[];
		};
		expect(bridges.map(({ state, running }) => ({ state, running }))).toEqual([
			{ state: WAITING, running: false },
			{ state: WAITING, running: false }
		]);
		expect(platform.findBridgeStarts(id)).toHaveLength(starts);
		for (const { id: bridgeId } of bridges) expect(getBridgeSecrets(bridgeId)).toEqual([]);
		expect(workplace.updates).toHaveLength(updates);
	}, 300_000);

	it('registers and starts again, with no link left, once a change of its tenants names a home tenant again', async () => {
		const id = getCreatedId();
		const bridge = makePlatformBridge(platform, synapse, id);
		if (ana === null) throw new Error('The internal user did not link');
		const updates = workplace.updates.length;

		const answer = await platform.callApi('PUT', `/bridges/${id}/tenants`, TENANTS);

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({ id, state: 'running', failedStep: null, running: true });
		hideRegistrationTokens(platform, workplace, id);
		expect(workplace.updates).toHaveLength(updates + 1);
		expect(getBridgeSecrets(id)).toHaveLength(2);
		// The allowlist kept the entry's partner tenant, whose link ended.
		expect(await askBot(bridge, ana.user, ana.roomId, 'status')).toBe(
			`État de vos liaisons :\n• ${teams.partner.name} : aucune`
		);
	}, 300_000);

	it('refuses tenants it cannot read before it changes anything, a mistyped home tenant included, so that no link ends', async () => {
		const id = getCreatedId();
		const starts = platform.findBridgeStarts(id).length;
		const updates = workplace.updates.length;
		const [partner] = TENANTS.partners;

		const mistyped = await platform.callApi('PUT', `/bridges/${id}/tenants`, {
			hom: TENANTS.home,
			partners: TENANTS.partners
		});
		const twice = await platform.callApi('PUT', `/bridges/${id}/tenants`, {
			partners: [partner, { ...partner, name: 'Fabrikam again' }]
		});
		const none = await platform.callApi('PUT', `/bridges/${id}/tenants`);

		expect([mistyped.status, twice.status, none.status]).toEqual([400, 400, 400]);
		expect(mistyped.body).toEqual({
			error: 'invalid',
			issues: [{ path: '', message: 'Unrecognized key: "hom"' }]
		});
		expect(twice.body).toEqual({
			error: 'invalid',
			issues: [{ path: '', message: 'Two tenants with the same id' }]
		});
		expect((await platform.callApi('GET', `/bridges/${id}`)).body).toMatchObject({
			state: 'running',
			running: true,
			tenants: TENANTS
		});
		expect(platform.findBridgeStarts(id)).toHaveLength(starts);
		expect(workplace.updates).toHaveLength(updates);
	});

	it('answers the end of the links as the step that failed, and goes on running with the tenants it had', async () => {
		const id = getCreatedId();
		const starts = platform.findBridgeStarts(id).length;
		const updates = workplace.updates.length;
		// Postgres refuses the platform's connection to the bridge's database, as when its role's
		// password changed: the platform sets it again when it starts the bridge.
		await spoilDatabasePassword(id);

		const refused = await platform.callApi('PUT', `/bridges/${id}/tenants`, PARTNER_TENANTS);

		expect(refused.status).toBe(502);
		expect(refused.body).toMatchObject({
			error: 'failed',
			step: 'links',
			reason: 'Failed with the code 28P01',
			bridge: { id, state: 'running', failedStep: null, tenants: TENANTS }
		});
		await waitUntilReady(id);
		expect(platform.findBridgeStarts(id)).toHaveLength(starts + 1);
		expect(workplace.updates).toHaveLength(updates);
		expect(getBridgeSecrets(id)).toHaveLength(2);
	}, 300_000);

	it('does not register or unregister while another change of the bridge runs, whose end it waits for', async () => {
		const id = getCreatedId();
		const starts = platform.findBridgeStarts(id).length;
		const updates = workplace.updates.length;
		const ends: string[] = [];
		const change = async (name: string, tenants: object): Promise<ApiAnswer> => {
			const answer = await platform.callApi('PUT', `/bridges/${id}/tenants`, tenants);
			ends.push(name);
			return answer;
		};
		const leaving = change('leaving', PARTNER_TENANTS);
		// The change holds the bridge's turn once its process stopped, and goes on with the forced
		// update that takes the registrations away.
		await waitUntil(
			async () => !((await platform.callApi('GET', `/bridges/${id}`)).body as Bridge).running,
			"the bridge's process to stop"
		);

		const returning = change('returning', TENANTS);

		expect(await leaving).toMatchObject({ status: 200, body: { state: WAITING, running: false } });
		expect(await returning).toMatchObject({
			status: 200,
			body: { state: 'running', running: true }
		});
		expect(ends).toEqual(['leaving', 'returning']);
		// One update took the registrations away, and another put them back.
		expect(workplace.updates).toHaveLength(updates + 2);
		expect(getBridgeSecrets(id)).toHaveLength(2);
		expect(listAppServiceSecrets(ORGANIZATION)).toEqual([
			'other-registration',
			`twake-teams-connect-${id}`,
			`twake-teams-connect-${id}-double-puppet`
		]);
		expect(platform.findBridgeStarts(id)).toHaveLength(starts + 1);
	}, 300_000);

	it('records in the trace the creation of a bridge that waits, the tenants that give it a home tenant or take it away, and the step each change failed at', async () => {
		const id = getCreatedId();

		const answer = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);

		expect(answer.status).toBe(200);
		const { records } = answer.body as { readonly records: readonly TraceRecord[] };
		expect(records.find(({ action }) => action === 'bridge.create')).toMatchObject({
			outcome: 'done',
			targets: [{ kind: 'bridge', id, change: 'added' }]
		});
		const tenantChanges = records.filter(({ action }) => action === 'tenants.set');
		const failedAt = (step: string): TraceRecord[] =>
			tenantChanges.filter((record) => record.outcome === 'failed' && record.step === step);
		// The control plane refused the update of the home tenant's arrival and of its departure.
		expect(failedAt('registrations')).toHaveLength(2);
		expect(failedAt('links')).toMatchObject([{ reason: 'Failed with the code 28P01' }]);
		const homeTenantChanges = tenantChanges
			.filter(({ outcome }) => outcome === 'done')
			.flatMap(({ targets }) => targets)
			.filter(({ kind, id: tenantId }) => kind === 'tenant' && tenantId === teams.home.id);
		expect(homeTenantChanges.map(({ change }) => change)).toContain('added');
		expect(homeTenantChanges.map(({ change }) => change)).toContain('removed');
	});

	it('deletes a bridge that waits with its database and role, and forces no update of its organization', async () => {
		const id = getCommandLineId();
		const updates = workplace.updates.length;

		const printed = await platform.runCli(['bridges', 'delete', id]);

		expect(JSON.parse(printed)).toMatchObject({ id, state: 'deleted', running: false });
		expect(await platform.databaseExists(`teamsconnect_${id}`)).toBe(false);
		expect(await platform.roleExists(`teamsconnect_${id}`)).toBe(false);
		expect(workplace.updates).toHaveLength(updates);
		expect(platform.findBridgeStarts(id)).toEqual([]);
	});

	it('takes away the registrations an earlier run of its creation left, once the creation is asked again without tenants', async () => {
		const request = {
			organizationId: RETRIED_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		};
		workplace.refuseNextUpdate();
		const failed = await platform.callApi('POST', '/bridges', { ...request, tenants: TENANTS });
		expect(failed).toMatchObject({
			status: 502,
			body: { step: 'registrations', bridge: { state: 'creating' } }
		});
		const { id } = (failed.body as { readonly bridge: Bridge }).bridge;
		expect(getBridgeSecrets(id)).toHaveLength(2);
		expect(listAppServiceSecrets(RETRIED_ORGANIZATION)).toHaveLength(2);

		const waiting = await platform.callApi('POST', '/bridges', request);

		expect(waiting).toMatchObject({
			status: 201,
			body: { id, state: WAITING, failedStep: null, running: false, tenants: { partners: [] } }
		});
		expect(getBridgeSecrets(id)).toEqual([]);
		expect(listAppServiceSecrets(RETRIED_ORGANIZATION)).toEqual([]);
		expect(platform.findBridgeStarts(id)).toEqual([]);
	}, 300_000);

	it('is answered once its database exists although the platform reaches neither Kubernetes nor the control plane', async () => {
		// Nothing of the organization is read or written for a bridge that waits and never had a home
		// tenant: a platform whose two calls find nobody there creates it all the same.
		const offline = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				KUBERNETES_API_URL: 'http://127.0.0.1:9',
				CONTROL_PLANE_URL: 'http://127.0.0.1:9/api/v1/deployments'
			}
		});
		const failures: string[] = [];
		try {
			const answer = await offline.callApi('POST', '/bridges', {
				organizationId: OFFLINE_ORGANIZATION,
				serverName: SERVER_NAME,
				homeserverUrl: synapse.url,
				twakeChatUrl: TWAKE_CHAT_URL
			});

			expect(answer).toMatchObject({
				status: 201,
				body: { state: WAITING, failedStep: null, running: false }
			});
			const { id } = answer.body as Bridge;
			expect(await offline.databaseExists(`teamsconnect_${id}`)).toBe(true);
			expect(offline.findLogViolations()).toEqual([]);
		} finally {
			failures.push(...(await offline.stop()));
		}
		expect(failures).toEqual([]);
	});
});
