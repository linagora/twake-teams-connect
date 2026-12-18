import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { askBot, hideIssuedTokens, linkAccount, waitForBotMessage } from './harness/linking.js';
import { makePlatformBridge, type PlatformBridge } from './harness/platform-bridge.js';
import { startPlatform, type ApiAnswer, type RunningPlatform } from './harness/platform.js';
import type { InternalUser } from './harness/stack.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import {
	makeTestTeams,
	toAllowlistSetting,
	type AllowlistedUser,
	type TestTenant
} from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-directory';
// An organization the control plane deploys no Twake Chat for, whose bridge stays `creating`.
const UNDEPLOYED_ORGANIZATION = 'org-undeployed';
const CHART_VERSION = '0.8.26';
const TWAKE_CHAT_URL = 'https://chat.example.org';
// Spec #234: a change of the allowlist or the tenants applies within a minute.
const CHANGE_DEADLINE_MS = 60_000;
const RESTART_TIMEOUT_MS = 180_000;

const teams = makeTestTeams(['ana', 'ben', 'cleo']);
const [anaEntry, benEntry, cleoUser] = teams.allowlist as [
	AllowlistedUser,
	AllowlistedUser,
	AllowlistedUser
];
// An entry that names the partner tenant alone.
const cleoEntry = { ...cleoUser, tenants: [teams.partner] };
const toTenantSetting = (tenant: TestTenant, name = tenant.name, id = tenant.id): object => ({
	id,
	name,
	emailDomains: [tenant.emailDomain]
});
const TENANTS = { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] };
const RENAMED_PARTNER = 'Fabrikam SA';
// The home tenant declared again under its name with another id, as after a mistyped id.
const HOME_AGAIN = toTenantSetting(teams.home, teams.home.name, randomUUID());

interface LinkedUser {
	readonly user: InternalUser;
	readonly teamsUserId: string;
	readonly roomId: string;
}

