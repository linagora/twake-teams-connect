import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startHomeserverProxy, type HomeserverProxy } from './harness/homeserver-proxy.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	linkGuest,
	startPlatformOrganization,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { readFollowsPattern } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

const PATTERN_SETTING = 'ORGANIZATIONS_HOMESERVER_URL_PATTERN';
const WAITING = 'waiting for its home tenant';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const UNKNOWN_BRIDGE = '0123456789ab';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
// Each organization has the one bridge a test changes the address of: this one is set to another
// address, this one is asked to follow the pattern again, this one is set to the pattern's own
// address, this one is typed at the address that the pattern then gives, this one is set to a
// homeserver that does not know it, and this one waits for its home tenant.
const MOVED = 'org-url-moved';
const FOLLOWING = 'org-url-follows';
const EQUAL = 'org-url-equal';
const SETTLED = 'org-url-settled';
const STRAYED = 'org-url-strayed';
const WAITING_ORGANIZATION = 'org-url-waiting';
// An organization the control plane deploys no Twake Chat for, whose bridge stays `creating`.
const UNDEPLOYED_ORGANIZATION = 'org-url-undeployed';
// An organization with a Synapse, whose bridge has a link when its address changes.
const LINKED = 'org-url-linked';

interface AnsweredBridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly homeserverUrl: string;
}

interface TraceRecord {
	readonly action: string;
	readonly organizationId: string | null;
	readonly outcome: string;
	readonly step?: string;
	readonly reason?: string;
	readonly author: { readonly kind: string };
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe("a platform admin changes a bridge's homeserver address (#430)", () => {
	// Three homeservers, as an organization's Service and where it is moved to, and one that answers
	// as a homeserver and is not the organization's.
	let first: FakeHomeserver;
	let second: FakeHomeserver;
	let stranger: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let movedId = '';
	let followingId = '';
	let equalId = '';
	let settledId = '';
	let creatingId = '';

	const fetchBridge = async (bridgeId: string): Promise<AnsweredBridge> =>
		(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as AnsweredBridge;
	const putAddress = (bridgeId: string, body: unknown) =>
		platform.callApi('PUT', `/bridges/${bridgeId}/homeserver-url`, body);
	const createBridge = async (organizationId: string, homeserverUrl: string): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: TENANTS
		});
		expect(answer.status).toBe(201);
		const { id } = answer.body as { id: string };
		hideRegistrationTokens(platform, workplace, id);
		return id;
	};
	// How many calls the bridge made to a homeserver under the path prefix, which stands for the
	// address it was given: the platform's check of an address carries no credential, and is none.
	const countBridgeCalls = (homeserver: FakeHomeserver, prefix: string): number =>
		homeserver.requests.filter(
			({ path, authorization }) => authorization !== null && path.startsWith(`/${prefix}/`)
		).length;
	const waitUntilRunning = (bridgeId: string): Promise<void> =>
		waitUntil(async () => (await fetchBridge(bridgeId)).running, 'the bridge to run again', {
			timeoutMs: 60_000
		});
	const readTrace = async (): Promise<TraceRecord[]> => {
		const answer = await platform.callApi('GET', '/trace?limit=200');
		expect(answer.status).toBe(200);
		return (answer.body as { records: TraceRecord[] }).records.filter(
			({ action }) => action === 'homeserver-url.set'
		);
	};

