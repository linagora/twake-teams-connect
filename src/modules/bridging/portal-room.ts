import { and, eq, isNull } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type HomeserverIdResult,
	type HomeserverResult
} from '../../homeserver/gateway.js';
import type { Database, DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { ChatMember, ChatType } from '../../product/port.js';
import type { BridgeBotRooms } from './bot-rooms.js';
import type { Ghost, GhostDirectory } from './ghosts.js';
import { portalRooms } from './schema.js';

export interface PortalRoomDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly botRooms: BridgeBotRooms;
	readonly logger: Logger;
}

// Where the history a room opens with stands (#98): imported already, or none to import, as when
// the internal user opens the chat; pending while a message of the history opens the room, until
// the rest of it is posted.
export type HistoryState = 'imported' | 'pending';

// A portal room the ghost can post in, or the step that failed.
export type EnsuredPortalRoom =
	| { readonly ok: true; readonly ghost: Ghost; readonly roomId: string }
	| { readonly ok: false; readonly step: 'ghost' | 'room'; readonly failure: HomeserverFailure };

// The portal room of the Teams chat, or null when the bridge opened none.
export async function fetchPortalRoomId(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<string | null> {
	const [room] = await database.db
		.select({ roomId: portalRooms.roomId })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room?.roomId ?? null;
}

// The portal room of the Teams chat and the chat's type, or null when the bridge opened none.
export async function fetchPortalRoom(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<{ readonly roomId: string; readonly chatType: ChatType } | null> {
	const [room] = await database.db
		.select({ roomId: portalRooms.roomId, chatType: portalRooms.chatType })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room ?? null;
}

// Whether the chat's history is still to post: the bridge opened no portal room for the chat yet,
// or the room's history is pending.
export async function isHistoryDue(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<boolean> {
	const [room] = await database.db
		.select({ historyImportedAt: portalRooms.historyImportedAt })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room === undefined || room.historyImportedAt === null;
}

// The chat's history is posted in its portal room, if the bridge opened one, or stops there.
export async function saveHistoryImported(
	db: Database | DatabaseTransaction,
	teamsChatId: string
): Promise<void> {
	await db
		.update(portalRooms)
		.set({ historyImportedAt: new Date() })
		.where(and(eq(portalRooms.teamsChatId, teamsChatId), isNull(portalRooms.historyImportedAt)));
}

// The portal room of a 1:1 between a linked internal user and a Teams user without a link, under
// the chat's lock, which the caller holds: the Teams user's ghost, registered and named after
// them, creates it once, carries their name in it, and brings the bridge bot in for its notices.
export async function ensurePortalRoom(
	deps: PortalRoomDeps,
	chatId: string,
	member: ChatMember,
	matrixUserId: string,
	historyState: HistoryState,
	ids: LogIds
): Promise<EnsuredPortalRoom> {
	const ensured = await ensureNamedGhost(deps, member, ids);
	if (!ensured.ok) return { ok: false, step: 'ghost', failure: ensured.failure };
	const ghost = ensured.value;
	const room = await ensureRoom(deps, chatId, ghost, matrixUserId, historyState);
	if (!room.ok) return { ok: false, step: 'room', failure: room.failure };
	const roomIds = { ...ids, roomId: room.value };
	await nameGhostInRoom(deps, ghost, roomIds);
	// The bridge bot is there for its notices: a failure to bring it holds nothing back.
	const botJoined = await deps.botRooms.ensureBotIn(ghost.userId, room.value);
	if (!botJoined.ok) {
		deps.logger.warn(makeFailureIds(botJoined.failure, roomIds), 'bridge bot not in portal room');
	}
	return { ok: true, ghost, roomId: room.value };
}

// A group chat between linked internal users and Teams users without a link, as the message that
// opens its portal room shows it.
export interface GroupChat {
	readonly chatId: string;
	readonly topic: string | null;
	// The Teams users without a link, each of whom gets a ghost in the room.
	readonly unlinked: readonly ChatMember[];
	// The Matrix accounts of the chat's linked internal users, whom the room invites.
	readonly linkedUserIds: readonly string[];
}

// The portal room of a group chat, under the chat's lock, which the caller holds: the bridge bot
// creates it once, named after the chat's topic, or else after its Teams users as Teams lists them,
// with the ghost of each Teams user without a link in it, each under their name in the room, and
// each linked internal user invited (#14). The bot, which created it, posts its notices there. The
// sender's ghost is made to join and given its name in the room each time, which this process does
// once per room: a ghost a failure kept out at creation joins with its first message.
export async function ensureGroupPortalRoom(
	deps: PortalRoomDeps,
	group: GroupChat,
	sender: ChatMember,
	historyState: HistoryState,
	ids: LogIds
): Promise<EnsuredPortalRoom> {
	const sent = await ensureNamedGhost(deps, sender, ids);
	if (!sent.ok) return { ok: false, step: 'ghost', failure: sent.failure };
	const ghost = sent.value;
	const existing = await fetchPortalRoomId(deps.database, group.chatId);
	const room =
		existing === null
			? await createGroupPortalRoom(deps, group, historyState, ids)
			: { ok: true as const, roomId: existing };
	if (!room.ok) return room;
	const { roomId } = room;
	const joined = await deps.ghosts.ensureJoined(ghost, roomId);
	if (!joined.ok) return { ok: false, step: 'room', failure: joined.failure };
	await nameGhostInRoom(deps, ghost, { ...ids, roomId });
	return { ok: true, ghost, roomId };
}

// The room is recorded as soon as the homeserver created it, as a 1:1's is. Each ghost joins and
// takes its name in the room; one that fails to join holds the room back only from its own
// messages, which make it join.
async function createGroupPortalRoom(
	deps: PortalRoomDeps,
	group: GroupChat,
	historyState: HistoryState,
	ids: LogIds
): Promise<
	{ readonly ok: true; readonly roomId: string } | Extract<EnsuredPortalRoom, { ok: false }>
> {
	const ghosts: Ghost[] = [];
	for (const member of group.unlinked) {
		const ensured = await ensureNamedGhost(deps, member, ids);
		if (!ensured.ok) return { ok: false, step: 'ghost', failure: ensured.failure };
		ghosts.push(ensured.value);
	}
	const name = group.topic ?? group.unlinked.map(({ displayName }) => displayName).join(', ');
	const created = await deps.gateway.createGroupRoom(name, [
		...new Set(group.linkedUserIds),
		...ghosts.map(({ userId }) => userId)
	]);
	if (!created.ok) return { ok: false, step: 'room', failure: created.failure };
	await deps.database.db.insert(portalRooms).values({
		teamsChatId: group.chatId,
		roomId: created.value,
		chatType: 'group',
		historyImportedAt: makeHistoryImportedAt(historyState)
	});
	const roomIds = { ...ids, roomId: created.value };
	for (const ghost of ghosts) {
		const joined = await deps.ghosts.ensureJoined(ghost, created.value);
		if (joined.ok) {
			await nameGhostInRoom(deps, ghost, roomIds);
		} else {
			deps.logger.warn(makeFailureIds(joined.failure, roomIds), 'ghost not in portal room');
		}
	}
	return { ok: true, roomId: created.value };
}

// The Teams user's ghost, registered and named after them, the homeserver's refusal of the name
// logged.
async function ensureNamedGhost(
	deps: PortalRoomDeps,
	member: ChatMember,
	ids: LogIds
): Promise<HomeserverResult<Ghost>> {
	const ensured = await deps.ghosts.ensureGhost(member.teamsUserId, member.displayName);
	if (!ensured.ok) return ensured;
	const { ghost, refusal } = ensured.value;
	if (refusal !== null)
		deps.logger.info(makeFailureIds(refusal, ids), 'ghost display name refused');
	return { ok: true, value: ghost };
}

// The ghost's name in the room only tells who writes: a failure to give it holds nothing back.
async function nameGhostInRoom(
	deps: PortalRoomDeps,
	ghost: Ghost,
	roomIds: LogIds & { readonly roomId: string }
): Promise<void> {
	const named = await deps.ghosts.ensureRoomName(ghost, roomIds.roomId);
	if (!named.ok) {
		deps.logger.warn(makeFailureIds(named.failure, roomIds), 'ghost room name not set');
	}
}

// The room is recorded as soon as the homeserver created it. A stop between the two leaves an
// empty room behind, and the next attempt creates another: accepted for the proof of concept. The
// room carries the ghost's display name, which tells the user who writes even where the homeserver
// refused that name to the ghost.
async function ensureRoom(
	deps: PortalRoomDeps,
	chatId: string,
	ghost: Ghost,
	matrixUserId: string,
	historyState: HistoryState
): Promise<HomeserverIdResult> {
	const existing = await fetchPortalRoomId(deps.database, chatId);
	if (existing !== null) return { ok: true, value: existing };
	const created = await deps.gateway.createDirectRoom(
		ghost.userId,
		matrixUserId,
		ghost.displayName
	);
	if (created.ok) {
		await deps.database.db.insert(portalRooms).values({
			teamsChatId: chatId,
			roomId: created.value,
			chatType: 'oneOnOne',
			historyImportedAt: makeHistoryImportedAt(historyState)
		});
	}
	return created;
}

function makeHistoryImportedAt(historyState: HistoryState): Date | null {
	return historyState === 'imported' ? new Date() : null;
}
