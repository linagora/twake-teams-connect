import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { joinPortalRoom, waitForContents, type JoinedRoom } from './harness/portal-rooms.js';
import { readSealedSecrets, writeSealedSecrets, type SealedSecrets } from './harness/postgres.js';
import type { ServiceEnv } from './harness/service-process.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitUntil } from './harness/wait.js';

const ORGANIZATION = 'org-key';
const WAITING_ORGANIZATION = 'org-key-waiting';
const NONE_LEFT = 'the previous key seals no bridge any more';

describe("the change of the key that seals the bridges' secrets", () => {
	const stateFile = join(tmpdir(), `simulator-${makeToken().slice(0, 8)}.json`);
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;
	// A bridge that waits for its home tenant: its secrets are sealed, and no process runs.
	let waitingBridgeId: string;
	let guest: LinkedGuest;
	let room: JoinedRoom;
	let chatId: string;
	let colleagueId: string;
	let newKey: string;

	const makeKey = (): string => platform.logGuard.addCanary(randomBytes(32).toString('base64'));
	// Starts the platform again with these settings, and waits until the running bridge started with it.
	const restart = async (settings?: ServiceEnv): Promise<void> => {
		const countStarted = (): number =>
			platform.findBridgeLogLines(bridge.id, 'bridge started').length;
		const before = countStarted();
		await platform.restart(settings);
		await waitUntil(async () => countStarted() > before, 'the bridge to start again', {
			timeoutMs: 120_000
		});
	};
	// How many times the platform sealed the secrets of each of the two bridges again so far.
	const countSealedAgain = (): readonly number[] =>
		[bridge.id, waitingBridgeId].map(
			(id) => platform.findBridgeLogLines(id, "bridge's secrets sealed under the new key").length
		);
	const readKeyIds = async (): Promise<ReadonlySet<string>> =>
		new Set((await readSealedSecrets(platform.databaseUrl)).map(({ keyId }) => keyId));
	// A message from Teams, then one from Twake Chat, cross with the link made before the change.
	const crossBothWays = async (expectedFromTeams: number): Promise<void> => {
		const fromTeams = platform.logGuard.makeCanary();
		await bridge.simulator.postMessage(chatId, colleagueId, `<p>${fromTeams}</p>`);
		const received = await waitForContents(guest, room, expectedFromTeams);
		expect(received.map(({ content }) => content['body'])).toContain(fromTeams);
		const fromTwakeChat = platform.logGuard.makeCanary();
		await guest.user.matrix.sendText(room.roomId, fromTwakeChat);
		await waitUntil(
			async () =>
				(await bridge.simulator.listMessages(chatId)).some(
					({ fromId, body }) => fromId === guest.teamsUserId && body.content.includes(fromTwakeChat)
				),
			"the internal user's message in Teams"
		);
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map(
				[ORGANIZATION, WAITING_ORGANIZATION].map((id) => [
					id,
					{ chartVersion: CHART_VERSION, synapse }
				])
			)
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			// The simulator keeps the accounts, the chats and the tokens across the restarts, as
			// Microsoft would keep them.
			bridgeSettings: { BRIDGE_SIMULATOR_STATE_FILE: stateFile }
		});
		const organization = await startPlatformOrganization(
			platform,
			workplace,
			ORGANIZATION,
			synapse,
			'ana'
		);
		const { teams } = organization;
		bridge = organization.bridge;
		const waiting = await platform.callApi('POST', '/bridges', {
			organizationId: WAITING_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl
		});
		expect(waiting.status).toBe(201);
		waitingBridgeId = (waiting.body as { id: string }).id;
		guest = await linkGuest(platform, bridge, organization.entry, teams.partner);
		colleagueId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		chatId = (await bridge.simulator.createChat('oneOnOne', [colleagueId, guest.teamsUserId])).id;
		await bridge.simulator.postMessage(chatId, colleagueId, '<p>First</p>');
		room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		newKey = makeKey();
	}, 300_000);

	afterEach(async () => {
		await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		await rm(stateFile, { force: true });
		expect(failures).toEqual([]);
	});

	it("seals every bridge's secrets under the new key and keeps the links, then does without the previous key", async () => {
		const [keyIdBefore] = await readKeyIds();

		await restart({
			PLATFORM_SECRET_KEY: newKey,
			PLATFORM_PREVIOUS_SECRET_KEY: platform.secretKey
		});

		expect(countSealedAgain()).toEqual([1, 1]);
		expect(platform.findLogLines(NONE_LEFT)).toHaveLength(1);
		const keyIds = await readKeyIds();
		expect(keyIds.size).toBe(1);
		expect(keyIds).not.toContain(keyIdBefore);
		await crossBothWays(2);

		await restart({ PLATFORM_PREVIOUS_SECRET_KEY: '' });

		expect(countSealedAgain()).toEqual([1, 1]);
		await crossBothWays(3);
	}, 300_000);

	it('goes on at its next start with the bridges that a stop left under the previous key, and seals the others no second time', async () => {
		const sealedBefore = await readSealedSecrets(platform.databaseUrl);
		const left = sealedBefore.find(({ id }) => id === waitingBridgeId) as SealedSecrets;
		await restart({
			PLATFORM_SECRET_KEY: makeKey(),
			PLATFORM_PREVIOUS_SECRET_KEY: newKey
		});
		expect(countSealedAgain()).toEqual([2, 2]);
		// As a platform stopped between the two bridges leaves its database.
		await writeSealedSecrets(platform.databaseUrl, left);

		await restart();

		expect(countSealedAgain()).toEqual([2, 3]);
		expect((await readKeyIds()).size).toBe(1);
		await crossBothWays(4);
	}, 300_000);
});
