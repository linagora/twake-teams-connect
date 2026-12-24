import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { parse } from 'yaml';

import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeWorkplace,
	type FakeOrganization,
	type FakeWorkplace
} from './harness/fake-workplace.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	makePlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type ApiAnswer, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

// The organization whose creation the control plane interrupts, then the one whose creation waits
// while the platform starts again, then the one whose creation is asked again with another server
// name, which the control plane refuses.
const FIRST = 'org-first';
const SECOND = 'org-second';
const THIRD = 'org-third';
const OTHER_SERVER_NAME = 'other.example.org';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
// Time for the platform to start a bridge it would start, had it to.
const SETTLING_MS = 3_000;

// A bridge as the admin API tells it.
interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly twakeChatUrl: string;
}

// The bridge's Secrets, and the Secrets its organization's values name.
interface Registrations {
	readonly secrets: readonly string[];
	readonly entries: readonly (string | undefined)[];
}

describe("a bridge's creation interrupted midway", () => {
	const synapses = new Map<string, OrganizationSynapse>();
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let firstBridgeId: string | null = null;
	let secondBridgeId: string | null = null;

	const getSynapse = (organizationId: string): OrganizationSynapse => {
		const synapse = synapses.get(organizationId);
		if (synapse === undefined) throw new Error(`No Synapse for ${organizationId}`);
		return synapse;
	};
	// Asks for the organization's bridge, then makes the tokens of the registrations the platform
	// wrote canaries, a creation that failed midway included. It names its Synapse's server name and
	// address, unless the call gives others, as for an organization that has no Synapse.
	const askToCreate = async (
		organizationId: string,
		twakeChatUrl = TWAKE_CHAT_URL,
		instead: { readonly serverName?: string; readonly homeserverUrl?: string } = {}
	): Promise<ApiAnswer> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: instead.serverName ?? SERVER_NAME,
			homeserverUrl: instead.homeserverUrl ?? getSynapse(organizationId).url,
			twakeChatUrl,
			tenants: TENANTS
		});
		const bridge = answer.body as { id?: string; bridge?: { id: string } };
		const bridgeId = bridge.id ?? bridge.bridge?.id ?? null;
		if (bridgeId !== null && workplace.readSecret(`twake-teams-connect-${bridgeId}`) !== null) {
			hideRegistrationTokens(platform, workplace, bridgeId);
		}
		return answer;
	};
	const fetchBridge = async (bridgeId: string): Promise<Bridge> =>
		(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as Bridge;
	const getRegistrations = (organizationId: string, bridgeId: string): Registrations => {
		const values = parse(
			workplace.readSecret(`twake-chat-values-${organizationId}`)?.['values.yaml'] ?? '',
			{ version: '1.1' }
		) as { synapse?: { extraAppServices?: { secretName?: string }[] } } | null;
		return {
			secrets: workplace
				.listSecretNames()
				.filter((name) => name.startsWith(`twake-teams-connect-${bridgeId}`)),
			entries: (values?.synapse?.extraAppServices ?? []).map(({ secretName }) => secretName)
		};
	};

	beforeAll(async () => {
		for (const id of [FIRST, SECOND]) synapses.set(id, await startOrganizationSynapse());
		const organizations = new Map<string, FakeOrganization>(
			[...synapses].map(([id, synapse]) => [id, { chartVersion: CHART_VERSION, synapse }])
		);
		// The third organization has no Synapse to load registrations: its bridge runs against a fake
		// homeserver, which is all a bridge needs to be ready.
		organizations.set(THIRD, { chartVersion: CHART_VERSION });
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(organizations);
		// A new organization's values hold no synapse key, or do not exist yet.
		workplace.writeSecret(`twake-chat-values-${FIRST}`, { 'values.yaml': 'other: kept\n' });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		for (const synapse of synapses.values()) await synapse.remove();
		expect(failures).toEqual([]);
	});

	it('answers the step whose forced update the control plane refused, leaves the bridge creating, and completes once run again, with one database, two registrations and one process', async () => {
		workplace.refuseNextUpdate();

		const refused = await askToCreate(FIRST);

		expect(refused.status).toBe(502);
		expect(refused.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: 'The control plane answered 503 to the registration of the bridge',
			bridge: { state: 'creating', failedStep: 'registrations', running: false }
		});
		const bridgeId = (refused.body as { bridge: Bridge }).bridge.id;
		firstBridgeId = bridgeId;
		expect(await fetchBridge(bridgeId)).toMatchObject({
			state: 'creating',
			failedStep: 'registrations'
		});
		expect(JSON.parse(await platform.runCli(['bridges', 'list']))).toMatchObject({
			bridges: [{ id: bridgeId, state: 'creating', failedStep: 'registrations' }]
		});
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(0);

		const resumed = await askToCreate(FIRST);

		expect(resumed.status).toBe(201);
		expect(resumed.body).toMatchObject({ id: bridgeId, state: 'running', running: true });
		expect(await fetchBridge(bridgeId)).toMatchObject({
			state: 'running',
			failedStep: null,
			running: true
		});
		expect(await platform.databaseExists(`teamsconnect_${bridgeId}`)).toBe(true);
		expect(getRegistrations(FIRST, bridgeId)).toEqual({
			secrets: [`twake-teams-connect-${bridgeId}`, `twake-teams-connect-${bridgeId}-double-puppet`],
			entries: [`twake-teams-connect-${bridgeId}`, `twake-teams-connect-${bridgeId}-double-puppet`]
		});
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(1);
		expect(workplace.updates.map(({ organizationId }) => organizationId)).toEqual([FIRST]);
		// The bridge, which connects to its database as its role, answers: the organization's
		// Synapse loaded the registrations the resumed creation wrote.
		const bridge = makePlatformBridge(platform, getSynapse(FIRST), bridgeId);
		const alice = await TestMatrixUser.register(getSynapse(FIRST).url, 'alice');
		const roomId = await bridge.openDirectChat(alice);
		await alice.sendText(roomId, 'help');
		expect((await bridge.waitForAnswer(alice, roomId)).body).toMatch(/^Commandes/);
	}, 300_000);

	it('changes nothing when the creation runs again once it completed', async () => {
		if (firstBridgeId === null) throw new Error('The creation did not complete');
		const secrets = workplace.listSecretNames();
		const updates = workplace.updates.length;
		const starts = platform.findBridgeStarts(firstBridgeId).length;

		const again = await askToCreate(FIRST, 'https://other-chat.example.org');

		expect(again.status).toBe(409);
		expect(again.body).toMatchObject({
			error: 'exists',
			bridge: { id: firstBridgeId, state: 'running', twakeChatUrl: TWAKE_CHAT_URL }
		});
		expect(await fetchBridge(firstBridgeId)).toMatchObject({ twakeChatUrl: TWAKE_CHAT_URL });
		expect(workplace.listSecretNames()).toEqual(secrets);
		expect(workplace.updates).toHaveLength(updates);
		expect(platform.findBridgeStarts(firstBridgeId)).toHaveLength(starts);
	});

	it('leaves a bridge still creating to the next run of its creation when the platform starts again, and starts the bridges that run', async () => {
		if (firstBridgeId === null) throw new Error('The creation did not complete');
		const runningId = firstBridgeId;
		workplace.refuseNextUpdate();
		const refused = await askToCreate(SECOND);
		expect(refused.status).toBe(502);
		const creatingId = (refused.body as { bridge: Bridge }).bridge.id;
		secondBridgeId = creatingId;
		const starts = platform.findBridgeStarts(runningId).length;

		await platform.restart();

		await waitUntil(
			async () => (await fetchBridge(runningId)).running,
			'the running bridge to start again',
			{ timeoutMs: 60_000 }
		);
		await sleep(SETTLING_MS);
		expect(platform.findBridgeStarts(runningId)).toHaveLength(starts + 1);
		expect(await fetchBridge(creatingId)).toMatchObject({
			state: 'creating',
			failedStep: 'registrations',
			running: false
		});
		expect(platform.findBridgeStarts(creatingId)).toHaveLength(0);
	}, 300_000);

	it('keeps the request of the creation that runs, and not that of a creation asked meanwhile, which answers once the first ended', async () => {
		if (secondBridgeId === null) throw new Error('The creation was not interrupted');
		const bridgeId = secondBridgeId;

		const resumed = askToCreate(SECOND);
		await waitUntil(
			async () => platform.findBridgeStarts(bridgeId).length > 0,
			'the resumed creation to start its bridge'
		);
		const meanwhile = await askToCreate(SECOND, 'https://other-chat.example.org');

		expect((await resumed).status).toBe(201);
		expect(meanwhile.status).toBe(409);
		expect(await fetchBridge(bridgeId)).toMatchObject({
			state: 'running',
			failedStep: null,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(1);
	}, 300_000);

	// A creation run again renders the registrations again, from the server name it is given, and the
	// control plane keeps the bridge's first ones until they are deleted (docs/decisions.md,
	// 2026-12-23).
	it("refuses a creation run again with another server name, whose registrations differ from those the control plane holds, in the control plane's words, leaves the bridge creating, and creates it again once the platform admin deleted it", async () => {
		const homeserverUrl = homeserver.url;
		workplace.refuseNextUpdate();
		const interrupted = await askToCreate(THIRD, TWAKE_CHAT_URL, { homeserverUrl });
		expect(interrupted.status).toBe(502);
		const bridgeId = (interrupted.body as { bridge: Bridge }).bridge.id;
		const held = getRegistrations(THIRD, bridgeId);
		expect(held.secrets).toHaveLength(2);
		const contents = held.secrets.map((name) => workplace.readSecret(name));
		const updates = workplace.updates.length;

		const refused = await askToCreate(THIRD, TWAKE_CHAT_URL, {
			serverName: OTHER_SERVER_NAME,
			homeserverUrl
		});

		expect(refused.status).toBe(502);
		expect(refused.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: `The control plane refused the change: Teams bridge ${bridgeId} has other registrations: unregister it and delete them first`,
			bridge: { id: bridgeId, state: 'creating', failedStep: 'registrations', running: false }
		});
		expect(await fetchBridge(bridgeId)).toMatchObject({
			state: 'creating',
			failedStep: 'registrations',
			running: false
		});
		// The control plane still holds the first registrations, and took no update.
		expect(getRegistrations(THIRD, bridgeId)).toEqual(held);
		expect(held.secrets.map((name) => workplace.readSecret(name))).toEqual(contents);
		expect(workplace.updates).toHaveLength(updates);
		expect(platform.findBridgeStarts(bridgeId)).toEqual([]);

		const deleted = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(deleted).toMatchObject({ status: 200, body: { id: bridgeId, state: 'deleted' } });
		expect(getRegistrations(THIRD, bridgeId)).toEqual({ secrets: [], entries: [] });
		const created = await askToCreate(THIRD, TWAKE_CHAT_URL, {
			serverName: OTHER_SERVER_NAME,
			homeserverUrl
		});
		expect(created.status).toBe(201);
		expect(created.body).toMatchObject({
			state: 'running',
			running: true,
			serverName: OTHER_SERVER_NAME
		});
		expect((created.body as Bridge).id).not.toBe(bridgeId);
	}, 300_000);
});
