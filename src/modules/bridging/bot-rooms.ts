import type { HomeserverCallResult, HomeserverGateway } from '../../homeserver/gateway.js';

// The portal rooms this process brought the bridge bot into, where it posts its notices, and the
// members it made each room hold that follows its chat's members: a group's, and a 1:1's whose chat
// holds no Teams user without a link any more (#17). After a restart, it brings the bot in again,
// which changes nothing, and reads each such room again before its next message.
export class BridgeBotRooms {
	readonly #gateway: Pick<HomeserverGateway, 'inviteBot' | 'joinRoom'>;
	readonly #rooms = new Set<string>();
	readonly #members = new Map<string, ReadonlySet<string>>();

	constructor(gateway: Pick<HomeserverGateway, 'inviteBot' | 'joinRoom'>) {
		this.#gateway = gateway;
	}

	// The room's ghost invites the bot, then the bot joins, unless this process already did, or met
	// a permanent refusal of the join, which every later attempt would meet too. A refused invite,
	// as a bot already in the room gets ("The invitee is already a member of the room", Matrix
	// specification, Inviting, matrix-org/matrix-spec f7fb1a6, read 2026-12-07), leaves the join to
	// try; after a transient failure, the next message tries again.
	async ensureBotIn(ghostUserId: string, roomId: string): Promise<HomeserverCallResult> {
		if (this.#rooms.has(roomId)) return { ok: true };
		const invited = await this.#gateway.inviteBot(ghostUserId, roomId);
		if (!invited.ok && invited.failure.kind === 'transient') return invited;
		const joined = await this.#gateway.joinRoom(roomId);
		if (joined.ok || joined.failure.kind === 'permanent') this.#rooms.add(roomId);
		return joined;
	}

	// Whether this process made the room hold exactly these users, so that a message reads the room's
	// members only when the chat's listing differs from what the last follow left: someone new, as a
	// link made later (#16), or someone the chat no longer lists, whose removal Teams' event may not
	// have told yet. The follow remembers what the listing asked, whoever it could not bring in or
	// take out, so that the same listing does not follow the room again.
	holdsExactly(roomId: string, userIds: readonly string[]): boolean {
		const members = this.#members.get(roomId);
		if (members === undefined) return false;
		const listed = new Set(userIds);
		return members.size === listed.size && [...listed].every((userId) => members.has(userId));
	}

	// The users this process made the room hold, which replace those it remembered: an in-memory
	// record, which a restart empties.
	rememberMembers(roomId: string, userIds: readonly string[]): void {
		this.#members.set(roomId, new Set(userIds));
	}
}
