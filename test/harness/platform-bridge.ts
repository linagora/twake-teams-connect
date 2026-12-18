import type { LinkingBridge } from './linking.js';
import { TestMatrixUser } from './matrix-user.js';
import type { RunningPlatform } from './platform.js';
import { SimulatorControl } from './simulator.js';
import type { InternalUser } from './stack.js';
import { SERVER_NAME, type Synapse } from './synapse.js';
import type { AllowlistedUser } from './teams.js';
import { waitForValue, waitUntil } from './wait.js';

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
