import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeTwakeChat, type FakeTwakeChat } from './harness/fake-twake-chat.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startHomeserverProxy, type HomeserverProxy } from './harness/homeserver-proxy.js';
import { UNKNOWN_COMMAND_ANSWERS } from './harness/languages.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { CHART_VERSION, hideRegistrationTokens } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-person-language';
const BOT_USER_ID = `@teamsbot:${SERVER_NAME}`;
const TENANTS = {
	home: {
		id: '11111111-2222-4333-8444-555555555555',
		name: 'Contoso',
		emailDomains: ['contoso.test']
	},
	partners: []
};

describe("the bridges the platform runs and the people's languages (#352)", () => {
	let synapse: OrganizationSynapse;
	let twakeChat: FakeTwakeChat;
	let proxy: HomeserverProxy;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		// The organization's homeserver, as the bridge reaches it: its well-known names the Twake Chat
		// server.
		twakeChat = await startFakeTwakeChat(synapse.url);
		proxy = await startHomeserverProxy(synapse.url);
		proxy.setTwakeServer(twakeChat.url);
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	}, 300_000);

	afterEach(() => {
		// The sessions the bridge bot opened join the canaries before the platform's logs are checked.
		for (const token of twakeChat.receivedTokens) platform.logGuard.addCanary(token);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await proxy?.close();
		await twakeChat?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("has the bridge it runs ask the organization's Twake Chat server for each person's language, and write to them in it", async () => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: proxy.url,
			twakeChatUrl: 'https://chat.example.org',
			tenants: TENANTS
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { id: string }).id;
		hideRegistrationTokens(platform, workplace, bridgeId);
		const hans = await TestMatrixUser.register(synapse.url, 'hans');
		twakeChat.setLanguage(hans.userId, 'de');
		const roomId = await hans.createDirectChat(BOT_USER_ID);
		await waitUntil(
			async () => (await hans.fetchMembership(roomId, BOT_USER_ID)) === 'join',
			'the bridge bot to join'
		);

		await hans.sendText(roomId, 'hilfe');
		const answer = await waitForValue(
			async () => (await hans.fetchMessages(roomId, BOT_USER_ID))[0] ?? null,
			'the answer of the bridge bot'
		);

		expect(answer.body).toBe(UNKNOWN_COMMAND_ANSWERS.de);
		expect(twakeChat.asks.map(({ about, signedInAs }) => ({ about, signedInAs }))).toEqual([
			{ about: hans.userId, signedInAs: BOT_USER_ID }
		]);
	}, 300_000);
});
