import { createHash } from 'node:crypto';

import type { TeamsAppTab } from '../../config.js';
import type { ActivityType } from '../../product/activity-types.js';
import type { ActivityNotificationRequest } from '../../product/port.js';
import type { ActivityNotificationKind } from './schema.js';

// A text topic's webUrl "must start with the Microsoft Teams domain" (Send activity feed
// notifications to users in Microsoft Teams, updated 2026-11-26, read 2026-12-15).
const TEAMS_URL = 'https://teams.microsoft.com';

// What an activity notification tells of, a new message or an invitation, its chat, and who wrote
// or invited; and the Teams colleague it goes to and the event, which name its chain.
export interface NotifiedActivity {
	readonly teamsUserId: string;
	readonly eventId: string;
	readonly kind: ActivityNotificationKind;
	readonly roomId: string;
	readonly senderName: string;
}

const TYPE_BY_KIND: Readonly<Record<ActivityNotificationKind, ActivityType>> = {
	message: 'newMessage',
	invitation: 'newInvitation'
};

// The tab prototype's request, trimmed (spec #188): it names who wrote or invited, never what was
// written, and its link opens the Twake Chat tab on the chat. It holds no sentence, since the
// service does not know the language of the Teams colleague: Teams shows them the type's text, from
// the package, in their language. The preview, which no page says Teams translates, is the name
// alone (spec #495).
export function makeActivityNotificationRequest(
	tab: TeamsAppTab,
	{ teamsUserId, eventId, kind, roomId, senderName }: NotifiedActivity
): ActivityNotificationRequest {
	return {
		topic: { source: 'text', value: 'Twake Chat', webUrl: makeTabLink(tab, roomId) },
		activityType: TYPE_BY_KIND[kind],
		previewText: { content: senderName },
		templateParameters: [{ name: 'sender', value: senderName }],
		chainId: makeChainId(teamsUserId, eventId)
	};
}

// "Use the same chainId in subsequent requests to override the previous notification"
// (userTeamwork: sendActivityNotification, updated 2025-11-08, read 2026-12-17). A chain of its own
// for each Teams colleague and event makes an activity notification the service sends again for
// the same event take the place of the first, as one whose outcome it could not keep (#195). Graph
// takes an Int64, here the first bits of a hash, as many as a JSON number carries exactly.
const CHAIN_ID_BITS = 53;

function makeChainId(teamsUserId: string, eventId: string): number {
	const hash = createHash('sha256').update(`${teamsUserId}\n${eventId}`).digest();
	return Number(hash.readBigUInt64BE(0) >> BigInt(64 - CHAIN_ID_BITS));
}

// A deep link to a personal tab names an item of the tab in its context's subEntityId (Deep link
// to an application, updated 2026-07-29, read 2026-12-15), here the room, which the tab opens.
function makeTabLink(tab: TeamsAppTab, roomId: string): string {
	const context = encodeURIComponent(JSON.stringify({ subEntityId: roomId }));
	const app = encodeURIComponent(tab.catalogAppId);
	return `${TEAMS_URL}/l/entity/${app}/${encodeURIComponent(tab.entityId)}?context=${context}`;
}