describe("a bridge's tenants and allowlist on the platform", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;
	let ana: LinkedUser | null = null;

	const put = (setting: 'tenants' | 'allowlist', value: unknown) =>
		platform.callApi('PUT', `/bridges/${bridge.id}/${setting}`, value);
	// A change the platform takes, which answers within the spec's minute.
	const change = async (answer: () => Promise<ApiAnswer | string>): Promise<unknown> => {
		const sent = Date.now();
		const answered = await answer();
		expect(Date.now() - sent).toBeLessThan(CHANGE_DEADLINE_MS);
		if (typeof answered === 'string') return JSON.parse(answered) as unknown;
		expect(answered.status).toBe(200);
		return answered.body;
	};
	// Links the entry's guest account in the partner tenant, which the internal user adds to Teams
	// first.
	const linkPartnerGuest = async (entry: AllowlistedUser): Promise<LinkedUser> => {
		const user = await bridge.registerInternalUser(entry);
		const teamsUserId = await bridge.simulator.addUser(teams.partner.id, entry.email, 'Guest');
		const roomId = await linkAccount(bridge, user, teams.partner.name);
		return { user, teamsUserId, roomId };
	};
	const fetchSubscriptions = async (teamsUserId: string) =>
		(await bridge.simulator.listSubscriptions()).filter(({ userId }) => userId === teamsUserId);
	const linkedAna = (): LinkedUser => {
		if (ana === null) throw new Error('Ana did not link');
		return ana;
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		workplace.writeSecret(`twake-chat-values-${ORGANIZATION}`, { 'values.yaml': 'synapse: {}\n' });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			bridgeSettings: {
				BRIDGE_SIMULATOR_STATE_FILE: join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`)
			}
		});
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: TENANTS
		});
		expect(created.status).toBe(201);
		bridge = makePlatformBridge(platform, synapse, (created.body as { id: string }).id);
	}, 300_000);

	afterEach(async () => {
		await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
		// Each restart stopped the bridge's process as a SIGTERM asks, without killing it.
		expect(
			platform
				.findBridgeEnds(bridge.id)
				.filter(({ exitCode, signal }) => exitCode !== 0 || signal !== null)
		).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('refuses what the bridge would refuse, an account of another server, an unknown bridge and one still created, and leaves the running bridge as it is', async () => {
		const starts = platform.findBridgeStarts(bridge.id).length;
		const undeclared = [{ ...toAllowlistSetting(anaEntry), tenants: ['Northwind'] }];
		const file = await platform.writeJsonFile('allowlist', undeclared);
		const undeployed = await platform.callApi('POST', '/bridges', {
			organizationId: UNDEPLOYED_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: TENANTS
		});
		const creatingId = (undeployed.body as { bridge: { id: string } }).bridge.id;

		const answers = [
			await put('tenants', {
				...TENANTS,
				partners: [toTenantSetting(teams.partner, teams.partner.name, teams.home.id)]
			}),
			await put('allowlist', undeclared),
			await put('allowlist', [
				{ ...toAllowlistSetting(anaEntry), matrixUserId: '@ana:elsewhere.example' }
			]),
			await platform.callApi('PUT', '/bridges/0123456789ab/allowlist', []),
			await platform.callApi('PUT', `/bridges/${creatingId}/allowlist`, [])
		];
		const refusedByCli = await platform.runCliToItsEnd([
			'bridges',
			'set-allowlist',
			bridge.id,
			'--allowlist',
			file
		]);
		const withoutId = await platform.runCliToItsEnd([
			'bridges',
			'set-allowlist',
			'--allowlist',
			file
		]);

		expect(undeployed.status).toBe(502);
		expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 404, 409]);
		expect(answers.slice(0, 3).map(({ body }) => body)).toEqual([
			{ error: 'invalid', issues: [{ path: '', message: 'Two tenants with the same id' }] },
			{ error: 'invalid', issues: [{ path: '0.tenants', message: 'Names an undeclared tenant' }] },
			{
				error: 'invalid',
				issues: [{ path: '0.matrixUserId', message: "Not an account of the organization's server" }]
			}
		]);
		expect(refusedByCli.exitCode).toBe(1);
		expect(JSON.parse(refusedByCli.stdout)).toMatchObject({ error: 'invalid' });
		expect(withoutId.exitCode).toBe(1);
		expect(withoutId.stderr.join('\n')).toMatch(/usage: platform bridges list/);
		const answer = await platform.callApi('GET', `/bridges/${bridge.id}`);
		expect(answer.body).toMatchObject({ running: true, tenants: TENANTS, allowlist: [] });
		const list = (await platform.callApi('GET', '/bridges')).body as { bridges: object[] };
		expect(list.bridges.filter((listed) => 'allowlist' in listed || 'tenants' in listed)).toEqual(
			[]
		);
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts);
	});

	it(
		"adds internal users from the command line, who link at once, without the organization's Synapse starting again",
		async () => {
			const restarts = synapse.restarts;
			const updates = workplace.updates.length;
			const starts = platform.findBridgeStarts(bridge.id).length;
			const allowlist = [anaEntry, benEntry].map(toAllowlistSetting);
			const file = await platform.writeJsonFile('allowlist', allowlist);

			const changed = await change(() =>
				platform.runCli(['bridges', 'set-allowlist', bridge.id, '--allowlist', file])
			);

			expect(changed).toMatchObject({ running: true, allowlist });
			expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts + 1);
			ana = await linkPartnerGuest(anaEntry);
			expect(await askBot(bridge, ana.user, ana.roomId, 'status')).toContain(': active');
			expect(synapse.restarts).toBe(restarts);
			expect(workplace.updates).toHaveLength(updates);
			expect(JSON.parse(await platform.runCli(['bridges', 'show', bridge.id]))).toMatchObject({
				tenants: TENANTS,
				allowlist
			});
			// The same allowlist again changes nothing, and starts nothing again.
			expect(await change(() => put('allowlist', allowlist))).toMatchObject({ allowlist });
			expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts + 1);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'ends the links of an internal user removed from the allowlist, whose subscriptions Graph no longer holds, and the bridge bot tells them',
		async () => {
			const ben = await linkPartnerGuest(benEntry);
			expect(await fetchSubscriptions(ben.teamsUserId)).toHaveLength(1);

			await change(() => put('allowlist', [anaEntry, cleoEntry].map(toAllowlistSetting)));

			await waitForBotMessage(
				bridge,
				ben.user,
				ben.roomId,
				/^La liste d’autorisation de la passerelle ne permet plus votre liaison avec Fabrikam :/
			);
			expect(await fetchSubscriptions(ben.teamsUserId)).toEqual([]);
			expect(await askBot(bridge, ben.user, ben.roomId, 'status')).toMatch(
				/^Votre compte n’est pas sur la liste d’autorisation/
			);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'keeps the links with a renamed tenant, whose new name the allowlist takes, and a name declared again with another id, from the command line',
		async () => {
			const linked = linkedAna();
			const file = await platform.writeJsonFile('tenants', {
				home: HOME_AGAIN,
				partners: [toTenantSetting(teams.partner, RENAMED_PARTNER)]
			});

			const changed = await change(() =>
				platform.runCli(['bridges', 'set-tenants', bridge.id, '--tenants', file])
			);

			expect(changed).toMatchObject({
				running: true,
				allowlist: [
					{ ...toAllowlistSetting(anaEntry), tenants: [teams.home.name, RENAMED_PARTNER] },
					{ ...toAllowlistSetting(cleoEntry), tenants: [RENAMED_PARTNER] }
				]
			});
			expect(await askBot(bridge, linked.user, linked.roomId, 'status')).toContain(
				`• ${RENAMED_PARTNER} : active`
			);
			expect(await fetchSubscriptions(linked.teamsUserId)).toHaveLength(1);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		"ends the links with a tenant removed from the bridge's tenants, which the allowlist no longer names, and the bridge bot tells their users",
		async () => {
			const linked = linkedAna();

			const changed = await change(() => put('tenants', { home: HOME_AGAIN, partners: [] }));

			// Cleo's entry named the removed tenant alone.
			expect(changed).toMatchObject({
				running: true,
				allowlist: [{ ...toAllowlistSetting(anaEntry), tenants: [teams.home.name] }]
			});
			await waitForBotMessage(
				bridge,
				linked.user,
				linked.roomId,
				/^La liste d’autorisation de la passerelle ne permet plus votre liaison avec un tenant retiré de la passerelle :/
			);
			await waitForValue(
				async () => ((await fetchSubscriptions(linked.teamsUserId)).length === 0 ? true : null),
				'the end of the subscription'
			);
			expect(await askBot(bridge, linked.user, linked.roomId, 'status')).toBe(
				`État de vos liaisons :\n• ${teams.home.name} : aucune`
			);
		},
		RESTART_TIMEOUT_MS
	);
});
