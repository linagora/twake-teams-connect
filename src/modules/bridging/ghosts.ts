import { Buffer } from 'node:buffer';

import type {
	HomeserverCallResult,
	HomeserverFailure,
	HomeserverGateway,
	HomeserverResult
} from '../../homeserver/gateway.js';

export interface GhostSettings {
	// The prefix of the bridge's exclusive users namespace.
	readonly localpartPrefix: string;
	readonly homeserverName: string;
}

export interface Ghost {
	readonly userId: string;
	// The Teams display name followed by "(Teams)", which also names the portal rooms the ghost
	// opens: a homeserver may refuse it to the ghost.
	readonly displayName: string;
}

// A ghost made ready to post, with the homeserver's refusal of its display name when this call
// met it, and null otherwise.
export interface EnsuredGhost {
	readonly ghost: Ghost;
	readonly refusal: HomeserverFailure | null;
}

// The ghosts this process registered, with the display name it gave or tried to give each, and
// the name it gave or tried to give each in each portal room. Display names stay out of the
// database; after a restart, each ghost is registered again, which changes nothing, and its name in
// a room is read again before it is written.
export class GhostDirectory {
	readonly #gateway: HomeserverGateway;
	readonly #settings: GhostSettings;
	readonly #displayNames = new Map<string, string>();
	// The ghost's name in each room, keyed by room id and ghost id.
	readonly #roomNames = new Map<string, string>();
	// The rooms each ghost joined, by the same key.
	readonly #joined = new Set<string>();

	constructor(gateway: HomeserverGateway, settings: GhostSettings) {
		this.#gateway = gateway;
		this.#settings = settings;
	}

	// The ghost's Matrix id: the namespace's prefix, then the Teams user id, made of what a
	// localpart may hold. An Entra object id is a GUID whatever its case, so it is lowercased; any
	// other character becomes "=" and its UTF-8 bytes in hexadecimal, as the Matrix specification
	// suggests for ids from other systems.
	makeGhostUserId(teamsUserId: string): string {
		const encoded = [...teamsUserId.toLowerCase()]
			.map((character) =>
				/[a-z0-9.-]/.test(character)
					? character
					: [...Buffer.from(character, 'utf8')]
							.map((byte) => `=${byte.toString(16).padStart(2, '0')}`)
							.join('')
			)
			.join('');
		return `@${this.#settings.localpartPrefix}${encoded}:${this.#settings.homeserverName}`;
	}

	// Registers the Teams user's ghost and gives it their display name, followed by "(Teams)",
	// unless this process already did, or already met the homeserver's refusal.
	async ensureGhost(
		teamsUserId: string,
		displayName: string
	): Promise<HomeserverResult<EnsuredGhost>> {
		const ghost: Ghost = {
			userId: this.makeGhostUserId(teamsUserId),
			displayName: `${displayName} (Teams)`
		};
		if (this.#displayNames.get(ghost.userId) === ghost.displayName) {
			return { ok: true, value: { ghost, refusal: null } };
		}
		const ensured = await this.#gateway.ensureGhost(ghost.userId, ghost.displayName);
		if (!ensured.ok) return ensured;
		this.#displayNames.set(ghost.userId, ghost.displayName);
		const refusal = ensured.value.named ? null : ensured.value.failure;
		return { ok: true, value: { ghost, refusal } };
	}

	// Has the ghost join a room it was invited to, unless this process already saw it join. A
	// Teams user added to a group chat after its portal room was created is invited by the bridge
	// bot first, when the room follows the chat's members (#16).
	async ensureJoined(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		const key = makeRoomKey(ghost.userId, roomId);
		if (this.#joined.has(key)) return { ok: true };
		const joined = await this.#gateway.joinRoomAsGhost(ghost.userId, roomId);
		if (joined.ok) this.#joined.add(key);
		return joined;
	}

	// Has the ghost join a room the room's members show it out of, whatever this process saw.
	async rejoin(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		this.#joined.delete(makeRoomKey(ghost.userId, roomId));
		return this.ensureJoined(ghost, roomId);
	}

	// Has the ghost leave a room, as when its Teams user left the chat: a later join makes it join
	// again and take its name there anew, since its member event then holds none.
	async leave(ghostUserId: string, roomId: string): Promise<HomeserverCallResult> {
		const left = await this.#gateway.leaveRoomAsGhost(ghostUserId, roomId);
		if (left.ok) {
			const key = makeRoomKey(ghostUserId, roomId);
			this.#joined.delete(key);
			this.#roomNames.delete(key);
		}
		return left;
	}

	// Gives the ghost its display name in the room, unless this process already did under that
	// name, or already met a permanent failure, which every later call would meet too; after a
	// transient failure, the next call tries again. Only the ghost changes its own member event.
	async ensureRoomName(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		const key = makeRoomKey(ghost.userId, roomId);
		if (this.#roomNames.get(key) === ghost.displayName) return { ok: true };
		const named = await this.#gateway.ensureGhostRoomName(ghost.userId, roomId, ghost.displayName);
		if (named.ok || named.failure.kind === 'permanent') this.#roomNames.set(key, ghost.displayName);
		return named;
	}
}

// The key of a ghost in a room, by room id and ghost id.
function makeRoomKey(ghostUserId: string, roomId: string): string {
	return `${roomId} ${ghostUserId}`;
}
