import type { HomeserverCallResult, HomeserverGateway } from '../../homeserver/gateway.js';
import type { Ghost } from './ghosts.js';

// The portal rooms this process brought the bridge bot into, where it posts its notices. After a
// restart, it brings the bot in again, which changes nothing.
export class BridgeBotRooms {
	readonly #gateway: HomeserverGateway;
	readonly #rooms = new Set<string>();

	constructor(gateway: HomeserverGateway) {
		this.#gateway = gateway;
	}

	// The room's ghost invites the bot, then the bot joins, unless this process already did, or met
	// a permanent refusal of the join, which every later attempt would meet too. A refused invite,
	// as a bot already in the room gets ("The invitee is already a member of the room", Matrix
	// specification, Inviting, matrix-org/matrix-spec f7fb1a6, read 2026-12-07), leaves the join to
	// try; after a transient failure, the next message tries again.
	async ensureBotIn(ghost: Ghost, roomId: string): Promise<HomeserverCallResult> {
		if (this.#rooms.has(roomId)) return { ok: true };
		const invited = await this.#gateway.inviteBot(ghost.userId, roomId);
		if (!invited.ok && invited.failure.kind === 'transient') return invited;
		const joined = await this.#gateway.joinRoom(roomId);
		if (joined.ok || joined.failure.kind === 'permanent') this.#rooms.add(roomId);
		return joined;
	}
}
