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
	// How long a ghost's photo serves before the bridge reads it again.
	readonly photoRereadMs: number;
}

export interface Ghost {
	readonly userId: string;
	// The Teams display name followed by "(Teams)", which also names the portal rooms the ghost
	// opens: a homeserver may refuse it to the ghost.
	readonly displayName: string;
}

// The Teams user's profile photo as this process last read it for their ghost: the content the
// ghost uploaded of it, with the digest of its bytes, or none to show.
export type GhostPhoto =
	| { readonly kind: 'shown'; readonly contentUri: string; readonly digest: string }
	| { readonly kind: 'none' };

// A photo, and when this process read it.
interface PhotoRead {
	readonly photo: GhostPhoto;
	readonly readAt: number;
}

// A ghost made ready to post, with the homeserver's refusal of its display name when this call
// met it, and null otherwise.
export interface EnsuredGhost {
	readonly ghost: Ghost;
	readonly refusal: HomeserverFailure | null;
}

// The ghosts this process registered, with the display name it gave or tried to give each, the
// photo it read for each, and the name and avatar it gave or tried to give each in each portal room.
// Display names and photos stay out of the database; after a restart, each ghost is registered
// again, which changes nothing, its photo read again, and its name and avatar in a room read again
// before they are written.
export class GhostDirectory {
	readonly #gateway: HomeserverGateway;
	readonly #settings: GhostSettings;
	readonly #displayNames = new Map<string, string>();
	// The photo read for each ghost, by ghost id.
	readonly #photos = new Map<string, PhotoRead>();
	// The ghost's name in each room, keyed by room id and ghost id.
	readonly #roomNames = new Map<string, string>();
	// The ghost's avatar in each room, by the same key: null for none.
	readonly #roomAvatars = new Map<string, string | null>();
	// The avatar of each 1:1's portal room, by room id: null for none.
	readonly #portalRoomAvatars = new Map<string, string | null>();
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

	// The Teams user id a ghost's Matrix id stands for, lowercased as makeGhostUserId leaves it; null
	// for an id that is no ghost's.
	findTeamsUserId(ghostUserId: string): string | null {
		const prefix = `@${this.#settings.localpartPrefix}`;
		const suffix = `:${this.#settings.homeserverName}`;
		if (!ghostUserId.startsWith(prefix) || !ghostUserId.endsWith(suffix)) return null;
		return ghostUserId
			.slice(prefix.length, ghostUserId.length - suffix.length)
			.replace(/(?:=[0-9a-f]{2})+/g, (run) =>
				Buffer.from(run.replaceAll('=', ''), 'hex').toString('utf8')
			);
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

	// Has the ghost join a room the room's members show it out of, whatever this process saw: its
	// member event then holds neither its name nor its avatar in the room.
	async rejoin(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		const key = makeRoomKey(ghost.userId, roomId);
		this.#joined.delete(key);
		this.#roomNames.delete(key);
		this.#roomAvatars.delete(key);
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
			this.#roomAvatars.delete(key);
		}
		return left;
	}

	// The photo this process last read for the ghost, or null when it never read one.
	findPhoto(ghostUserId: string): GhostPhoto | null {
		return this.#photos.get(ghostUserId)?.photo ?? null;
	}

	// Whether the ghost's photo is to read, never read or read PHOTO_REREAD_SECONDS ago: the bridge
	// hears of no change of a Teams user's photo, so it reads the photo again after a while.
	isPhotoDue(ghostUserId: string): boolean {
		const read = this.#photos.get(ghostUserId);
		return read === undefined || Date.now() - read.readAt >= this.#settings.photoRereadMs;
	}

	// The photo read now for the ghost, which it gives back.
	rememberPhoto(ghostUserId: string, photo: GhostPhoto): GhostPhoto {
		this.#photos.set(ghostUserId, { photo, readAt: Date.now() });
		return photo;
	}

	// Gives the ghost the avatar in the room, or takes it away for null, as ensureRoomName gives it
	// its name there. A permanent failure is not remembered, unlike a name's: a ghost whose join
	// failed answers so until it joins.
	ensureRoomAvatar(
		ghostUserId: string,
		roomId: string,
		avatarUrl: string | null
	): Promise<HomeserverCallResult> {
		return ensureWritten(
			this.#roomAvatars,
			makeRoomKey(ghostUserId, roomId),
			avatarUrl,
			false,
			() => this.#gateway.ensureGhostRoomAvatar(ghostUserId, roomId, avatarUrl)
		);
	}

	// Gives a 1:1's portal room, which the ghost created, the ghost's avatar as its own, or takes it
	// away for null: Twake Chat on the web drew the ghost's avatar beside its messages, and not in the
	// room list nor in the room's header, which a room's avatar fills (run R13, 2026-12-14). A
	// permanent failure is remembered, as a name's: the room's creator would meet it again.
	ensurePortalRoomAvatar(
		ghostUserId: string,
		roomId: string,
		avatarUrl: string | null
	): Promise<HomeserverCallResult> {
		return ensureWritten(this.#portalRoomAvatars, roomId, avatarUrl, true, () =>
			this.#gateway.ensurePortalRoomAvatar(ghostUserId, roomId, avatarUrl)
		);
	}

	// Gives the ghost its display name in the room, unless this process already did under that
	// name, or already met a permanent failure, which every later call would meet too; after a
	// transient failure, the next call tries again. Only the ghost changes its own member event.
	ensureRoomName(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		const { userId, displayName } = ghost;
		return ensureWritten(this.#roomNames, makeRoomKey(userId, roomId), displayName, true, () =>
			this.#gateway.ensureGhostRoomName(userId, roomId, displayName)
		);
	}
}

// Writes the value unless this process wrote it already under the key, or met a permanent failure
// it remembers, which a later write would meet too.
async function ensureWritten<T extends string | null>(
	written: Map<string, T>,
	key: string,
	value: T,
	remembersRefusal: boolean,
	write: () => Promise<HomeserverCallResult>
): Promise<HomeserverCallResult> {
	if (written.has(key) && written.get(key) === value) return { ok: true };
	const result = await write();
	if (result.ok || (remembersRefusal && result.failure.kind === 'permanent')) {
		written.set(key, value);
	}
	return result;
}

// The key of a user in a room, a ghost or an internal user, by room id and user id.
export function makeRoomKey(userId: string, roomId: string): string {
	return `${roomId} ${userId}`;
}
