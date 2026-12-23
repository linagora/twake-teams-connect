import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deserialize } from 'node:v8';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { parse } from 'yaml';

import { makeToken } from './harness/bridge-process.js';
import {
	startFakeWorkplace,
	type FakeOrganization,
	type FakeWorkplace
} from './harness/fake-workplace.js';
import { startHomeserverProxy, type HomeserverProxy } from './harness/homeserver-proxy.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformOrganization
} from './harness/platform-bridge.js';
import {
	formatMonth,
	formatNextMonth,
	startPlatform,
	type RunningPlatform
} from './harness/platform.js';
import { joinPortalRoom, waitForGhosts, waitForLeave } from './harness/portal-rooms.js';
import { fetchWhoAmIStatus, readAsToken } from './harness/registrations.js';
import {
	BRIDGE_REMOVED_TEXT,
	ROOM_UNBRIDGED_TEXT,
	expectToldItsBridgeIsRemoved
} from './harness/removal-notices.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { makeTestTeams, toTenantSetting } from './harness/teams.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The organization that leaves, whose values name another application service and other settings,
// which stay.
const LEAVING = 'org-leaving';
const VALUES = [
	'synapse:',
	'  extraAppServices:',
	'    - name: otherService',
	'      secretName: other-registration',
	'  extraEnv:',
	'    - name: KEPT',
	'      value: "yes"',
	''
].join('\n');
// An organization whose internal user only talked to the bridge bot.
const CHATTING = 'org-chatting';
// An organization the control plane no longer deploys when its bridge is deleted.
const GONE = 'org-gone';
// An organization whose values name another Teams bridge, where a creation stops before it writes
// anything.
const TAKEN = 'org-taken';
const TAKEN_VALUES = [
	'synapse:',
	'  extraAppServices:',
	'    - name: twakeTeamsConnect',
	'      secretName: another-bridge',
	''
].join('\n');

// A bridge as the admin API tells it.
interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly tenants: unknown;
	readonly allowlist: unknown;
	readonly deletedAt: string | null;
}

// The subscriptions Graph holds, as the simulator wrote them when the bridge's process last stopped.
async function readSubscriptionIds(stateFile: string): Promise<string[]> {
	const state = deserialize(await readFile(stateFile)) as {
		readonly graph: { readonly subscriptions: ReadonlyMap<string, unknown> };
	};
	return [...state.graph.subscriptions.keys()];
}

