import { expect } from 'vitest';

import { waitForBotMessage, type LinkingBridge } from './linking.js';
import { waitForLeave, waitForNotices, type JoinedRoom } from './portal-rooms.js';
import type { InternalUser, Stack } from './stack.js';
import type { LinkedGuest } from './subscriptions.js';

// What the bridge bot says once its bridge is removed (#318), word for word, as the suites that
// delete a bridge read it.

// In each internal user's direct chat with the bot, once.
export const BRIDGE_REMOVED_TEXT =
	'La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible, et la passerelle n’agit plus dans Teams en votre nom. Vos salons reliés à des discussions Teams restent ici avec leur historique, mais ce qui s’y écrit n’arrive plus dans Teams. Je quitte cette discussion : je ne répondrai plus à vos commandes.';

export const BRIDGE_REMOVED_NOTICE =
	/^La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible/;

// In each portal room, the last thing the bot says there.
export const ROOM_UNBRIDGED_TEXT =
	'La passerelle entre Twake Chat et Microsoft Teams est supprimée : ce salon n’est plus relié à sa discussion Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Le salon et son historique restent ici ; les personnes de Teams et le bot de la passerelle le quittent.';

// The bridge bot tells the user, in their direct chat with it, that the bridge is removed, once,
// then leaves the chat.
export async function expectToldItsBridgeIsRemoved(
	bridge: LinkingBridge,
	user: InternalUser,
	roomId: string
): Promise<void> {
	await waitForBotMessage(bridge, user, roomId, BRIDGE_REMOVED_NOTICE);
	await waitForLeave(user.matrix, roomId, bridge.botUserId);
	const said = await user.matrix.fetchMessages(roomId, bridge.botUserId);
	expect(said.filter(({ body }) => BRIDGE_REMOVED_NOTICE.test(body ?? ''))).toHaveLength(1);
}

// A portal room as the removal leaves it: the bot and the ghosts out of it, and the bot's one
// notice in it, which it wrote before it left, saying that the room no longer crosses.
export async function expectPortalRoomClosed(
	stack: Stack,
	guest: LinkedGuest,
	room: JoinedRoom,
	ghostIds: readonly string[]
): Promise<void> {
	for (const userId of [stack.botUserId, ...ghostIds]) {
		await waitForLeave(guest.user.matrix, room.roomId, userId);
	}
	const notices = await waitForNotices(stack, guest, room);
	expect(notices.map(({ body }) => body)).toEqual([ROOM_UNBRIDGED_TEXT]);
}
