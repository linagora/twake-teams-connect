import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { hideIssuedTokens, LINK_BROKEN_NOTICE, waitForBotMessage } from './harness/linking.js';
import {
	CHART_VERSION,
	createPlatformBridge,
	hideRegistrationTokens,
	linkGuest,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { withOnlyLinkColumnsReadable } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import {
	makeTestTeams,
	toAllowlistSetting,
	toTenantSetting,
	type AllowlistedUser,
	type TestTenant
} from './harness/teams.js';
import { waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-links';
// An organization the control plane deploys no Twake Chat for, whose bridge stays `creating`.
const UNDEPLOYED_ORGANIZATION = 'org-undeployed';
// Each exit in a row doubles the pause before the bridge starts again, from one second: after the
// fifth it lasts sixteen, which a read comes well within, however loaded the machine.
const EXITS_IN_A_ROW = 5;

// What the admin API answers, as the tests read it.
interface AnsweredLink {
	readonly state: string;
	readonly otherAddress?: string | null;
	readonly brokenAt?: string;
}

interface AnsweredEntry {
	readonly matrixUserId: string;
	readonly email: string;
	readonly tenants: readonly {
		readonly id: string;
		readonly name: string;
		readonly link: AnsweredLink;
	}[];
}

interface AnsweredAllowlist {
	readonly allowlist: readonly AnsweredEntry[];
}

const teams = makeTestTeams(['ana', 'ben', 'cleo']);
const [ana, benInBoth, cleo] = teams.allowlist as [
	AllowlistedUser,
	AllowlistedUser,
	AllowlistedUser
];
// Ana and Cleo may link in both tenants, Ben in the partner tenant alone.
const ben = { ...benInBoth, tenants: [teams.partner] };
// Cleo's entry names the home tenant twice, as an admin who types the names by hand may.
const ALLOWLIST_SETTING = [
	toAllowlistSetting(ana),
	toAllowlistSetting(ben),
	{
		...toAllowlistSetting(cleo),
		tenants: [teams.home.name, teams.home.name.toUpperCase(), teams.partner.name]
	}
];

const MADE: AnsweredLink = { state: 'made', otherAddress: null };
const NOT_MADE: AnsweredLink = { state: 'not made' };

// An entry as the admin API tells it: each tenant the entry names, once, with the state of the
// link there, not made unless the test says otherwise.
function toExpectedEntry(
	user: AllowlistedUser,
	links: ReadonlyMap<TestTenant, AnsweredLink> = new Map()
): AnsweredEntry {
	return {
		matrixUserId: user.matrixUserId,
		email: user.email,
		tenants: user.tenants.map((tenant) => ({
			id: tenant.id,
			name: tenant.name,
			link: links.get(tenant) ?? NOT_MADE
		}))
	};
}

// The state of the internal user's link in the tenant, as the admin API's answer tells it.
function findAnswerLink(
	body: unknown,
	user: AllowlistedUser,
	tenant: TestTenant
): AnsweredLink | null {
	const entry = (body as AnsweredAllowlist).allowlist.find(
		({ matrixUserId }) => matrixUserId === user.matrixUserId
	);
	return entry?.tenants.find(({ id }) => id === tenant.id)?.link ?? null;
}

describe("the platform's read of the links of an allowlist's entries", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;

	const fetchAllowlist = (bridgeId: string = bridge.id) =>
		platform.callApi('GET', `/bridges/${bridgeId}/allowlist`);
	// Whether the bridge's process runs and how many times in a row it exited, as the admin API says.
	const fetchProcessStatus = async (): Promise<{ running: boolean; exitsInRow: number }> => {
		const answer = await platform.callApi('GET', `/bridges/${bridge.id}`);
		const { running, exitsInRow } = answer.body as { running: boolean; exitsInRow: number };
		return { running, exitsInRow };
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		bridge = await createPlatformBridge(platform, ORGANIZATION, synapse, teams);
		hideRegistrationTokens(platform, workplace, bridge.id);
		const changed = await platform.callApi(
			'PUT',
			`/bridges/${bridge.id}/allowlist`,
			ALLOWLIST_SETTING
		);
		if (changed.status !== 200)
			throw new Error(`The allowlist's change answered ${changed.status}`);
	}, 300_000);

	afterEach(async () => {
		// A process that was killed took with it the simulator that issued the tokens.
		const isKilled = platform.findBridgeEnds(bridge.id).some(({ signal }) => signal === 'SIGKILL');
		if (!isKilled) await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('tells, for each tenant an entry names, whether the link is made or not made, and holds no token', async () => {
		await linkGuest(platform, bridge, ana, teams.partner);
		await hideIssuedTokens(bridge);

		const answer = await fetchAllowlist();

		expect(answer.status).toBe(200);
		expect(answer.body).toEqual({
			allowlist: [
				toExpectedEntry(ana, new Map([[teams.partner, MADE]])),
				toExpectedEntry(ben),
				toExpectedEntry(cleo)
			]
		});
		const text = JSON.stringify(answer.body);
		for (const canary of platform.logGuard.canaries) expect(text).not.toContain(canary);
	}, 300_000);

	it('tells since when a link is broken', async () => {
		const guest = await linkGuest(platform, bridge, ben, teams.partner);
		const colleagueId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		// The link breaks once the bridge needs its refused refresh token, for a message.
		const before = new Date();
		await bridge.simulator.revokeRefreshTokens(guest.teamsUserId);
		const chat = await bridge.simulator.createChat('oneOnOne', [colleagueId, guest.teamsUserId]);
		await bridge.simulator.postMessage(chat.id, colleagueId, '<p>meanwhile</p>');
		await waitForBotMessage(bridge, guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		const after = new Date();
		await hideIssuedTokens(bridge);

		const answer = await fetchAllowlist();

		expect(answer.status).toBe(200);
		const link = findAnswerLink(answer.body, ben, teams.partner);
		expect(link).toEqual({ state: 'broken', brokenAt: expect.any(String) });
		const brokenAt = new Date(link?.brokenAt ?? '');
		expect(brokenAt.toISOString()).toBe(link?.brokenAt);
		expect(brokenAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
		expect(brokenAt.getTime()).toBeLessThanOrEqual(after.getTime());
		expect(answer.body).toEqual({
			allowlist: [
				toExpectedEntry(ana, new Map([[teams.partner, MADE]])),
				toExpectedEntry(
					ben,
					new Map([[teams.partner, { state: 'broken', brokenAt: brokenAt.toISOString() }]])
				),
				toExpectedEntry(cleo)
			]
		});
	}, 300_000);

	it("tells the address of a link's account once the entry names another, for as long as it does", async () => {
		const changeEmail = async (email: string): Promise<void> => {
			const [, ...others] = ALLOWLIST_SETTING;
			const changed = await platform.callApi('PUT', `/bridges/${bridge.id}/allowlist`, [
				toAllowlistSetting({ ...ana, email }),
				...others
			]);
			expect(changed.status).toBe(200);
		};

		await changeEmail(`new.${ana.email}`);

		const changed = await fetchAllowlist();
		expect(findAnswerLink(changed.body, ana, teams.partner)).toEqual({
			state: 'made',
			otherAddress: ana.email
		});
		expect(findAnswerLink(changed.body, ana, teams.home)).toEqual(NOT_MADE);

		await changeEmail(ana.email);

		const restored = await fetchAllowlist();
		expect(findAnswerLink(restored.body, ana, teams.partner)).toEqual(MADE);
	}, 300_000);

	it('answers an empty list for a bridge whose creation did not end, whose database has no table yet', async () => {
		const undeployed = await platform.callApi('POST', '/bridges', {
			organizationId: UNDEPLOYED_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] }
		});
		expect(undeployed.status).toBe(502);
		const creatingId = (undeployed.body as { bridge: { id: string } }).bridge.id;

		expect(await fetchAllowlist(creatingId)).toEqual({ status: 200, body: { allowlist: [] } });
	});

	it('shows the same on the command line, whose usage names the command', async () => {
		const answer = await fetchAllowlist();

		const shown = await platform.runCli(['bridges', 'allowlist', bridge.id]);
		const withMore = await platform.runCliToItsEnd(['bridges', 'allowlist', bridge.id, 'more']);

		expect(JSON.parse(shown)).toEqual(answer.body);
		expect(withMore.exitCode).toBe(1);
		expect(withMore.stderr.join('\n')).toContain('platform bridges allowlist <bridge id>');
	});

	it('refuses a bridge it does not know, and a call without the admin token', async () => {
		expect(await fetchAllowlist('0123456789ab')).toEqual({
			status: 404,
			body: { error: 'not found' }
		});
		expect(await platform.callApi('GET', `/bridges/${bridge.id}/allowlist`, undefined, {})).toEqual(
			{ status: 401, body: { error: 'unauthorized' } }
		);
	});

	it("answers from the bridge's database alone, which lets it read nothing but the links' states, while the bridge has no process, as after it crashed", async () => {
		const known = await fetchAllowlist();
		await hideIssuedTokens(bridge);
		for (let exits = 1; exits <= EXITS_IN_A_ROW; exits += 1) {
			const starts = platform.findBridgeStarts(bridge.id);
			const pid = starts.at(-1)?.pid ?? null;
			if (pid === null) throw new Error('The bridge has no process');
			process.kill(pid, 'SIGKILL');
			if (exits < EXITS_IN_A_ROW) {
				await waitUntil(
					async () => platform.findBridgeStarts(bridge.id).length > starts.length,
					'the bridge to start again',
					{ timeoutMs: 60_000 }
				);
			}
		}
		await waitUntil(
			async () => !(await fetchProcessStatus()).running,
			'the bridge to have no process'
		);

		const answer = await withOnlyLinkColumnsReadable(
			inject('postgresAdminUrl'),
			`teamsconnect_${bridge.id}`,
			['matrix_user_id', 'tenant_id', 'broken_at', 'account_email'],
			fetchAllowlist
		);

		expect(answer).toEqual(known);
		expect(await fetchProcessStatus()).toEqual({ running: false, exitsInRow: EXITS_IN_A_ROW });
	}, 180_000);
});
