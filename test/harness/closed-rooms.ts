import { expect } from 'vitest';

import { TestMatrixUser, type RoomMember } from './matrix-user.js';
import type { Stack } from './stack.js';
import { waitForValue } from './wait.js';

// What the bridge bot says in a portal room that closes because no internal user with a link is left
// in its chat (#17), word for word, in French, the language of a bridge that has no other.
export const ROOM_CLOSED_TEXT =
	'Ce salon n’est plus relié à sa discussion Microsoft Teams : plus aucune personne de Twake Chat n’y participe avec une liaison à Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Les personnes de Teams et le bot de la passerelle le quittent, ainsi que les personnes dont la liaison a pris fin. Pour reprendre cette discussion dans Twake Chat, reliez de nouveau votre compte Teams en envoyant link au bot de la passerelle : elle s’ouvrira dans un nouveau salon.';

// What the bridge bot says in a portal room that closes because Teams removed its last linked
// internal user from the chat, or the user left it (#17), word for word, in French.
export const ROOM_REMOVED_TEXT =
	'Ce salon n’est plus relié à sa discussion Microsoft Teams : plus aucune personne de Twake Chat n’en fait partie dans Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Les personnes de Teams et le bot de la passerelle le quittent ; le salon et son historique restent ici. Pour reprendre cette discussion, demandez à une personne de la discussion Teams de vous y ajouter de nouveau : elle s’ouvrira dans un nouveau salon avec son prochain message. Vous pouvez aussi ouvrir une autre discussion en envoyant chat <email> au bot de la passerelle.';

// The bridge bot, which a closed room's members, gone or not, could not all read as it ends: it
// leaves last, and what it reads then is the room as it left it.
export function actAsBridgeBot(stack: Stack): TestMatrixUser {
	return TestMatrixUser.actingAs(stack.homeserverUrl, stack.appserviceToken, stack.botUserId);
}

// The membership of the user in the room, or null when it holds none.
export function findMembership(members: readonly RoomMember[], userId: string): string | null {
	return members.find((member) => member.userId === userId)?.membership ?? null;
}

// The room's members, as the bridge bot reads them, once the predicate holds of them. The bot reads
// the room live while it is in it, and as it left it afterwards.
export async function waitForMembersAsBot(
	stack: Stack,
	roomId: string,
	isDone: (members: readonly RoomMember[]) => boolean,
	description: string
): Promise<RoomMember[]> {
	const bot = actAsBridgeBot(stack);
	return waitForValue(async () => {
		const members = await bot.fetchMembers(roomId);
		return isDone(members) ? members : null;
	}, description);
}

// A portal room as its closing leaves it: the bridge bot, the ghosts and the internal users whose
// link ended out of it, and the bot's one notice in it, written before any of them left.
export async function expectPortalRoomClosedForNoLink(
	stack: Stack,
	roomId: string,
	gone: readonly string[]
): Promise<void> {
	const members = await waitForMembersAsBot(
		stack,
		roomId,
		(listed) =>
			[stack.botUserId, ...gone].every((userId) => findMembership(listed, userId) === 'leave'),
		'the bridge bot, the ghosts and the user whose link ended out of the room'
	);
	for (const userId of gone) expect(findMembership(members, userId)).toBe('leave');
	const notices = await actAsBridgeBot(stack).fetchNotices(roomId, stack.botUserId);
	expect(notices.map(({ body }) => body)).toEqual([ROOM_CLOSED_TEXT]);
}

// A portal room as its closing leaves it when Teams removed its last linked internal user from the
// chat: the bridge bot and the ghosts out of it, the bot's one notice in it, which says why, and the
// internal user in it still, who keeps the room and its history.
export async function expectPortalRoomClosedForRemoval(
	stack: Stack,
	roomId: string,
	removed: string,
	gone: readonly string[]
): Promise<void> {
	const members = await waitForMembersAsBot(
		stack,
		roomId,
		(listed) =>
			[stack.botUserId, ...gone].every((userId) => findMembership(listed, userId) === 'leave'),
		'the bridge bot and the ghosts out of the room'
	);
	for (const userId of gone) expect(findMembership(members, userId)).toBe('leave');
	expect(findMembership(members, removed)).toBe('join');
	const notices = await actAsBridgeBot(stack).fetchNotices(roomId, stack.botUserId);
	expect(notices.map(({ body }) => body)).toEqual([ROOM_REMOVED_TEXT]);
}