// The tests run in their order: each organization's bridge runs on the same Synapse once the one
// before it is deleted.
describe("a sponsor's bridge deleted from the platform", () => {
	const now = new Date();
	const thisMonth = formatMonth(now);
	const nextMonth = formatNextMonth(now);
	// The simulator keeps Graph's state across the bridge's starts, as Graph does: the deletion's
	// start deletes at Graph the subscription the bridge made before it.
	const stateFile = join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`);
	// The organizations the control plane deploys.
	const organizations = new Map<string, FakeOrganization>();
	let synapse: OrganizationSynapse;
	let proxy: HomeserverProxy;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let leaving: PlatformOrganization;

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		proxy = await startHomeserverProxy(synapse.url);
		for (const organizationId of [LEAVING, CHATTING, GONE, TAKEN]) {
			organizations.set(organizationId, { chartVersion: CHART_VERSION, synapse });
		}
		workplace = await startFakeWorkplace(organizations);
		workplace.writeSecret(`twake-chat-values-${LEAVING}`, { 'values.yaml': VALUES });
		workplace.writeSecret(`twake-chat-values-${TAKEN}`, { 'values.yaml': TAKEN_VALUES });
		// A platform admin's setting does not make a bridge a removed one: only the start the platform
		// gives the bridge it deletes is, or no link would live until then.
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			bridgeSettings: { BRIDGE_SIMULATOR_STATE_FILE: stateFile, BRIDGE_BEING_REMOVED: 'true' }
		});
		leaving = await startPlatformOrganization(
			platform,
			workplace,
			LEAVING,
			synapse,
			'ana',
			proxy.url
		);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await proxy?.close();
		await synapse?.remove();
		await rm(stateFile, { force: true });
		expect(failures).toEqual([]);
	});

	it("tells each internal user that the bridge is removed, ends every link and closes the portal rooms, which it waits for, resumes once the control plane refused its update without telling anyone twice, and leaves neither registration, subscription, database nor role, while the month's statement still counts the bridge's billed internal users", async () => {
		const { bridge, teams, entry } = leaving;
		const guest = await linkGuest(platform, bridge, entry, teams.partner);
		const subscription = await waitForValue(
			async () =>
				(await bridge.simulator.listSubscriptions()).find(
					({ userId }) => userId === guest.teamsUserId
				) ?? null,
			"the link's subscription"
		);
		// Two colleagues of the home tenant: one writes to the internal user in a 1:1, both in a group.
		const addColleague = (localpart: string): Promise<string> =>
			bridge.simulator.addUser(
				teams.home.id,
				`${localpart}@${teams.home.emailDomain}`,
				'Member',
				[],
				localpart
			);
		const colleague = await addColleague('colleague');
		const other = await addColleague('other');
		const oneOnOne = await bridge.simulator.createChat('oneOnOne', [colleague, guest.teamsUserId]);
		await bridge.simulator.postMessage(oneOnOne.id, colleague, '<p>Bonjour</p>');
		const oneOnOneRoom = await joinPortalRoom(guest);
		const group = await bridge.simulator.createChat(
			'group',
			[colleague, other, guest.teamsUserId],
			'Projet'
		);
		await bridge.simulator.postMessage(group.id, other, '<p>Salut</p>');
		const groupRoom = await joinPortalRoom(guest);
		const portalRooms = [
			{ room: oneOnOneRoom, ghostIds: [oneOnOneRoom.ghostUserId] },
			{ room: groupRoom, ghostIds: await waitForGhosts(guest.user.matrix, groupRoom.roomId, 2) }
		];
		await hideIssuedTokens(bridge);
		const asToken = readAsToken(workplace, bridge.id);
		expect(await fetchWhoAmIStatus(synapse.url, asToken)).toBe(200);
		const name = `teamsconnect_${bridge.id}`;
		const starts = platform.findBridgeStarts(bridge.id).length;
		// The homeserver refuses the notice once, which the bridge sends again a while after.
		proxy.setSendFault({ body: BRIDGE_REMOVED_TEXT, times: 1, answer: 'server_error' });
		workplace.refuseNextUpdate();

		const interrupted = await platform.callApi('DELETE', `/bridges/${bridge.id}`);

		expect(interrupted.status).toBe(502);
		expect(interrupted.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: 'The control plane answered 503 to the unregistration of the bridge',
			bridge: { state: 'deleting', failedStep: 'registrations' }
		});
		expect(proxy.countFaultedSends()).toBe(1);
		await platform.restart();
		expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
			state: 'deleting',
			failedStep: 'registrations',
			running: false,
			deletedAt: null
		});

		const resumed = JSON.parse(await platform.runCli(['bridges', 'delete', bridge.id])) as Bridge;

		expect(resumed).toMatchObject({
			id: bridge.id,
			state: 'deleted',
			failedStep: null,
			running: false,
			tenants: {},
			allowlist: []
		});
		expect(resumed.tenants).toEqual({});
		expect(Date.parse(resumed.deletedAt ?? '')).toBeGreaterThanOrEqual(now.getTime());
		expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
			state: 'deleted'
		});
		// The deletion started it once: neither the platform's start nor the deletion run again started
		// it, its links ended and its notices sent.
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts + 1);
		await expectToldItsBridgeIsRemoved(bridge, guest.user, guest.roomId);
		for (const { room, ghostIds } of portalRooms) {
			const notices = await guest.user.matrix.fetchNotices(room.roomId, bridge.botUserId);
			expect(notices.map(({ body }) => body)).toEqual([ROOM_UNBRIDGED_TEXT]);
			for (const userId of [bridge.botUserId, ...ghostIds]) {
				await waitForLeave(guest.user.matrix, room.roomId, userId);
			}
			expect(await guest.user.matrix.fetchMembership(room.roomId, guest.user.matrix.userId)).toBe(
				'join'
			);
		}
		expect(
			(await guest.user.matrix.fetchMessages(oneOnOneRoom.roomId, oneOnOneRoom.ghostUserId)).map(
				({ body }) => body
			)
		).toEqual(['Bonjour']);
		expect(
			platform
				.findBridgeLogLines(bridge.id, 'subscription deleted')
				.filter((line) => line['subscriptionId'] === subscription.id)
				.map((line) => line['result'])
		).toEqual(['done']);
		expect(await readSubscriptionIds(stateFile)).toEqual([]);
		expect(workplace.listSecretNames().filter((secret) => secret.includes(bridge.id))).toEqual([]);
		const values = parse(
			workplace.readSecret(`twake-chat-values-${LEAVING}`)?.['values.yaml'] ?? '',
			{ version: '1.1' }
		) as { synapse: { extraAppServices: unknown; extraEnv: unknown } };
		expect(values.synapse.extraAppServices).toEqual([
			{ name: 'otherService', secretName: 'other-registration' }
		]);
		expect(values.synapse.extraEnv).toEqual([{ name: 'KEPT', value: 'yes' }]);
		expect(workplace.updates.map(({ organizationId }) => organizationId)).toEqual([
			LEAVING,
			LEAVING
		]);
		// The update rendered Synapse without the bridge's registration.
		await waitUntil(
			async () => (await fetchWhoAmIStatus(synapse.url, asToken)) === 401,
			"Synapse's refusal of the bridge's token"
		);
		expect(await platform.databaseExists(name)).toBe(false);
		expect(await platform.roleExists(name)).toBe(false);
		expect((await platform.callApi('GET', `/statements/${thisMonth}`)).body).toEqual({
			month: thisMonth,
			bridges: [
				{
					bridgeId: bridge.id,
					organizationId: LEAVING,
					billedInternalUsers: 1,
					matrixUserIds: [entry.matrixUserId]
				}
			]
		});
		expect((await platform.callApi('GET', `/statements/${nextMonth}`)).body).toEqual({
			month: nextMonth,
			bridges: []
		});
	}, 300_000);

	it('answers a deletion of a deleted bridge with the bridge, and one of an unknown bridge with 404', async () => {
		const { bridge } = leaving;
		const updates = workplace.updates.length;

		const again = await platform.callApi('DELETE', `/bridges/${bridge.id}`);
		const unknown = await platform.callApi('DELETE', '/bridges/0123456789ab');

		expect(again).toMatchObject({ status: 200, body: { id: bridge.id, state: 'deleted' } });
		expect(unknown.status).toBe(404);
		expect(workplace.updates).toHaveLength(updates);
	});

	it("deletes a bridge whose creation stopped before its first start, without starting it or forcing its organization's update", async () => {
		const teams = makeTestTeams(['cyd']);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: TAKEN,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] }
		});
		expect(created).toMatchObject({
			status: 502,
			body: { step: 'registrations', bridge: { state: 'creating' } }
		});
		const { id } = (created.body as { readonly bridge: Bridge }).bridge;
		const name = `teamsconnect_${id}`;
		expect(await platform.databaseExists(name)).toBe(true);
		const updates = workplace.updates.length;

		const deletion = await platform.callApi('DELETE', `/bridges/${id}`);

		expect(deletion).toMatchObject({ status: 200, body: { id, state: 'deleted' } });
		expect(platform.findBridgeStarts(id)).toEqual([]);
		expect(workplace.updates).toHaveLength(updates);
		expect(workplace.readSecret(`twake-chat-values-${TAKEN}`)).toEqual({
			'values.yaml': TAKEN_VALUES
		});
		expect(await platform.databaseExists(name)).toBe(false);
		expect(await platform.roleExists(name)).toBe(false);
	});

	it('tells a person who never linked, in their chat with the bridge bot, that the bridge is removed, though no link or call is left, and has the bot leave the chat', async () => {
		// The simulator of the next bridge starts afresh: the last one played other tenants.
		await rm(stateFile, { force: true });
		const { bridge, entry } = await startPlatformOrganization(
			platform,
			workplace,
			CHATTING,
			synapse,
			'dora'
		);
		const person = await bridge.registerInternalUser(entry);
		const roomId = await bridge.openDirectChat(person.matrix);
		await person.matrix.sendText(roomId, 'help');
		await bridge.waitForAnswer(person.matrix, roomId);
		const starts = platform.findBridgeStarts(bridge.id).length;

		const deletion = await platform.callApi('DELETE', `/bridges/${bridge.id}`);

		expect(deletion).toMatchObject({ status: 200, body: { state: 'deleted' } });
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts + 1);
		await expectToldItsBridgeIsRemoved(bridge, person, roomId);
	}, 300_000);

	it("deletes the bridge of an organization the control plane no longer deploys without starting it again, and ends its links' periods with it", async () => {
		// The simulator of the next bridge starts afresh: the last one played other tenants.
		await rm(stateFile, { force: true });
		const gone = await startPlatformOrganization(platform, workplace, GONE, synapse, 'bea');
		await linkGuest(platform, gone.bridge, gone.entry, gone.teams.partner);
		await hideIssuedTokens(gone.bridge);
		organizations.delete(GONE);
		const updates = workplace.updates.length;
		const starts = platform.findBridgeStarts(gone.bridge.id).length;
		const fetchStatement = async (month: string): Promise<unknown> =>
			(await platform.callApi('GET', `/bridges/${gone.bridge.id}/statements/${month}`)).body;

		const deletion = await platform.callApi('DELETE', `/bridges/${gone.bridge.id}`);

		expect(deletion).toMatchObject({ status: 200, body: { state: 'deleted', running: false } });
		expect(platform.findBridgeStarts(gone.bridge.id)).toHaveLength(starts);
		expect(workplace.updates).toHaveLength(updates);
		expect(workplace.listSecretNames().filter((secret) => secret.includes(gone.bridge.id))).toEqual(
			[]
		);
		expect(await platform.databaseExists(`teamsconnect_${gone.bridge.id}`)).toBe(false);
		expect(await fetchStatement(thisMonth)).toMatchObject({
			billedInternalUsers: 1,
			matrixUserIds: [gone.entry.matrixUserId]
		});
		expect(await fetchStatement(nextMonth)).toMatchObject({
			billedInternalUsers: 0,
			matrixUserIds: []
		});
	}, 300_000);
});