	beforeAll(async () => {
		first = await startFakeHomeserver();
		second = await startFakeHomeserver();
		stranger = await startFakeHomeserver();
		stranger.answerWith('refuses the bridge');
		// None of these organizations has a Synapse to load registrations: a bridge runs against a fake
		// homeserver, which is all it needs to be ready.
		workplace = await startFakeWorkplace(
			new Map(
				[MOVED, FOLLOWING, EQUAL, SETTLED, STRAYED, WAITING_ORGANIZATION].map((organization) => [
					organization,
					{ chartVersion: CHART_VERSION }
				])
			)
		);
		// A start that is not ready in time ends the change that asked for it, which a bridge whose
		// homeserver does not know it never gets: the wait is shorter than the harness's.
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				[PATTERN_SETTING]: `${first.url}/{organization}`,
				PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS: '60'
			}
		});
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await first?.close();
		await second?.close();
		await stranger?.close();
		expect(failures).toEqual([]);
	});

	it('sets another address from the command line, which starts the bridge again at it as the same bridge, and calls the old address no more', async () => {
		movedId = await createBridge(MOVED, `${first.url}/moved-start`);
		const starts = platform.findBridgeStarts(movedId).length;
		const updates = workplace.updates.length;

		const printed = await platform.runCli([
			'bridges',
			'set-homeserver-url',
			movedId,
			'--homeserver-url',
			`${second.url}/moved-to`
		]);

		expect(JSON.parse(printed)).toMatchObject({
			id: movedId,
			state: 'running',
			running: true,
			homeserverUrl: `${second.url}/moved-to`
		});
		expect(await fetchBridge(movedId)).toMatchObject({ homeserverUrl: `${second.url}/moved-to` });
		expect(platform.findBridgeStarts(movedId)).toHaveLength(starts + 1);
		expect(countBridgeCalls(second, 'moved-to')).toBeGreaterThan(0);
		// The bridge is the one it was: no registration, no update of the organization's Synapse.
		expect(workplace.updates).toHaveLength(updates);
		expect(await platform.databaseExists(`teamsconnect_${movedId}`)).toBe(true);
		// The address a platform admin set is theirs: the pattern does not move it.
		expect(await readFollowsPattern(platform.databaseUrl, movedId)).toBe(false);
		const callsOnOldAddress = countBridgeCalls(first, 'moved-start');
		await waitUntil(
			async () => Promise.resolve(countBridgeCalls(second, 'moved-to') > 1),
			'the bridge to call its new homeserver again'
		);
		expect(countBridgeCalls(first, 'moved-start')).toBe(callsOnOldAddress);
	}, 300_000);

	it('starts nothing again for the address the bridge has already, with or without a trailing slash', async () => {
		const starts = platform.findBridgeStarts(movedId).length;

		const same = await putAddress(movedId, { homeserverUrl: `${second.url}/moved-to` });
		const slashed = await putAddress(movedId, { homeserverUrl: `${second.url}/moved-to/` });

		expect(same.status).toBe(200);
		expect(slashed.status).toBe(200);
		expect(slashed.body).toMatchObject({ homeserverUrl: `${second.url}/moved-to`, running: true });
		expect(platform.findBridgeStarts(movedId)).toHaveLength(starts);
	});

	it('has a bridge follow the pattern again from the command line, at the address the pattern gives, and starts nothing again for a bridge that follows already', async () => {
		followingId = await createBridge(FOLLOWING, `${first.url}/follows-start`);
		expect(await readFollowsPattern(platform.databaseUrl, followingId)).toBe(false);
		const starts = platform.findBridgeStarts(followingId).length;

		const printed = await platform.runCli(['bridges', 'follow-homeserver-pattern', followingId]);

		expect(JSON.parse(printed)).toMatchObject({
			id: followingId,
			state: 'running',
			running: true,
			homeserverUrl: `${first.url}/${FOLLOWING}`
		});
		expect(platform.findBridgeStarts(followingId)).toHaveLength(starts + 1);
		expect(countBridgeCalls(first, FOLLOWING)).toBeGreaterThan(0);
		expect(await readFollowsPattern(platform.databaseUrl, followingId)).toBe(true);
		const again = await putAddress(followingId, { followPattern: true });
		expect(again.status).toBe(200);
		expect(platform.findBridgeStarts(followingId)).toHaveLength(starts + 1);
	}, 300_000);

	it("takes an address that is the pattern's, as the platform admin types it, for the pattern's", async () => {
		equalId = await createBridge(EQUAL, `${first.url}/equal-start`);

		const answer = await putAddress(equalId, { homeserverUrl: `${first.url}/${EQUAL}/` });

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({ running: true, homeserverUrl: `${first.url}/${EQUAL}/` });
		expect(await readFollowsPattern(platform.databaseUrl, equalId)).toBe(true);
	}, 300_000);

	it("moves the bridges that follow with the pattern from the platform's next start, and leaves the one whose address was set", async () => {
		// The address of this bridge becomes the pattern's with the next one.
		settledId = await createBridge(SETTLED, `${second.url}/${SETTLED}`);
		expect(await readFollowsPattern(platform.databaseUrl, settledId)).toBe(false);

		await platform.restart({ [PATTERN_SETTING]: `${second.url}/{organization}` });

		for (const bridgeId of [movedId, followingId, equalId, settledId]) {
			await waitUntilRunning(bridgeId);
		}
		expect(await fetchBridge(followingId)).toMatchObject({
			homeserverUrl: `${second.url}/${FOLLOWING}`
		});
		expect(await fetchBridge(equalId)).toMatchObject({ homeserverUrl: `${second.url}/${EQUAL}` });
		expect(await fetchBridge(movedId)).toMatchObject({ homeserverUrl: `${second.url}/moved-to` });
		expect(await readFollowsPattern(platform.databaseUrl, settledId)).toBe(false);
	}, 300_000);

	it('saves that a bridge follows the pattern when its address is the one the pattern gives, and starts nothing again', async () => {
		const starts = platform.findBridgeStarts(settledId).length;

		const answer = await platform.runCliToItsEnd([
			'bridges',
			'follow-homeserver-pattern',
			settledId
		]);

		expect(answer.exitCode).toBe(0);
		expect(JSON.parse(answer.stdout)).toMatchObject({
			id: settledId,
			running: true,
			homeserverUrl: `${second.url}/${SETTLED}`
		});
		expect(await readFollowsPattern(platform.databaseUrl, settledId)).toBe(true);
		expect(platform.findBridgeStarts(settledId)).toHaveLength(starts);
	});

	it('refuses a request that is not an address or the pattern, an unknown bridge and one still created, and leaves the bridges as they are', async () => {
		const undeployed = await platform.callApi('POST', '/bridges', {
			organizationId: UNDEPLOYED_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: `${first.url}/undeployed`,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: TENANTS
		});
		expect(undeployed.status).toBe(502);
		creatingId = (undeployed.body as { bridge: AnsweredBridge }).bridge.id;
		const starts = platform.findBridgeStarts(movedId).length;
		const address = `${first.url}/refused`;

		const misspelled = [
			await putAddress(movedId, { homeserverUrl: 'ftp://homeserver.example.org' }),
			await putAddress(movedId, { homeserverUrl: 'homeserver' }),
			await putAddress(movedId, { homeserverUrl: 42 })
		];
		const unclear = [
			await putAddress(movedId, { followPattern: false }),
			await putAddress(movedId, { followPattern: 'yes' })
		];
		const none = [
			await putAddress(movedId, {}),
			await putAddress(movedId, { homeserverUrl: address, followPattern: true }),
			await putAddress(movedId, { homeserverUrl: address, language: 'fr' }),
			await putAddress(movedId, address)
		];
		const unknown = await putAddress(UNKNOWN_BRIDGE, { homeserverUrl: address });
		const created = await putAddress(creatingId, { homeserverUrl: address });
		const refusedByCli = await platform.runCliToItsEnd([
			'bridges',
			'set-homeserver-url',
			movedId,
			'--homeserver-url',
			'ftp://homeserver.example.org'
		]);
		const usages = [
			await platform.runCliToItsEnd(['bridges', 'set-homeserver-url', movedId]),
			await platform.runCliToItsEnd(['bridges', 'set-homeserver-url', '--homeserver-url', address]),
			await platform.runCliToItsEnd(['bridges', 'follow-homeserver-pattern']),
			await platform.runCliToItsEnd(['bridges', 'follow-homeserver-pattern', movedId, '--now'])
		];

		for (const answer of misspelled) {
			expect(answer.status).toBe(400);
			expect(answer.body).toMatchObject({ error: 'invalid', issues: [{ path: 'homeserverUrl' }] });
		}
		for (const answer of unclear) {
			expect(answer.status).toBe(400);
			expect(answer.body).toMatchObject({ error: 'invalid', issues: [{ path: 'followPattern' }] });
		}
		for (const answer of none) {
			expect(answer.status).toBe(400);
			expect(answer.body).toMatchObject({ error: 'invalid' });
		}
		expect(unknown.status).toBe(404);
		expect(created.status).toBe(409);
		expect(created.body).toMatchObject({ error: 'not running', bridge: { state: 'creating' } });
		expect(refusedByCli.exitCode).toBe(1);
		expect(JSON.parse(refusedByCli.stdout)).toMatchObject({ error: 'invalid' });
		for (const usage of usages) {
			expect(usage.exitCode).toBe(1);
			expect(usage.stderr.join('\n')).toMatch(/usage: platform bridges list/);
		}
		expect(await fetchBridge(movedId)).toMatchObject({ homeserverUrl: `${second.url}/moved-to` });
		expect(await fetchBridge(creatingId)).toMatchObject({
			state: 'creating',
			homeserverUrl: `${first.url}/undeployed`
		});
		expect(platform.findBridgeStarts(movedId)).toHaveLength(starts);
	}, 300_000);

	it.each([
		{
			answer: 'does not answer',
			prepare: async (): Promise<string> => {
				const gone = await startFakeHomeserver();
				const { url } = gone;
				await gone.close();
				return url;
			},
			reason: 'The homeserver did not answer (ECONNREFUSED)'
		},
		{
			answer: 'answers an error',
			prepare: (): Promise<string> => {
				second.answerWith({ status: 503 });
				return Promise.resolve(second.url);
			},
			reason: 'The homeserver answered 503 to its list of versions'
		},
		{
			answer: 'is no homeserver',
			prepare: (): Promise<string> => {
				second.answerWith('not a homeserver');
				return Promise.resolve(second.url);
			},
			reason: "The homeserver's answer to its list of versions is not one"
		}
	])(
		'refuses an address whose homeserver $answer, with its reason, before the bridge stops, and leaves the bridge as it is',
		async ({ prepare, reason }) => {
			const starts = platform.findBridgeStarts(movedId).length;
			const homeserverUrl = await prepare();

			const refused = await putAddress(movedId, { homeserverUrl: `${homeserverUrl}/refused` });

			second.answerWith('versions');
			expect(refused.status).toBe(502);
			expect(refused.body).toMatchObject({
				error: 'failed',
				step: 'homeserver',
				reason,
				bridge: { id: movedId, running: true, homeserverUrl: `${second.url}/moved-to` }
			});
			expect(await fetchBridge(movedId)).toMatchObject({
				running: true,
				homeserverUrl: `${second.url}/moved-to`
			});
			expect(platform.findBridgeStarts(movedId)).toHaveLength(starts);
		},
		300_000
	);

	it('saves the address of a bridge that waits for its home tenant and starts nothing, then starts the bridge at it once it has its home tenant', async () => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: WAITING_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: `${first.url}/waiting-start`,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		expect(created.status).toBe(201);
		const { id } = created.body as { id: string };

		const changed = await putAddress(id, { homeserverUrl: `${second.url}/waiting-to` });

		expect(changed.status).toBe(200);
		expect(changed.body).toMatchObject({
			state: WAITING,
			running: false,
			homeserverUrl: `${second.url}/waiting-to`
		});
		expect(platform.findBridgeStarts(id)).toEqual([]);
		const tenants = await platform.callApi('PUT', `/bridges/${id}/tenants`, TENANTS);
		expect(tenants.status).toBe(200);
		hideRegistrationTokens(platform, workplace, id);
		expect(await fetchBridge(id)).toMatchObject({
			state: 'running',
			running: true,
			homeserverUrl: `${second.url}/waiting-to`
		});
		expect(countBridgeCalls(second, 'waiting-to')).toBeGreaterThan(0);
		expect(countBridgeCalls(first, 'waiting-start')).toBe(0);
	}, 300_000);

	it('saves an address of a homeserver that does not know the bridge, whose start then ends not ready, and starts the bridge again at the address it is set back to', async () => {
		const strayedId = await createBridge(STRAYED, `${first.url}/strayed-start`);

		const lost = await putAddress(strayedId, { homeserverUrl: `${stranger.url}/strayed-to` });

		expect(lost.status).toBe(502);
		expect(lost.body).toMatchObject({
			error: 'failed',
			step: 'restart',
			reason: 'The bridge was not ready in time',
			bridge: { id: strayedId, homeserverUrl: `${stranger.url}/strayed-to` }
		});
		expect(await fetchBridge(strayedId)).toMatchObject({
			homeserverUrl: `${stranger.url}/strayed-to`
		});
		expect(countBridgeCalls(stranger, 'strayed-to')).toBeGreaterThan(0);

		const back = await platform.runCli([
			'bridges',
			'set-homeserver-url',
			strayedId,
			'--homeserver-url',
			`${first.url}/strayed-start`
		]);

		expect(JSON.parse(back)).toMatchObject({
			id: strayedId,
			running: true,
			homeserverUrl: `${first.url}/strayed-start`
		});
	}, 300_000);

	it('records each change in the trace as the command line made it, with what the platform refused', async () => {
		const records = await readTrace();

		// Nine requests that are none, and the one the command line sent with an address that is none.
		const outcomes = records.map(({ outcome }) => outcome);
		expect(outcomes.filter((outcome) => outcome === 'invalid')).toHaveLength(10);
		expect(outcomes.filter((outcome) => outcome === 'not found')).toHaveLength(1);
		expect(outcomes.filter((outcome) => outcome === 'not running')).toHaveLength(1);
		expect(records.every(({ author }) => author.kind === 'command-line')).toBe(true);
		const failures = records
			.filter(({ outcome }) => outcome === 'failed')
			.map(({ step, reason }) => ({ step, reason }));
		expect(failures).toEqual(
			expect.arrayContaining([
				{
					step: 'homeserver',
					reason: 'The homeserver did not answer (ECONNREFUSED)'
				},
				{
					step: 'homeserver',
					reason: 'The homeserver answered 503 to its list of versions'
				},
				{
					step: 'homeserver',
					reason: "The homeserver's answer to its list of versions is not one"
				},
				{ step: 'restart', reason: 'The bridge was not ready in time' }
			])
		);
		// The first change of the moved bridge changed it: the bridge alone, since an address is no
		// target of its own.
		const changes = records.filter(
			({ outcome, organizationId, targets }) =>
				outcome === 'done' &&
				organizationId === MOVED &&
				targets.some(({ change }) => change === 'changed')
		);
		expect(changes.map(({ targets }) => targets)).toEqual([
			[{ kind: 'bridge', id: movedId, change: 'changed' }]
		]);
		// The two requests for the address it has changed nothing, and say so.
		const unchanged = records.filter(
			({ outcome, organizationId, targets }) =>
				outcome === 'done' &&
				organizationId === MOVED &&
				targets.every(({ change }) => change === null)
		);
		expect(unchanged).toHaveLength(2);
		expect(unchanged.every(({ targets }) => targets[0]?.id === movedId)).toBe(true);
	});
});

