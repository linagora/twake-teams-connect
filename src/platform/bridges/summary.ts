import type { Language } from '../../i18n/languages.js';
import { fetchLinkCount } from './links.js';
import type { BridgeProcesses } from './processes.js';
import { computeBridgeState, type BridgeViewState } from './states.js';
import type { BridgeRow } from './store.js';

// What the platform tells of each bridge in a list: never its secrets.
export interface BridgeSummary {
	readonly id: string;
	readonly organizationId: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	// The bridge's language, which its bridge bot and its portal rooms' topics follow.
	readonly language: Language;
	// Whether a platform admin left the bridge its file URLs.
	readonly fileUrlsEnabled: boolean;
	readonly state: BridgeViewState;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly exitsInRow: number;
	// Its links, broken ones included, or null when its process does not run or does not tell.
	readonly links: number | null;
	readonly createdAt: string;
	readonly deletedAt: string | null;
}

export async function summarizeBridge(
	processes: BridgeProcesses,
	bridge: BridgeRow
): Promise<BridgeSummary> {
	const status = processes.getStatus(bridge.id);
	return {
		id: bridge.id,
		organizationId: bridge.organizationId,
		serverName: bridge.serverName,
		homeserverUrl: bridge.homeserverUrl,
		twakeChatUrl: bridge.twakeChatUrl,
		language: bridge.language,
		fileUrlsEnabled: bridge.fileUrlsEnabled,
		state: computeBridgeState(bridge.state, status),
		failedStep: bridge.failedStep,
		running: status.running,
		exitsInRow: status.exitsInRow,
		links: await fetchLinkCount(processes.find(bridge.id)),
		createdAt: new Date(bridge.createdAt).toISOString(),
		deletedAt: bridge.deletedAt === null ? null : new Date(bridge.deletedAt).toISOString()
	};
}
