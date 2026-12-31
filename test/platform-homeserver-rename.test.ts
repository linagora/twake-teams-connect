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
import { forgetWhereHomeserverUrlsCameFrom } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

const PATTERN_SETTING = 'ORGANIZATIONS_HOMESERVER_URL_PATTERN';
// An organization whose bridge is created with the address the pattern gives, as the console
// proposes it, and one whose bridge is created with an address the platform admin typed.
const FOLLOWING = 'org-follows';
const TYPED = 'org-typed';
// The same two cases, for bridges of a build that kept no record of where their address came from.
const EARLIER_FOLLOWING = 'org-earlier-follows';
const EARLIER_TYPED = 'org-earlier-typed';
// An organization whose bridge is created while no pattern is set, with the address the pattern
// gives it later.
const MADE_UNSET = 'org-made-unset';
// An organization with a Synapse, whose bridge has a link when the pattern changes.
const LINKED = 'org-linked';
// A homeserver's path prefix stands for its address: the fake answers under any, so that the
// organization's id the pattern puts in it shows which bridge called.
const TYPED_PREFIX = 'typed-address';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};

interface AnsweredBridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly homeserverUrl: string;
}

describe("a bridge follows its organization's homeserver address when the platform's pattern changes", () => {
	// Two homeservers, as an organization's Service and the one it is renamed to.
	let oldHomeserver: FakeHomeserver;
	let newHomeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let followingId: string | null = null;
	let typedId: string | null = null;

	const fetchBridge = async (bridgeId: string): Promise<AnsweredBridge> =>
		(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as AnsweredBridge;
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
	// How many calls a homeserver got under the path prefix, which only the bridge that was given
	// that address makes.
	const countCalls = (homeserver: FakeHomeserver, prefix: string): number =>
		homeserver.requests.filter(({ path }) => path.startsWith(`/${prefix}/`)).length;
	const waitForCalls = (
		homeserver: FakeHomeserver,
		prefix: string,
		moreThan: number
	): Promise<void> =>
		waitUntil(
			async () => countCalls(homeserver, prefix) > moreThan,
			`the bridge to call its homeserver under /${prefix}/`,
			{ timeoutMs: 60_000 }
		);
	const waitUntilRunning = (bridgeId: string): Promise<void> =>
		waitUntil(async () => (await fetchBridge(bridgeId)).running, 'the bridge to run again', {
			timeoutMs: 60_000
		});

	beforeAll(async () => {
		oldHomeserver = await startFakeHomeserver();
		newHomeserver = await startFakeHomeserver();
		// None of these organizations has a Synapse to load registrations: a bridge runs against a fake
		// homeserver, which is all it needs to be ready.
		workplace = await startFakeWorkplace(
			new Map([
				[FOLLOWING, { chartVersion: CHART_VERSION }],
				[TYPED, { chartVersion: CHART_VERSION }],
				[EARLIER_FOLLOWING, { chartVersion: CHART_VERSION }],
				[EARLIER_TYPED, { chartVersion: CHART_VERSION }],
				[MADE_UNSET, { chartVersion: CHART_VERSION }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { [PATTERN_SETTING]: `${oldHomeserver.url}/{organization}` }
		});
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await oldHomeserver?.close();
		await newHomeserver?.close();
		expect(failures).toEqual([]);
	});

	it('starts each bridge at the address it was created with, the pattern fills in for one and the platform admin typed for the other', async () => {
		followingId = await createBridge(FOLLOWING, `${oldHomeserver.url}/${FOLLOWING}`);
		typedId = await createBridge(TYPED, `${oldHomeserver.url}/${TYPED_PREFIX}`);

		expect(countCalls(oldHomeserver, FOLLOWING)).toBeGreaterThan(0);
		expect(countCalls(oldHomeserver, TYPED_PREFIX)).toBeGreaterThan(0);
		expect(await fetchBridge(followingId)).toMatchObject({
			state: 'running',
			homeserverUrl: `${oldHomeserver.url}/${FOLLOWING}`
		});
	}, 300_000);

	it("reaches the organization's homeserver at the address the new pattern gives from its next start, as the same bridge, and leaves the bridge whose address was typed", async () => {
		if (followingId === null || typedId === null) throw new Error('The bridges were not created');
		const [following, typed] = [followingId, typedId];
		const updates = workplace.updates.length;
		const starts = platform.findBridgeStarts(following).length;
		const callsOnOldAddress = countCalls(oldHomeserver, FOLLOWING);
		const callsOfTypedBridge = countCalls(oldHomeserver, TYPED_PREFIX);

		await platform.restart({ [PATTERN_SETTING]: `${newHomeserver.url}/{organization}` });

		await waitUntilRunning(following);
		await waitUntilRunning(typed);
		await waitForCalls(newHomeserver, FOLLOWING, 0);
		await waitForCalls(oldHomeserver, TYPED_PREFIX, callsOfTypedBridge);
		expect(await fetchBridge(following)).toMatchObject({
			id: following,
			state: 'running',
			homeserverUrl: `${newHomeserver.url}/${FOLLOWING}`
		});
		expect(await fetchBridge(typed)).toMatchObject({
			id: typed,
			state: 'running',
			homeserverUrl: `${oldHomeserver.url}/${TYPED_PREFIX}`
		});
		// The bridge is the one it was: no registration, no update of the organization's Synapse, one
		// start more.
		expect(platform.findBridgeStarts(following)).toHaveLength(starts + 1);
		expect(workplace.updates).toHaveLength(updates);
		expect(await platform.databaseExists(`teamsconnect_${following}`)).toBe(true);
		// The old address is no longer called by the bridge that follows, the new one never by the
		// bridge whose address was typed.
		expect(countCalls(oldHomeserver, FOLLOWING)).toBe(callsOnOldAddress);
		expect(countCalls(newHomeserver, TYPED_PREFIX)).toBe(0);
	}, 300_000);

	it('keeps the address of its last start for each bridge while the pattern is unset', async () => {
		if (followingId === null || typedId === null) throw new Error('The bridges were not created');
		const [following, typed] = [followingId, typedId];

		await platform.restart({ [PATTERN_SETTING]: '' });

		await waitUntilRunning(following);
		await waitUntilRunning(typed);
		expect(await fetchBridge(following)).toMatchObject({
			homeserverUrl: `${newHomeserver.url}/${FOLLOWING}`
		});
		expect(await fetchBridge(typed)).toMatchObject({
			homeserverUrl: `${oldHomeserver.url}/${TYPED_PREFIX}`
		});
	}, 300_000);

	it("follows from the first start at which its address is the pattern's a bridge created while no pattern is set, whose address nothing then tells the origin of", async () => {
		await platform.restart({ [PATTERN_SETTING]: '' });
		const created = await createBridge(MADE_UNSET, `${oldHomeserver.url}/${MADE_UNSET}`);

		await platform.restart({ [PATTERN_SETTING]: `${oldHomeserver.url}/{organization}` });
		await platform.restart({ [PATTERN_SETTING]: `${newHomeserver.url}/{organization}` });

		expect(await fetchBridge(created)).toMatchObject({
			homeserverUrl: `${newHomeserver.url}/${MADE_UNSET}`
		});
	}, 300_000);

	it("follows from the first start at which its address is the pattern's a bridge made before the platform kept where its address came from, and never moves one whose address is not", async () => {
		await platform.restart({ [PATTERN_SETTING]: `${oldHomeserver.url}/{organization}` });
		// A trailing slash does not make another address.
		const following = await createBridge(
			EARLIER_FOLLOWING,
			`${oldHomeserver.url}/${EARLIER_FOLLOWING}/`
		);
		const typed = await createBridge(EARLIER_TYPED, `${oldHomeserver.url}/${TYPED_PREFIX}`);
		await forgetWhereHomeserverUrlsCameFrom(platform.databaseUrl, [
			EARLIER_FOLLOWING,
			EARLIER_TYPED
		]);

		// A rollout that carries the new pattern before any start settled the bridge leaves it as it
		// is, since its address is not the new pattern's.
		await platform.restart({ [PATTERN_SETTING]: `${newHomeserver.url}/{organization}` });
		expect(await fetchBridge(following)).toMatchObject({
			homeserverUrl: `${oldHomeserver.url}/${EARLIER_FOLLOWING}/`
		});
		// A start with the old pattern settles it, and the next with the new pattern moves it.
		await platform.restart({ [PATTERN_SETTING]: `${oldHomeserver.url}/{organization}` });
		await platform.restart({ [PATTERN_SETTING]: `${newHomeserver.url}/{organization}` });

		expect(await fetchBridge(following)).toMatchObject({
			homeserverUrl: `${newHomeserver.url}/${EARLIER_FOLLOWING}`
		});
		expect(await fetchBridge(typed)).toMatchObject({
			homeserverUrl: `${oldHomeserver.url}/${TYPED_PREFIX}`
		});
	}, 300_000);
});

// What the admin API tells of the links of an allowlist's entries (platform-allowlist-links.test.ts).
interface AnsweredAllowlist {
	readonly allowlist: readonly {
		readonly matrixUserId: string;
		readonly tenants: readonly { readonly id: string; readonly link: { readonly state: string } }[];
	}[];
}

describe('a bridge keeps its links when its organization renames its homeserver', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// Two addresses of the one Synapse: where the organization's Service was and where it is renamed to.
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
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { [PATTERN_SETTING]: oldAddress.url }
		});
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
		const { bridge: renamed, entry, teams } = organization;
		bridge = renamed;
		const guest = await linkGuest(platform, renamed, entry, teams.partner);
		const answers = async (): Promise<number> =>
			(await guest.user.matrix.fetchMessages(guest.roomId, renamed.botUserId)).length;
		const answered = await answers();

		// Nothing answers at the old address any more, as at a Service that was renamed.
		await oldAddress.close();
		isOldAddressOpen = false;
		await platform.restart({ [PATTERN_SETTING]: newAddress.url });

		await waitUntil(
			async () => {
				await guest.user.matrix.sendText(guest.roomId, 'help');
				return (await answers()) > answered;
			},
			'the bridge bot to answer through the new address',
			{ timeoutMs: 90_000, intervalMs: 5_000 }
		);
		const bridgeAnswer = await platform.callApi('GET', `/bridges/${renamed.id}`);
		expect(bridgeAnswer.body).toMatchObject({
			id: renamed.id,
			state: 'running',
			homeserverUrl: newAddress.url
		});
		const allowlist = await platform.callApi('GET', `/bridges/${renamed.id}/allowlist`);
		const link = (allowlist.body as AnsweredAllowlist).allowlist
			.find(({ matrixUserId }) => matrixUserId === entry.matrixUserId)
			?.tenants.find(({ id }) => id === teams.partner.id)?.link;
		expect(link).toEqual({ state: 'made', otherAddress: null });
	}, 300_000);
});
