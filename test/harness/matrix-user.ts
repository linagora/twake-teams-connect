import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const registered = z.object({ user_id: z.string(), access_token: z.string() });
const createdRoom = z.object({ room_id: z.string() });
const sentEvent = z.object({ event_id: z.string() });
const member = z.object({ membership: z.string() });
const timeline = z.object({
	chunk: z.array(
		z.object({
			type: z.string(),
			sender: z.string(),
			event_id: z.string(),
			content: z.record(z.string(), z.unknown())
		})
	)
});

export interface TimelineMessage {
	readonly eventId: string;
	readonly sender: string;
	readonly msgtype: string | null;
	readonly body: string | null;
}

// A Matrix user of the test homeserver, driven through the Client-Server API as a client would.
export class TestMatrixUser {
	readonly userId: string;
	readonly #homeserverUrl: string;
	readonly #accessToken: string;

	constructor(homeserverUrl: string, userId: string, accessToken: string) {
		this.#homeserverUrl = homeserverUrl;
		this.userId = userId;
		this.#accessToken = accessToken;
	}

	static async register(homeserverUrl: string, name: string): Promise<TestMatrixUser> {
		return TestMatrixUser.registerAs(homeserverUrl, `${name}-${randomUUID().slice(0, 8)}`);
	}

	static async registerAs(homeserverUrl: string, localpart: string): Promise<TestMatrixUser> {
		const response = await fetch(`${homeserverUrl}/_matrix/client/v3/register`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				username: localpart,
				password: randomUUID(),
				auth: { type: 'm.login.dummy' }
			})
		});
		if (!response.ok) throw new Error(`Registration failed with ${response.status}`);
		const account = registered.parse(await response.json());
		return new TestMatrixUser(homeserverUrl, account.user_id, account.access_token);
	}

	async createDirectChat(inviteeUserId: string): Promise<string> {
		const room = createdRoom.parse(
			await this.#request('POST', '/createRoom', {
				preset: 'trusted_private_chat',
				is_direct: true,
				invite: [inviteeUserId]
			})
		);
		return room.room_id;
	}

	async createRoom(invitees: readonly string[]): Promise<string> {
		const room = createdRoom.parse(
			await this.#request('POST', '/createRoom', { preset: 'private_chat', invite: invitees })
		);
		return room.room_id;
	}

	async sendText(roomId: string, body: string): Promise<string> {
		const path = `/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${randomUUID()}`;
		return sentEvent.parse(await this.#request('PUT', path, { msgtype: 'm.text', body })).event_id;
	}

	async fetchMembership(roomId: string, userId: string): Promise<string | null> {
		const path = `/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(userId)}`;
		const content = await this.#request('GET', path, null);
		return content === null ? null : member.parse(content).membership;
	}

	async fetchMessages(roomId: string, sender: string): Promise<TimelineMessage[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.room.message' && event.sender === sender)
			.reverse()
			.map((event) => ({
				eventId: event.event_id,
				sender: event.sender,
				msgtype: typeof event.content['msgtype'] === 'string' ? event.content['msgtype'] : null,
				body: typeof event.content['body'] === 'string' ? event.content['body'] : null
			}));
	}

	async #request(method: string, path: string, body: object | null): Promise<unknown> {
		const response = await fetch(`${this.#homeserverUrl}/_matrix/client/v3${path}`, {
			method,
			headers: {
				authorization: `Bearer ${this.#accessToken}`,
				...(body === null ? {} : { 'content-type': 'application/json' })
			},
			...(body === null ? {} : { body: JSON.stringify(body) })
		});
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`${method} ${path} failed with ${response.status}`);
		return response.json();
	}
}
