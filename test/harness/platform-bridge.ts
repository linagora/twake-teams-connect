import { parse } from 'yaml';

import type { FakeWorkplace } from './fake-workplace.js';
import { linkAccount, type LinkingBridge } from './linking.js';
import { TestMatrixUser } from './matrix-user.js';
import type { RunningPlatform } from './platform.js';
import { SimulatorControl } from './simulator.js';
import type { InternalUser } from './stack.js';
import type { LinkedGuest } from './subscriptions.js';
import { SERVER_NAME, type Synapse } from './synapse.js';
import {
	makeTestTeams,
	toAllowlistSetting,
	toTenantSetting,
	type AllowlistedUser,
	type TestTeams,
	type TestTenant
} from './teams.js';
import { waitForValue, waitUntil } from './wait.js';

// The chart version at which the fake control plane deploys each organization's Twake Chat.
export const CHART_VERSION = '0.8.26';

// A bridge the platform runs, as the linking helpers drive it. Its simulator is the one of its
// last process, since a change of its settings starts it again on other ports, with what the
// simulator held as it stopped when the platform's bridges keep a simulator state file.
export interface PlatformBridge extends LinkingBridge {
	readonly id: string;
	// Registers the Matrix account of an entry on the organization's Synapse.
	registerInternalUser(entry: AllowlistedUser): Promise<InternalUser>;
}

export function makePlatformBridge(
	platform: RunningPlatform,
	synapse: Synapse,
	bridgeId: string
): PlatformBridge {
	const botUserId = `@teamsbot:${SERVER_NAME}`;
	return {
		id: bridgeId,
		logGuard: platform.logGuard,
		botUserId,
		get simulator(): SimulatorControl {
			const start = platform.findBridgeStarts(bridgeId).at(-1);
			if (start === undefined) throw new Error('The bridge has not started');
			return new SimulatorControl(`http://127.0.0.1:${start.simulatorPort}`);
		},
		registerInternalUser: async (entry) => ({
			matrix: await TestMatrixUser.registerAs(synapse.url, entry.localpart),
			entry
		}),
		openDirectChat: async (user) => {
			const roomId = await user.createDirectChat(botUserId);
			await waitUntil(
				async () => (await user.fetchMembership(roomId, botUserId)) === 'join',
				'the bridge bot to join'
			);
			return roomId;
		},
		waitForAnswer: (user, roomId) =>
			waitForValue(
				async () => (await user.fetchMessages(roomId, botUserId))[0] ?? null,
				'the answer of the bridge bot'
			)
	};
}

// Creates the organization's bridge on the platform, with the teams' home and partner tenants. The
// bridge reaches the Synapse at the address given, its own or a proxy's in front of it.
export async function createPlatformBridge(
	platform: RunningPlatform,
	organizationId: string,
	synapse: Synapse,
	teams: TestTeams,
	homeserverUrl: string = synapse.url
): Promise<PlatformBridge> {
	const created = await platform.callApi('POST', '/bridges', {
		organizationId,
		serverName: SERVER_NAME,
		homeserverUrl,
		twakeChatUrl: teams.twakeChatUrl,
		tenants: { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] }
	});
	if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
	return makePlatformBridge(platform, synapse, (created.body as { id: string }).id);
}

// Makes the tokens of the bridge's two registrations canaries, once the platform wrote them: a
// log line holding one fails the test.
export function hideRegistrationTokens(
	platform: RunningPlatform,
	workplace: FakeWorkplace,
	bridgeId: string
): void {
	for (const secretName of [
		`twake-teams-connect-${bridgeId}`,
		`twake-teams-connect-${bridgeId}-double-puppet`
	]) {
		const registration = parse(workplace.readSecret(secretName)?.['registration.yaml'] ?? '') as {
			readonly as_token?: unknown;
			readonly hs_token?: unknown;
		};
		for (const token of [registration.as_token, registration.hs_token]) {
			if (typeof token !== 'string') throw new Error(`The Secret ${secretName} holds no tokens`);
			platform.logGuard.addCanary(token);
		}
	}
}

// An organization of Twake Workplace, with its own Synapse, its bridge on the platform, and its
// internal user.
export interface PlatformOrganization {
	readonly teams: TestTeams;
	readonly entry: AllowlistedUser;
	readonly bridge: PlatformBridge;
}

// Creates the organization's bridge, whose registrations' tokens become canaries, with one
// internal user on its allowlist, of the given name.
export async function startPlatformOrganization(
	platform: RunningPlatform,
	workplace: FakeWorkplace,
	organizationId: string,
	synapse: Synapse,
	name: string,
	homeserverUrl: string = synapse.url
): Promise<PlatformOrganization> {
	const teams = makeTestTeams([name]);
	const entry = teams.allowlist[0];
	if (entry === undefined) throw new Error('No allowlist entry');
	const bridge = await createPlatformBridge(
		platform,
		organizationId,
		synapse,
		teams,
		homeserverUrl
	);
	hideRegistrationTokens(platform, workplace, bridge.id);
	const changed = await platform.callApi('PUT', `/bridges/${bridge.id}/allowlist`, [
		toAllowlistSetting(entry)
	]);
	if (changed.status !== 200) throw new Error(`The allowlist's change answered ${changed.status}`);
	return { teams, entry, bridge };
}

// Links the entry's guest account in the tenant, which the internal user adds to Teams first, once
// the link's first catch-up read its chats: only notifications bring what a test writes there next.
export async function linkGuest(
	platform: RunningPlatform,
	bridge: PlatformBridge,
	entry: AllowlistedUser,
	tenant: TestTenant
): Promise<LinkedGuest> {
	const countCatchUps = (): number =>
		platform
			.findBridgeLogLines(bridge.id, 'catch-up read')
			.filter((line) => line['reason'] === 'linking').length;
	const before = countCatchUps();
	const user = await bridge.registerInternalUser(entry);
	const teamsUserId = await bridge.simulator.addUser(tenant.id, entry.email, 'Guest');
	const roomId = await linkAccount(bridge, user, tenant.name);
	await waitUntil(async () => countCatchUps() > before, "the catch-up of the link's chats");
	return { user, teamsUserId, roomId };
}
