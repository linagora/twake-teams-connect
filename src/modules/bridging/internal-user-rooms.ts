import {
	makeFailureIds,
	type HomeserverCallResult,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { makeRoomKey } from './ghosts.js';

// A linked internal user whom a portal room invites, to join to it in their name (#7).
export interface UserToJoin {
	readonly userId: string;
	readonly roomId: string;
	// The ghost of a 1:1's room, which reads the user's membership there and with whom the room joins
	// their direct chats; null for a group's room, whose bridge bot reads it, and for a 1:1's whose
	// ghost left for the user who linked (#17), which the bot reads.
	readonly ghostUserId: string | null;
	// The user whose direct chat the room is, in place of the ghost: the other internal user of a
	// 1:1's room that holds two, who joins it with no ghost to be with; null for any other room.
	readonly directWith: string | null;
}

// The portal rooms where this process made sure of each linked internal user's membership, an
// in-memory record that a restart empties: the next message reads the room again. Unlike the
// bridge bot's rooms, a failure to record a direct chat does not stop the join it comes before,
// and is logged here, where it is met.
export class InternalUserRooms {
	readonly #gateway: HomeserverGateway;
	readonly #logger: Logger;
	readonly #ensured = new Set<string>();
	// Each user's last change of their direct chats: the next one waits for it, so that two rooms
	// joining them at once do not write the list over each other. The chart runs one process.
	readonly #directChanges = new Map<string, Promise<HomeserverCallResult>>();

	constructor(gateway: HomeserverGateway, logger: Logger) {
		this.#gateway = gateway;
		this.#logger = logger;
	}

	// The user joins the room in their name when they are invited to it; one who joined, or left or
	// declined by themselves, stays as they are, until they ask for the chat again (#73). A 1:1's
	// room first joins their direct chats, so that their client shows it as one from the join on. A
	// refusal for good, which every later attempt would meet, is returned once; a failure that may
	// pass is returned each time, and the next attempt reads the room again.
	async ensureJoined(user: UserToJoin, ids: LogIds): Promise<HomeserverCallResult> {
		const key = makeRoomKey(user.userId, user.roomId);
		if (this.#ensured.has(key)) return { ok: true };
		const read = await this.#gateway.fetchMembership(user.ghostUserId, user.roomId, user.userId);
		if (!read.ok) {
			if (read.failure.kind === 'permanent') this.#ensured.add(key);
			return read;
		}
		if (read.value !== 'invite') {
			this.#ensured.add(key);
			return { ok: true };
		}
		const partnerUserId = user.directWith ?? user.ghostUserId;
		if (partnerUserId !== null) {
			const recorded = await this.#ensureDirectRoom(user.userId, partnerUserId, user.roomId);
			if (!recorded.ok && recorded.failure.kind === 'transient') return recorded;
			if (!recorded.ok) {
				this.#logger.warn(
					makeFailureIds(recorded.failure, { ...ids, roomId: user.roomId }),
					'direct chat not recorded'
				);
			}
		}
		const joined = await this.#gateway.joinRoomAsUser(user.userId, user.roomId);
		if (joined.ok || joined.failure.kind === 'permanent') this.#ensured.add(key);
		return joined;
	}

	// The room invites the user again, as after the bridge bot removed them, or when they ask for a
	// chat whose room they left (#73): the next message reads their membership there again.
	forget(userId: string, roomId: string): void {
		this.#ensured.delete(makeRoomKey(userId, roomId));
	}

	async #ensureDirectRoom(
		userId: string,
		partnerUserId: string,
		roomId: string
	): Promise<HomeserverCallResult> {
		const previous = this.#directChanges.get(userId) ?? Promise.resolve({ ok: true as const });
		const change = previous.then(() =>
			this.#gateway.ensureDirectRoom(userId, partnerUserId, roomId)
		);
		this.#directChanges.set(userId, change);
		try {
			return await change;
		} finally {
			if (this.#directChanges.get(userId) === change) this.#directChanges.delete(userId);
		}
	}
}
