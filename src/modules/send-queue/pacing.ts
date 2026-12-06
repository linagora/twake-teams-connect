import { performance } from 'node:perf_hooks';

// Graph's limits on posting a chat message are one a second per chat and per user, and 20 a second
// for the app in a tenant, with "a sustained limit of approximately 83 percent of the listed value"
// over a longer window (Throttling limits, updated 2026-09-17, read 2026-11-13: feasibility study,
// §4.10). Graph does not say how long its windows are: sends keep to the sustained level, evenly
// spaced. A link is one Teams account, so its spacing is Graph's per user.
const CHAT_SPACING_MS = 1_200;
const LINK_SPACING_MS = 1_200;
const TENANT_SPACING_MS = 60;

// A send as Graph counts it: in a chat, by a link's account, for the app in the link's tenant.
export interface PacedSend {
	readonly teamsChatId: string;
	readonly linkId: string;
	readonly tenantId: string;
}

// When each chat, link and tenant last sent, in this process's memory. Each spacing runs from the
// end of the last send, so that Graph never receives two sends closer than that, whatever the time
// each took to reach it.
export interface SendPacer {
	// How long the chat must still wait, in milliseconds, before its next send.
	computeChatWaitMs(teamsChatId: string): number;
	// How long the send must still wait, in milliseconds, for its chat, its link and its tenant.
	computeWaitMs(send: PacedSend): number;
	// Starts the spacings of the send's chat, link and tenant again. It only updates memory, which
	// cannot fail.
	recordSend(send: PacedSend): void;
}

export function makeSendPacer(): SendPacer {
	const chats = makeSpacing(CHAT_SPACING_MS);
	const links = makeSpacing(LINK_SPACING_MS);
	const tenants = makeSpacing(TENANT_SPACING_MS);
	return {
		computeChatWaitMs: (teamsChatId) => chats.computeWaitMs(teamsChatId, performance.now()),
		computeWaitMs: (send) => {
			const now = performance.now();
			return Math.max(
				chats.computeWaitMs(send.teamsChatId, now),
				links.computeWaitMs(send.linkId, now),
				tenants.computeWaitMs(send.tenantId, now)
			);
		},
		recordSend: (send) => {
			const endedAt = performance.now();
			chats.record(send.teamsChatId, endedAt);
			links.record(send.linkId, endedAt);
			tenants.record(send.tenantId, endedAt);
		}
	};
}

interface Spacing {
	computeWaitMs(key: string, now: number): number;
	record(key: string, endedAt: number): void;
}

// The keys stay in the order of their last send, so those whose spacing is over come first and
// leave as soon as another send is recorded.
function makeSpacing(spacingMs: number): Spacing {
	const lastSends = new Map<string, number>();
	return {
		computeWaitMs: (key, now) => {
			const endedAt = lastSends.get(key);
			return endedAt === undefined ? 0 : Math.max(0, endedAt + spacingMs - now);
		},
		record: (key, endedAt) => {
			lastSends.delete(key);
			lastSends.set(key, endedAt);
			for (const [oldKey, oldEndedAt] of lastSends) {
				if (oldEndedAt + spacingMs > endedAt) break;
				lastSends.delete(oldKey);
			}
		}
	};
}
