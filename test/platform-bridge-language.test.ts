import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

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
const WAITING = 'waiting for its home tenant';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
const BOT_USER_ID = `@teamsbot:${SERVER_NAME}`;

// The first line of the bridge bot's help, in German (#352).
const GERMAN_HELP_TITLE = 'Befehle der Teams-Bridge:';

interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly language: string;
}

describe("a bridge's language on the platform (#352)", () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	const request = (organizationId: string, extra: object = {}): object => ({
		organizationId,
		serverName: SERVER_NAME,
		homeserverUrl: synapse.url,
		twakeChatUrl: TWAKE_CHAT_URL,
		...extra
	});
	const readBridge = async (id: string): Promise<Bridge> =>
		(await platform.callApi('GET', `/bridges/${id}`)).body as Bridge;

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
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
		hideRegistrationTokens(platform, workplace, bridge.id);
		expect(bridge).toMatchObject({ state: 'running', running: true, language: 'de' });
		expect(await readBridge(bridge.id)).toMatchObject({ language: 'de' });
		expect((await platform.callApi('GET', '/bridges')).body).toMatchObject({
			bridges: [{ id: bridge.id, language: 'de' }]
		});
		const alice = await TestMatrixUser.register(synapse.url, 'alice');
		const roomId = await alice.createDirectChat(BOT_USER_ID);
		await waitUntil(
			async () => (await alice.fetchMembership(roomId, BOT_USER_ID)) === 'join',
			'the bridge bot to join'
		);
		await alice.sendText(roomId, 'help');
		const answer = await waitForValue(
			async () => (await alice.fetchMessages(roomId, BOT_USER_ID))[0] ?? null,
			'the answer of the bridge bot to help'
		);
		expect(answer.body?.split('\n')[0]).toBe(GERMAN_HELP_TITLE);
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
		expect(refused.status).toBe(400);
		expect(refused.body).toMatchObject({ error: 'invalid', issues: [{ path: 'language' }] });
		expect(waiting.status).toBe(201);
		const bridge = waiting.body as Bridge;
		expect(bridge).toMatchObject({ state: WAITING, running: false, language: 'it' });
		expect(await readBridge(bridge.id)).toMatchObject({ state: WAITING, language: 'it' });
		expect(platform.findBridgeStarts(bridge.id)).toEqual([]);
	});
});
