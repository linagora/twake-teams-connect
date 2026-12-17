import type { TeamsAppTab } from '../../config.js';
import type { ActivityNotificationRequest } from '../../product/port.js';

// A text topic's webUrl "must start with the Microsoft Teams domain" (Send activity feed
// notifications to users in Microsoft Teams, updated 2026-11-26, read 2026-12-15).
const TEAMS_URL = 'https://teams.microsoft.com';

// What an activity notification tells of a new message: its chat, and who wrote it.
export interface NewMessageNotice {
	readonly roomId: string;
	readonly senderName: string;
}

// The tab prototype's request, trimmed (spec #188): it names who wrote, never what, in French like
// the bridge's notices, and its link opens the Twake Chat tab on the chat.
export function makeNewMessageRequest(
	tab: TeamsAppTab,
	{ roomId, senderName }: NewMessageNotice
): ActivityNotificationRequest {
	return {
		topic: { source: 'text', value: 'Twake Chat', webUrl: makeTabLink(tab, roomId) },
		activityType: 'systemDefault',
		previewText: { content: `Nouveau message de ${senderName}` },
		templateParameters: [
			{ name: 'systemDefaultText', value: `${senderName} vous a écrit dans Twake Chat` }
		]
	};
}

// A deep link to a personal tab names an item of the tab in its context's subEntityId (Deep link
// to an application, updated 2026-07-29, read 2026-12-15), here the room, which the tab opens.
function makeTabLink(tab: TeamsAppTab, roomId: string): string {
	const context = encodeURIComponent(JSON.stringify({ subEntityId: roomId }));
	const app = encodeURIComponent(tab.catalogAppId);
	return `${TEAMS_URL}/l/entity/${app}/${encodeURIComponent(tab.entityId)}?context=${context}`;
}
