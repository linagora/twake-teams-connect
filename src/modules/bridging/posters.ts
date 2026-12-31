import type { HomeserverGateway, Poster } from '../../homeserver/gateway.js';
import type { TeamsUser } from '../../product/port.js';
import type { GhostDirectory } from './ghosts.js';
import type { LinkRow } from './member-links.js';
import { isHeldByBot, type PortalRoom } from './portal-room.js';

// Who stands for a Teams user in a portal room: their own Matrix account, in their name (#7), when
// they are a linked internal user, and their ghost otherwise.
export function makePosterOfUser(
	ghosts: GhostDirectory,
	teamsUserId: string,
	link: LinkRow | null
): Poster {
	return link === null
		? { kind: 'ghost', userId: ghosts.makeGhostUserId(teamsUserId) }
		: { kind: 'internalUser', userId: link.matrixUserId };
}

// Who edits or redacts an event, as its sender tells: the Matrix account of the link when it sent
// the event, in their name (#7), whether the bridge posted it from Teams or the internal user wrote
// it in Twake Chat (#428), and a ghost as itself. A message posted before its writer linked stays
// their ghost's. Null for any other sender, an account the bridge has no right to act as, such as the
// internal user of a link that ended.
export function makePosterOfSender(
	sender: string,
	link: LinkRow | null,
	gateway: Pick<HomeserverGateway, 'isBridgeUser'>
): Poster | null {
	if (link !== null && sender === link.matrixUserId)
		return { kind: 'internalUser', userId: sender };
	return gateway.isBridgeUser(sender) ? { kind: 'ghost', userId: sender } : null;
}

// Who redacts an event of a message its writer deleted in Teams: its sender as for an edit, but for
// the ghost of the writer themselves once they linked, in a group's room, which that ghost left, or
// leaves once the room follows the chat's members, and in a 1:1's room whose ghost left for them
// (#17); the bridge bot redacts there, as it holds the room's power (`isHeldByBot`). Nobody when
// the sender is an account the bridge has no right to act as.
export type Redactor =
	| { readonly kind: 'poster'; readonly poster: Poster }
	| { readonly kind: 'bot' }
	| { readonly kind: 'nobody' };

export function makeRedactorOfSender(
	ghosts: GhostDirectory,
	room: Pick<PortalRoom, 'chatType' | 'isHandedToBot'>,
	sender: string,
	link: LinkRow | null,
	gateway: Pick<HomeserverGateway, 'isBridgeUser'>
): Redactor {
	const poster = makePosterOfSender(sender, link, gateway);
	if (poster === null) return { kind: 'nobody' };
	const isGhostOfLinkedWriter =
		poster.kind === 'ghost' && link !== null && sender === ghosts.makeGhostUserId(link.teamsUserId);
	return isGhostOfLinkedWriter && isHeldByBot(room) ? { kind: 'bot' } : { kind: 'poster', poster };
}

// Who redacts each event of a message that Teams no longer serves, whose writer nothing names (#574):
// whoever holds the room's power, which redacts any sender's event.
export function makeRedactorOfRoom(
	ghosts: GhostDirectory,
	room: Pick<PortalRoom, 'chatType' | 'teamsUserId' | 'isHandedToBot'>
): Redactor {
	const holder = findRoomHolder(ghosts, room);
	return holder === null ? { kind: 'bot' } : { kind: 'poster', poster: holder };
}

// Who holds a portal room's power: the bridge bot, for null, in a room it holds (`isHeldByBot`), and in
// any other 1:1 the ghost that created it. The bot too in a 1:1 opened before #40, whose row names no
// ghost: it reads there, and the homeserver refuses it a redaction.
function findRoomHolder(
	ghosts: GhostDirectory,
	room: Pick<PortalRoom, 'chatType' | 'teamsUserId' | 'isHandedToBot'>
): Poster | null {
	if (isHeldByBot(room) || room.teamsUserId === null) return null;
	return { kind: 'ghost', userId: ghosts.makeGhostUserId(room.teamsUserId) };
}

// Who reads the events of a portal room that concern a Teams user, null when Teams names none: the
// bridge bot in a room it holds (`isHeldByBot`), and in any other 1:1 the ghost that is in the room,
// where the bot may be outside it. That is the Teams user's own ghost when they have no link; when
// they have one, or when Teams names nobody, the ghost that created the room, which reads what any
// poster sent there, or else the internal user themselves, who joined the room before anything was
// posted in their name.
export function makeEventReader(
	ghosts: GhostDirectory,
	room: Pick<PortalRoom, 'chatType' | 'teamsUserId' | 'isHandedToBot'>,
	user: TeamsUser | null,
	link: LinkRow | null
): Poster | null {
	if (isHeldByBot(room)) return null;
	if (user !== null && (link === null || room.teamsUserId === null)) {
		return makePosterOfUser(ghosts, user.teamsUserId, link);
	}
	return findRoomHolder(ghosts, room);
}
