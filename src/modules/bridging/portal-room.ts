import { eq } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type HomeserverIdResult
} from '../../homeserver/gateway.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { ChatMember } from '../../product/port.js';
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

// The portal room of a 1:1 between a linked internal user and a Teams user without a link, under
// the chat's lock, which the caller holds: the Teams user's ghost, registered and named after
// them, creates it once, carries their name in it, and brings the bridge bot in for its notices.
export async function ensurePortalRoom(
	deps: PortalRoomDeps,
	chatId: string,
	member: ChatMember,
	matrixUserId: string,
	ids: LogIds
): Promise<EnsuredPortalRoom> {
	const ensured = await deps.ghosts.ensureGhost(member.teamsUserId, member.displayName);
	if (!ensured.ok) return { ok: false, step: 'ghost', failure: ensured.failure };
	const { ghost, refusal } = ensured.value;
	if (refusal !== null) {
		deps.logger.info(makeFailureIds(refusal, ids), 'ghost display name refused');
	}
	const room = await ensureRoom(deps, chatId, ghost, matrixUserId);
	if (!room.ok) return { ok: false, step: 'room', failure: room.failure };
	const roomIds = { ...ids, roomId: room.value };
	// The ghost's name in the room only tells who writes, and the bridge bot is there for its
	// notices: a failure to give either holds nothing back.
	const named = await deps.ghosts.ensureRoomName(ghost, room.value);
	if (!named.ok) {
		deps.logger.warn(makeFailureIds(named.failure, roomIds), 'ghost room name not set');
	}
	const botJoined = await deps.botRooms.ensureBotIn(ghost.userId, room.value);
	if (!botJoined.ok) {
		deps.logger.warn(makeFailureIds(botJoined.failure, roomIds), 'bridge bot not in portal room');
	}
	return { ok: true, ghost, roomId: room.value };
}

// The room is recorded as soon as the homeserver created it. A stop between the two leaves an
// empty room behind, and the next attempt creates another: accepted for the proof of concept. The
// room carries the ghost's display name, which tells the user who writes even where the homeserver
// refused that name to the ghost.
async function ensureRoom(
	deps: PortalRoomDeps,
	chatId: string,
	ghost: Ghost,
	matrixUserId: string
): Promise<HomeserverIdResult> {
	const existing = await fetchPortalRoomId(deps.database, chatId);
	if (existing !== null) return { ok: true, value: existing };
	const created = await deps.gateway.createDirectRoom(
		ghost.userId,
		matrixUserId,
		ghost.displayName
	);
	if (created.ok) {
		await deps.database.db
			.insert(portalRooms)
			.values({ teamsChatId: chatId, roomId: created.value, chatType: 'oneOnOne' });
	}
	return created;
}
