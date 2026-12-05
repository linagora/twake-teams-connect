import { Buffer } from 'node:buffer';

import type { HomeserverCallResult, HomeserverGateway } from '../../homeserver/gateway.js';

export interface GhostSettings {
	// The prefix of the bridge's exclusive users namespace.
	readonly localpartPrefix: string;
	readonly homeserverName: string;
}

// The ghosts this process registered, with the display name it gave each. Display names stay out
// of the database; after a restart, each ghost is registered again, which changes nothing.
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
	#makeGhostUserId(teamsUserId: string): string {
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
	// unless this process already did; its Matrix id.
	async ensureGhost(
		teamsUserId: string,
		displayName: string
	): Promise<HomeserverCallResult & { readonly ghostUserId: string }> {
		const ghostUserId = this.#makeGhostUserId(teamsUserId);
		const ghostDisplayName = `${displayName} (Teams)`;
		if (this.#displayNames.get(ghostUserId) === ghostDisplayName) return { ok: true, ghostUserId };
		const ensured = await this.#gateway.ensureGhost(ghostUserId, ghostDisplayName);
		if (ensured.ok) this.#displayNames.set(ghostUserId, ghostDisplayName);
		return { ...ensured, ghostUserId };
	}
}
