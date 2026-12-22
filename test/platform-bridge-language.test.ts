import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { CHART_VERSION, hideRegistrationTokens } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-language';
// An organization whose bridge waits for its home tenant, registered nowhere and without a process.
const WAITING_ORGANIZATION = 'org-language-waiting';
// An organization the control plane deploys no Twake Chat for, whose bridge stays `creating`.
const UNDEPLOYED_ORGANIZATION = 'org-undeployed';
// An organization with a Synapse of its own, whose stopped creation the Twake dashboard resumes.
const DASHBOARD_ORGANIZATION = 'org-language-dashboard';
const DASHBOARD_TOKEN = makeToken();
const DASHBOARD_ACTOR = 'dana.dashboard@example.test';
const WAITING = 'waiting for its home tenant';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
const BOT_USER_ID = `@teamsbot:${SERVER_NAME}`;
const UNKNOWN_BRIDGE = '0123456789ab';

// The first line of the bridge bot's help, in each language a test asks it in (#352).
const HELP_TITLES = {
	de: 'Befehle der Teams-Bridge:',
	es: 'Comandos del puente de Teams:',
	fr: 'Commandes de la passerelle Teams :'
};

interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly language: string;
}

interface TraceRecord {
	readonly action: string;
	readonly organizationId: string | null;
	readonly outcome: string;
	readonly author: { readonly kind: string };
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe("a bridge's language on the platform (#352)", () => {
	let synapse: OrganizationSynapse;
	let dashboardSynapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// The running bridge's id, and the person who asks its bridge bot for help, in their room with it.
	let bridgeId = '';
	let alice: TestMatrixUser | null = null;
	let aliceRoomId = '';
	// The bridge that waits for its home tenant, and the one still created.
	let waitingId = '';
	let creatingId = '';

	const request = (organizationId: string, extra: object = {}): object => ({
		organizationId,
		serverName: SERVER_NAME,
		homeserverUrl: synapse.url,
		twakeChatUrl: TWAKE_CHAT_URL,
		...extra
	});
	const putLanguage = (id: string, body: unknown) =>
		platform.callApi('PUT', `/bridges/${id}/language`, body);
	const readBridge = async (id: string): Promise<Bridge> =>
		(await platform.callApi('GET', `/bridges/${id}`)).body as Bridge;
	const getAlice = (): TestMatrixUser => {
		if (alice === null) throw new Error('The creation did not run');
		return alice;
	};
	// The first line of the bridge bot's answer to `help`, asked by Alice unless another person asks
	// in their own room: its next message in the room.
	const askHelp = async (
		asker: TestMatrixUser = getAlice(),
		roomId: string = aliceRoomId
	): Promise<string | null> => {
		const before = (await asker.fetchMessages(roomId, BOT_USER_ID)).length;
		await asker.sendText(roomId, 'help');
		const answer = await waitForValue(
			async () => (await asker.fetchMessages(roomId, BOT_USER_ID))[before] ?? null,
			'the answer of the bridge bot to help'
		);
		return answer.body?.split('\n')[0] ?? null;
	};
	const readTrace = async (): Promise<TraceRecord[]> => {
		const answer = await platform.callApi('GET', '/trace?limit=200');
		expect(answer.status).toBe(200);
		return (answer.body as { records: TraceRecord[] }).records;
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		dashboardSynapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }],
				[DASHBOARD_ORGANIZATION, { chartVersion: CHART_VERSION, synapse: dashboardSynapse }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN }
		});
		platform.logGuard.addCanary(DASHBOARD_TOKEN);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
		// Each restart stopped the bridge's process as a SIGTERM asks, without killing it.
		expect(
			platform
				.findBridgeEnds(bridgeId)
				.filter(({ exitCode, signal }) => exitCode !== 0 || signal !== null)
		).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		await dashboardSynapse?.remove();
		expect(failures).toEqual([]);
	});

	it("creates a bridge in the language its admin chooses on the command line, whose bridge bot answers in it, and shows the language in the bridge's views", async () => {
		const tenants = await platform.writeJsonFile('tenants', TENANTS);

		const printed = await platform.runCli([
			'bridges',
			'create',
			'--organization',
			ORGANIZATION,
			'--server-name',
			SERVER_NAME,
			'--homeserver-url',
			synapse.url,
			'--twake-chat-url',
			TWAKE_CHAT_URL,
			'--tenants',
			tenants,
			'--language',
			'de'
		]);

		const bridge = JSON.parse(printed) as Bridge;
		bridgeId = bridge.id;
		hideRegistrationTokens(platform, workplace, bridge.id);
		expect(bridge).toMatchObject({ state: 'running', running: true, language: 'de' });
		expect(await readBridge(bridge.id)).toMatchObject({ language: 'de' });
		expect((await platform.callApi('GET', '/bridges')).body).toMatchObject({
			bridges: [{ id: bridge.id, language: 'de' }]
		});
		alice = await TestMatrixUser.register(synapse.url, 'alice');
		aliceRoomId = await alice.createDirectChat(BOT_USER_ID);
		await waitUntil(
			async () => (await getAlice().fetchMembership(aliceRoomId, BOT_USER_ID)) === 'join',
			'the bridge bot to join'
		);
		expect(await askHelp()).toBe(HELP_TITLES.de);
	}, 300_000);

	it('creates a bridge in French when no language is chosen, refuses a language of none of the seven, and keeps the language of a bridge that waits for its home tenant', async () => {
		const undeployed = await platform.callApi('POST', '/bridges', {
			...request(UNDEPLOYED_ORGANIZATION),
			tenants: TENANTS
		});
		const refused = await platform.callApi(
			'POST',
			'/bridges',
			request(WAITING_ORGANIZATION, { language: 'pt' })
		);
		const waiting = await platform.callApi(
			'POST',
			'/bridges',
			request(WAITING_ORGANIZATION, { language: 'it' })
		);

		expect(undeployed.status).toBe(502);
		expect(undeployed.body).toMatchObject({ bridge: { state: 'creating', language: 'fr' } });
		creatingId = (undeployed.body as { bridge: Bridge }).bridge.id;
		expect(refused.status).toBe(400);
		expect(refused.body).toMatchObject({ error: 'invalid', issues: [{ path: 'language' }] });
		expect(waiting.status).toBe(201);
		const bridge = waiting.body as Bridge;
		waitingId = bridge.id;
		expect(bridge).toMatchObject({ state: WAITING, running: false, language: 'it' });
		expect(await readBridge(bridge.id)).toMatchObject({ state: WAITING, language: 'it' });
		expect(platform.findBridgeStarts(bridge.id)).toEqual([]);
	});

	it('starts a bridge whose stopped creation the Twake dashboard resumes in the language it asks, whose bridge bot answers in it', async () => {
		workplace.refuseNextUpdate();
		const stopped = await platform.callApi('POST', '/bridges', {
			...request(DASHBOARD_ORGANIZATION, { homeserverUrl: dashboardSynapse.url }),
			tenants: TENANTS
		});
		expect(stopped.status).toBe(502);
		const resumedId = (stopped.body as { bridge: Bridge }).bridge.id;
		hideRegistrationTokens(platform, workplace, resumedId);

		const resumed = await callApplication(
			platform,
			`/dashboard/organizations/${DASHBOARD_ORGANIZATION}/bridge`,
			{
				token: DASHBOARD_TOKEN,
				actor: encodeURIComponent(DASHBOARD_ACTOR),
				method: 'POST',
				body: {
					serverName: SERVER_NAME,
					homeserverUrl: dashboardSynapse.url,
					twakeChatUrl: TWAKE_CHAT_URL,
					language: 'es'
				}
			}
		);

		expect(resumed.status).toBe(202);
		await waitUntil(
			async () => (await readBridge(resumedId)).state === 'running',
			'the bridge that the Twake dashboard resumed to run',
			{ timeoutMs: 180_000 }
		);
		expect(await readBridge(resumedId)).toMatchObject({ running: true, language: 'es' });
		const bob = await TestMatrixUser.register(dashboardSynapse.url, 'bob');
		const bobRoomId = await bob.createDirectChat(BOT_USER_ID);
		await waitUntil(
			async () => (await bob.fetchMembership(bobRoomId, BOT_USER_ID)) === 'join',
			'the bridge bot to join'
		);
		expect(await askHelp(bob, bobRoomId)).toBe(HELP_TITLES.es);
	}, 300_000);

	it('changes the language of a running bridge from the command line, which starts it again with it, and from the API, which starts nothing when the language is the same', async () => {
		const starts = platform.findBridgeStarts(bridgeId).length;

		const printed = await platform.runCli([
			'bridges',
			'set-language',
			bridgeId,
			'--language',
			'es'
		]);

		expect(JSON.parse(printed)).toMatchObject({ id: bridgeId, running: true, language: 'es' });
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts + 1);
		expect(await askHelp()).toBe(HELP_TITLES.es);
		const same = await putLanguage(bridgeId, { language: 'es' });
		expect(same.status).toBe(200);
		expect(same.body).toMatchObject({ language: 'es', running: true });
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts + 1);
		const french = await putLanguage(bridgeId, { language: 'fr' });
		expect(french.status).toBe(200);
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts + 2);
		expect(await askHelp()).toBe(HELP_TITLES.fr);
		expect(await readBridge(bridgeId)).toMatchObject({ language: 'fr', running: true });
	}, 300_000);

	it('refuses a language of none of the seven, a request that is not one, an unknown bridge and one still created, and leaves the running bridge as it is', async () => {
		const starts = platform.findBridgeStarts(bridgeId).length;

		const answers = [
			await putLanguage(bridgeId, { language: 'pt' }),
			await putLanguage(bridgeId, { language: 'FR' }),
			await putLanguage(bridgeId, {}),
			await putLanguage(bridgeId, { language: 'de', tenants: {} }),
			await putLanguage(bridgeId, 'de'),
			await putLanguage(UNKNOWN_BRIDGE, { language: 'de' }),
			await putLanguage(creatingId, { language: 'de' })
		];
		const refusedByCli = await platform.runCliToItsEnd([
			'bridges',
			'set-language',
			bridgeId,
			'--language',
			'pt'
		]);
		const withoutLanguage = await platform.runCliToItsEnd(['bridges', 'set-language', bridgeId]);
		const withoutId = await platform.runCliToItsEnd([
			'bridges',
			'set-language',
			'--language',
			'de'
		]);

		expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400, 404, 409]);
		// A language that is missing or is none of the seven, as they are written, names its path.
		for (const answer of answers.slice(0, 3)) {
			expect(answer.body).toMatchObject({ error: 'invalid', issues: [{ path: 'language' }] });
		}
		expect(refusedByCli.exitCode).toBe(1);
		expect(JSON.parse(refusedByCli.stdout)).toMatchObject({ error: 'invalid' });
		expect(withoutLanguage.exitCode).toBe(1);
		expect(withoutLanguage.stderr.join('\n')).toMatch(/usage: platform bridges list/);
		expect(withoutId.exitCode).toBe(1);
		expect(withoutId.stderr.join('\n')).toMatch(/usage: platform bridges list/);
		expect(await readBridge(bridgeId)).toMatchObject({ language: 'fr', running: true });
		expect(await readBridge(creatingId)).toMatchObject({ language: 'fr', state: 'creating' });
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts);
	});

	it('saves the language of a bridge that waits for its home tenant, and starts nothing', async () => {
		const changed = await putLanguage(waitingId, { language: 'vi' });

		expect(changed.status).toBe(200);
		expect(changed.body).toMatchObject({ state: WAITING, running: false, language: 'vi' });
		expect(await readBridge(waitingId)).toMatchObject({ state: WAITING, language: 'vi' });
		expect(platform.findBridgeStarts(waitingId)).toEqual([]);
	});

	it('records each change of a language in the trace, with what the platform refused', async () => {
		const records = (await readTrace()).filter(({ action }) => action === 'language.set');

		expect(records.map(({ outcome }) => outcome).sort()).toEqual(
			[
				'done',
				'done',
				'done',
				'done',
				'invalid',
				'invalid',
				'invalid',
				'invalid',
				'invalid',
				'invalid',
				'not found',
				'not running'
			].sort()
		);
		const changes = records.filter(
			({ outcome, targets }) =>
				outcome === 'done' && targets.some(({ change }) => change === 'changed')
		);
		expect(changes.map(({ organizationId }) => organizationId)).toEqual([
			WAITING_ORGANIZATION,
			ORGANIZATION,
			ORGANIZATION
		]);
		expect(changes.every(({ author }) => author.kind === 'command-line')).toBe(true);
		expect(changes.map(({ targets }) => targets)).toEqual([
			[{ kind: 'bridge', id: waitingId, change: 'changed' }],
			[{ kind: 'bridge', id: bridgeId, change: 'changed' }],
			[{ kind: 'bridge', id: bridgeId, change: 'changed' }]
		]);
		const unchanged = records.filter(
			({ outcome, targets }) => outcome === 'done' && targets.every(({ change }) => change === null)
		);
		expect(unchanged.map(({ targets }) => targets)).toEqual([
			[{ kind: 'bridge', id: bridgeId, change: null }]
		]);
	});

	it('replaces the language of a bridge still created when a creation asked again names one, and keeps it when the request names none', async () => {
		const asked = { ...request(UNDEPLOYED_ORGANIZATION), tenants: TENANTS };

		const named = await platform.callApi('POST', '/bridges', { ...asked, language: 'es' });
		const unnamed = await platform.callApi('POST', '/bridges', asked);

		for (const answer of [named, unnamed]) {
			expect(answer.status).toBe(502);
			expect(answer.body).toMatchObject({
				bridge: { id: creatingId, state: 'creating', language: 'es' }
			});
		}
		expect(await readBridge(creatingId)).toMatchObject({ state: 'creating', language: 'es' });
	});
});