// What the admin API tells of the links of an allowlist's entries (platform-allowlist-links.test.ts).
interface AnsweredAllowlist {
	readonly allowlist: readonly {
		readonly matrixUserId: string;
		readonly tenants: readonly { readonly id: string; readonly link: { readonly state: string } }[];
	}[];
}

describe('a bridge keeps its links when a platform admin changes its homeserver address (#430)', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// Two addresses of the one Synapse: where the organization's Service was and where it is moved to.
	let oldAddress: HomeserverProxy;
	let newAddress: HomeserverProxy;
	let isOldAddressOpen = true;
	let bridge: PlatformBridge | null = null;

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[LINKED, { chartVersion: CHART_VERSION, synapse }]])
		);
		oldAddress = await startHomeserverProxy(synapse.url);
		newAddress = await startHomeserverProxy(synapse.url);
		// The platform has no pattern, so that the bridge's address is the platform admin's.
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	}, 300_000);

	afterEach(async () => {
		if (bridge !== null) await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		if (isOldAddressOpen) await oldAddress?.close();
		await newAddress?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("reaches the organization's Synapse at the new address, whose bridge bot answers, with the link made at the old one", async () => {
		const organization = await startPlatformOrganization(
			platform,
			workplace,
			LINKED,
			synapse,
			'ana',
			oldAddress.url
		);
		const { bridge: linked, entry, teams } = organization;
		bridge = linked;
		const guest = await linkGuest(platform, linked, entry, teams.partner);
		const answers = async (): Promise<number> =>
			(await guest.user.matrix.fetchMessages(guest.roomId, linked.botUserId)).length;
		const answered = await answers();

		// Nothing answers at the old address any more, as at a Service that was renamed.
		await oldAddress.close();
		isOldAddressOpen = false;
		const printed = await platform.runCli([
			'bridges',
			'set-homeserver-url',
			linked.id,
			'--homeserver-url',
			newAddress.url
		]);

		expect(JSON.parse(printed)).toMatchObject({
			id: linked.id,
			state: 'running',
			running: true,
			homeserverUrl: newAddress.url
		});
		await waitUntil(
			async () => {
				await guest.user.matrix.sendText(guest.roomId, 'help');
				return (await answers()) > answered;
			},
			'the bridge bot to answer through the new address',
			{ timeoutMs: 90_000, intervalMs: 5_000 }
		);
		const allowlist = await platform.callApi('GET', `/bridges/${linked.id}/allowlist`);
		const link = (allowlist.body as AnsweredAllowlist).allowlist
			.find(({ matrixUserId }) => matrixUserId === entry.matrixUserId)
			?.tenants.find(({ id }) => id === teams.partner.id)?.link;
		expect(link).toEqual({ state: 'made', otherAddress: null });
	}, 300_000);

	it('refuses to follow a pattern the platform has not, and leaves the bridge at its address', async () => {
		if (bridge === null) throw new Error('The bridge was not created');
		const starts = platform.findBridgeStarts(bridge.id).length;

		const refused = await platform.runCliToItsEnd([
			'bridges',
			'follow-homeserver-pattern',
			bridge.id
		]);

		expect(refused.exitCode).toBe(1);
		expect(JSON.parse(refused.stdout)).toMatchObject({
			error: 'invalid',
			issues: [{ path: 'followPattern' }]
		});
		const answer = await platform.callApi('GET', `/bridges/${bridge.id}`);
		expect(answer.body).toMatchObject({ running: true, homeserverUrl: newAddress.url });
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts);
	});
});
