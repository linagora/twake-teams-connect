import type { Poster } from '../../homeserver/gateway.js';
import type { TeamsUser } from '../../product/port.js';
import type { GhostDirectory } from './ghosts.js';
import type { LinkRow } from './member-links.js';
import type { PortalRoom } from './portal-room.js';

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
// the event, in their name (#7), and any other sender, a ghost, as the ghost. A message posted before
// its writer linked stays their ghost's.
export function makePosterOfSender(sender: string, link: LinkRow | null): Poster {
	return link !== null && sender === link.matrixUserId
		? { kind: 'internalUser', userId: sender }
		: { kind: 'ghost', userId: sender };
}

// Who reads the events of a portal room that concern a Teams user, null when Teams names none: the
// bridge bot in a group, which it created, and in a 1:1 the ghost that is in the room, where the bot
// may be outside it. That is the Teams user's own ghost when they have no link; when they have one,
// the ghost that created the room, which reads what any poster sent there, or else the internal user
// themselves, who joined the room before anything was posted in their name.
export function makeEventReader(
	ghosts: GhostDirectory,
	room: Pick<PortalRoom, 'chatType' | 'teamsUserId'>,
	user: TeamsUser | null,
	link: LinkRow | null
): Poster | null {
	if (room.chatType === 'group' || user === null) return null;
	if (link === null || room.teamsUserId === null) {
		return makePosterOfUser(ghosts, user.teamsUserId, link);
	}
	return { kind: 'ghost', userId: ghosts.makeGhostUserId(room.teamsUserId) };
}
