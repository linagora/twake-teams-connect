import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { parse } from 'yaml';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { PLATFORM_ACTOR, startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-test';
// An organization whose values name a Teams bridge outside the platform.
const TAKEN_ORGANIZATION = 'org-taken';
const CHART_VERSION = '0.8.26';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
const BOT_USER_ID = `@teamsbot:${SERVER_NAME}`;

// The organization's values name another application service and other settings, which the
// platform keeps.
const ORGANIZATION_VALUES = [
	'synapse:',
	'  extraAppServices:',
	'    - name: otherService',
	'      secretName: other-registration',
	'  extraEnv:',
	'    - name: KEPT',
	'      value: "yes"',
	''
].join('\n');
const TAKEN_VALUES = [
	'synapse:',
	'  extraAppServices:',
	'    - name: twakeTeamsConnect',
	'      secretName: twake-teams-connect-registration-org-taken',
	''
].join('\n');

interface CreatedBridge {
	readonly id: string;
	readonly organizationId: string;
	readonly state: string;
	readonly running: boolean;
}

interface Registration {
	readonly id: string;
	readonly url: string | null;
	readonly as_token: string;
	readonly hs_token: string;
	readonly namespaces: { readonly users: unknown };
}

describe('the platform', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId: string | null = null;
	let botRoomId: string | null = null;
	let alice: TestMatrixUser | null = null;

	const askToCreate = (organizationId: string) =>
		platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: TENANTS
		});
	const readRegistration = (secretName: string): Registration =>
		parse(workplace.readSecret(secretName)?.['registration.yaml'] ?? '') as Registration;

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }],
				[TAKEN_ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]
			])
		);
		workplace.writeSecret(`twake-chat-values-${ORGANIZATION}`, {
			'values.yaml': ORGANIZATION_VALUES
		});
		workplace.writeSecret(`twake-chat-values-${TAKEN_ORGANIZATION}`, {
			'values.yaml': TAKEN_VALUES
		});
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	});

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('answers its admin API with its admin token alone', async () => {
		expect((await platform.callApi('GET', '/bridges', undefined, {})).status).toBe(401);
		const wrong = { authorization: `Bearer ${platform.adminToken.slice(1)}x` };
		expect((await platform.callApi('GET', '/bridges', undefined, wrong)).status).toBe(401);
		expect((await platform.callApi('GET', '/bridges')).status).toBe(200);
	});

	it('refuses a bridge whose organization id cannot name a Secret, and says where', async () => {
		const answer = await askToCreate('Org Test');

		expect(answer.status).toBe(400);
		expect(answer.body).toMatchObject({ error: 'invalid', issues: [{ path: 'organizationId' }] });
	});

	it('answers 503 for the paths of a bridge that does not run', async () => {
		const answer = await fetch(`${platform.internalUrl}/bridges/0123456789ab/_matrix/app/v1/ping`);

		expect(answer.status).toBe(503);
	});

	it("creates an organization's bridge from its command line, registered on the organization's Synapse, whose bridge bot answers", async () => {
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
			tenants
		]);

		const bridge = JSON.parse(printed) as CreatedBridge;
		bridgeId = bridge.id;
		expect(bridge).toMatchObject({ organizationId: ORGANIZATION, state: 'running', running: true });
		const main = readRegistration(`twake-teams-connect-${bridge.id}`);
		const doublePuppet = readRegistration(`twake-teams-connect-${bridge.id}-double-puppet`);
		for (const token of [main.as_token, main.hs_token, doublePuppet.as_token]) {
			platform.logGuard.addCanary(token);
		}
		expect(main.id).toBe('teams-connect');
		expect(main.url).toMatch(new RegExp(`/bridges/${bridge.id}$`));
		expect(doublePuppet.url).toBeNull();
		expect(doublePuppet.namespaces.users).toEqual([{ exclusive: false, regex: '@.*:localhost' }]);
		const values = parse(
			workplace.readSecret(`twake-chat-values-${ORGANIZATION}`)?.['values.yaml'] ?? '',
			{ version: '1.1' }
		) as { synapse: { extraAppServices: unknown; extraEnv: unknown } };
		expect(values.synapse.extraAppServices).toEqual([
			{ name: 'otherService', secretName: 'other-registration' },
			{ name: 'twakeTeamsConnect', secretName: `twake-teams-connect-${bridge.id}` },
			{
				name: 'twakeTeamsConnectDoublePuppet',
				secretName: `twake-teams-connect-${bridge.id}-double-puppet`
			}
		]);
		expect(values.synapse.extraEnv).toEqual([{ name: 'KEPT', value: 'yes' }]);
		expect(workplace.updates).toEqual([
			{
				organizationId: ORGANIZATION,
				bridgeId: bridge.id,
				change: 'register',
				actor: PLATFORM_ACTOR
			}
		]);
		expect(await platform.databaseExists(`teamsconnect_${bridge.id}`)).toBe(true);
		const dump = await platform.dumpDatabase();
		for (const token of [main.as_token, main.hs_token, doublePuppet.as_token]) {
			expect(dump).not.toContain(token);
		}

		alice = await TestMatrixUser.register(synapse.url, 'alice');
		botRoomId = await alice.createDirectChat(BOT_USER_ID);
		const roomId = botRoomId;
		await waitUntil(
			async () => (await alice?.fetchMembership(roomId, BOT_USER_ID)) === 'join',
			'the bridge bot to join'
		);
		await alice.sendText(roomId, 'help');
		const answer = await waitForValue(
			async () => (await alice?.fetchMessages(roomId, BOT_USER_ID))?.[0] ?? null,
			'the answer of the bridge bot'
		);
		expect(answer.body).toMatch(/^Commandes/);
		expect(JSON.parse(await platform.runCli(['bridges', 'list']))).toMatchObject({
			bridges: [{ id: bridge.id, state: 'running', running: true }]
		});
	}, 300_000);

	it('answers that the organization has its bridge already, and changes nothing', async () => {
		const answer = await askToCreate(ORGANIZATION);

		expect(answer.status).toBe(409);
		expect(answer.body).toMatchObject({ error: 'exists', bridge: { state: 'running' } });
		expect(workplace.updates).toHaveLength(1);
		expect(synapse.restarts).toBe(1);
	});

	it('registers nothing for an organization whose values name another Teams bridge, and says why in the words of the control plane', async () => {
		const secretsBefore = workplace.listSecretNames();

		const answer = await askToCreate(TAKEN_ORGANIZATION);

		expect(answer.status).toBe(502);
		expect(answer.body).toMatchObject({
			error: 'failed',
			step: 'registrations',
			reason: `The control plane refused the change: ${TAKEN_ORGANIZATION} already has another Teams bridge`,
			bridge: { state: 'creating', failedStep: 'registrations' }
		});
		expect(workplace.listSecretNames()).toEqual(secretsBefore);
		expect(workplace.readSecret(`twake-chat-values-${TAKEN_ORGANIZATION}`)).toEqual({
			'values.yaml': TAKEN_VALUES
		});
		expect(workplace.updates).toHaveLength(1);
	});

	it('writes nothing for an organization the control plane deploys no Twake Chat for, and says why', async () => {
		const secretsBefore = workplace.listSecretNames();

		const answer = await askToCreate('org-unknown');

		expect(answer.status).toBe(502);
		expect(answer.body).toMatchObject({
			step: 'registrations',
			reason: 'The control plane deploys no Twake Chat for the organization'
		});
		expect(workplace.listSecretNames()).toEqual(secretsBefore);
		expect(workplace.updates).toHaveLength(1);
	});

	it('starts its bridges again when it starts again, whose bridge bot answers again', async () => {
		if (bridgeId === null || botRoomId === null || alice === null) {
			throw new Error('The creation did not run');
		}
		const roomId = botRoomId;
		const user = alice;

		await platform.restart();

		await waitUntil(
			async () =>
				((await platform.callApi('GET', `/bridges/${bridgeId}`)).body as CreatedBridge).running,
			'the bridge to run again',
			{ timeoutMs: 60_000 }
		);
		await waitUntil(
			async () => {
				await user.sendText(roomId, 'help');
				return (await user.fetchMessages(roomId, BOT_USER_ID)).length >= 2;
			},
			'the bridge bot to answer again',
			{ timeoutMs: 60_000, intervalMs: 5_000 }
		);
		expect(synapse.restarts).toBe(1);
	}, 180_000);
});
