import { Buffer } from 'node:buffer';

import type {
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

// The ghosts this process registered, with the display name it gave or tried to give each.
// Display names stay out of the database; after a restart, each ghost is registered again, which
// changes nothing.
export class GhostDirectory {
	readonly #gateway: HomeserverGateway;
	readonly #settings: GhostSettings;
	readonly #displayNames = new Map<string, string>();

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
}
