import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { CATALOGUES } from '../../src/i18n/catalogue.js';
import { LANGUAGES } from '../../src/i18n/languages.js';

const registered = z.object({ user_id: z.string(), access_token: z.string() });
const registeredGhost = z.object({ user_id: z.string() });
const createdRoom = z.object({ room_id: z.string() });
const sentEvent = z.object({ event_id: z.string() });
const uploaded = z.object({ content_uri: z.string() });
const member = z.object({ membership: z.string(), avatar_url: z.string().nullish() });
const memberEvents = z.object({
	chunk: z.array(
		z.object({
			state_key: z.string(),
			content: z.object({ membership: z.string(), displayname: z.string().nullish() })
		})
	)
});
const profile = z.object({ displayname: z.string().nullish() });
const roomName = z.object({ name: z.string() });
const roomAvatar = z.object({ url: z.string().nullish() });
const stateContent = z.record(z.string(), z.unknown());
const strippedState = z.object({
	type: z.string(),
	state_key: z.string(),
	sender: z.string(),
	content: z.record(z.string(), z.unknown())
});
const invitedRoom = z.object({ invite_state: z.object({ events: z.array(strippedState) }) });
const stateEvents = z.array(z.object({ type: z.string(), sender: z.string() }));
const directChats = z.record(z.string(), z.array(z.string()));
const sync = z.object({
	next_batch: z.string(),
	rooms: z
		.object({
			invite: z.record(z.string(), invitedRoom).optional(),
			join: z.record(z.string(), z.unknown()).optional(),
			leave: z.record(z.string(), z.unknown()).optional()
		})
		.optional()
});
// How long a sync after the first one waits for news.
const SYNC_WAIT_MS = 1_000;
const timeline = z.object({
	chunk: z.array(
		z.object({
			type: z.string(),
			sender: z.string(),
			event_id: z.string(),
			origin_server_ts: z.number(),
			state_key: z.string().optional(),
			content: z.record(z.string(), z.unknown()),
			// A redaction's event, at the top of the event before room version 11.
			redacts: z.string().optional()
		})
	)
});

const eventContext = z.object({
	event: z.object({ sender: z.string() }),
	state: z.array(
		z.object({
			type: z.string(),
			state_key: z.string(),
			content: z.record(z.string(), z.unknown())
		})
	)
});

const openIdToken = z.object({ access_token: z.string(), matrix_server_name: z.string() });
const pushers = z.object({
	pushers: z.array(
		z.object({
			kind: z.string(),
			app_id: z.string(),
			pushkey: z.string(),
			data: z.object({ url: z.string().optional() })
		})
	)
});

// A token the homeserver vouches for, at its OpenID userinfo endpoint, as the user's.
export interface OpenIdToken {
	readonly accessToken: string;
	readonly matrixServerName: string;
}

// A pusher of the user's session, by which the homeserver calls a push gateway with the session's
// notifications: an HTTP one names the gateway's URL.
export interface Pusher {
	readonly kind: string;
	readonly appId: string;
	readonly pushkey: string;
	readonly url: string | null;
}

// A state of a room's notifications other than the default, where every message notifies, in the
// names of Twake Chat's SDK (Matrix Dart SDK 13.0.0, PushRuleState).
export type RoomPushRuleState = 'dontNotify' | 'mentionsOnly';

export interface TimelineMessage {
	readonly eventId: string;
	readonly sender: string;
	readonly msgtype: string | null;
	readonly body: string | null;
}

// An event of a room's timeline, by its type, its state key and, for a member event, the
// membership it sets: enough to tell the order of joins and messages.
export interface TimelineKind {
	readonly type: string;
	readonly stateKey: string | null;
	readonly membership: string | null;
}

// A name the room was given, and who gave it: an empty name is one that was taken away.
export interface TimelineRoomName {
	readonly sender: string;
	readonly name: string;
}

// An event with its whole content, and when the homeserver received it, in milliseconds.
export interface TimelineContent {
	readonly eventId: string;
	readonly sentAt: number;
	readonly content: Readonly<Record<string, unknown>>;
}

// The bridge bot's opening notice in French, the language of a bridge that has no other (docs/
// decisions.md, 2026-12-14): the first message of every portal room of such a bridge.
export const FRENCH_OPENING_NOTICE =
	'Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les modifications et suppressions faites ici, les votes des sondages, les autocollants et les localisations, ni les cartes et autres éléments propres à Teams.';

// The same where the tenant consented to the bridge editing and deleting in Teams, from which the
// edits and deletions made in Twake Chat cross (#404).
export const FRENCH_OPENING_NOTICE_EDITS_CROSS =
	'Ce salon est relié à une discussion Microsoft Teams. Ne passent pas d’un côté à l’autre : la mise en forme du texte, les anciens messages de la discussion Teams, les votes des sondages, les autocollants et les localisations, ni les cartes et autres éléments propres à Teams.';

// The opening notice of a bridge of any language, in either of its two texts: the notices a test
// waits for are those a message brings, which the opening notice is not (#352).
const OPENING_NOTICES: ReadonlySet<unknown> = new Set(
	LANGUAGES.flatMap((language) => {
		const { rooms } = CATALOGUES[language].bot;
		return [rooms.openingNotice, rooms.openingNoticeEditsCross];
	})
);

// An m.notice, with the event it answers, or null.
export interface TimelineNotice {
	readonly eventId: string;
	readonly body: string | null;
	readonly inReplyTo: string | null;
}

const replyRelation = z.object({ 'm.in_reply_to': z.object({ event_id: z.string() }) });

// An m.reaction that still holds its key: who set it, the event it annotates, and its key.
export interface TimelineReaction {
	readonly eventId: string;
	readonly sender: string;
	readonly relatesTo: string;
	readonly key: string;
}

const annotation = z.object({
	'm.relates_to': z.object({
		rel_type: z.literal('m.annotation'),
		event_id: z.string(),
		key: z.string()
	})
});

// An m.room.redaction of a room's timeline: its own event, who redacted, the event it redacts, and
// its content.
export interface TimelineRedaction {
	readonly eventId: string;
	readonly sender: string;
	readonly redacts: string;
	readonly content: Readonly<Record<string, unknown>>;
}

// A room the user is invited to, as their sync shows it.
export interface Invite {
	readonly roomId: string;
	readonly inviter: string;
	readonly isDirect: boolean;
}

export interface RoomMember {
	readonly userId: string;
	readonly membership: string;
	readonly displayName: string | null;
}

// A Matrix user of the test homeserver, driven through the Client-Server API as a client would.
export class TestMatrixUser {
	readonly userId: string;
	readonly #homeserverUrl: string;
	readonly #accessToken: string;
	// For a user of the application service: the token is the application service's, and each
	// request names the user it acts as.
	readonly #actsAs: boolean;
	// The password of a user the test registered, with which it signs in again.
	#password: string | null = null;
	// Where the last sync ended, and the invites the syncs showed so far.
	#syncToken: string | null = null;
	readonly #invites = new Map<string, Invite>();
	// The rooms the user created or joined through this object, which are no invites.
	readonly #ownRooms = new Set<string>();

	constructor(homeserverUrl: string, userId: string, accessToken: string, actsAs = false) {
		this.#homeserverUrl = homeserverUrl;
		this.userId = userId;
		this.#accessToken = accessToken;
		this.#actsAs = actsAs;
	}

	// Registers a user in the application service's exclusive namespace, as the bridge registers a
	// ghost, and acts as that user with the application service's token.
	static async registerGhost(
		homeserverUrl: string,
		asToken: string,
		localpart: string
	): Promise<TestMatrixUser> {
		const response = await fetch(`${homeserverUrl}/_matrix/client/v3/register`, {
			method: 'POST',
			headers: { authorization: `Bearer ${asToken}`, 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'm.login.application_service',
				username: localpart,
				inhibit_login: true
			})
		});
		if (!response.ok) throw new Error(`Ghost registration failed with ${response.status}`);
		const { user_id: userId } = registeredGhost.parse(await response.json());
		return TestMatrixUser.actingAs(homeserverUrl, asToken, userId);
	}

	// Acts as a user of the application service that exists already, such as the ghost of a portal
	// room, with the application service's token.
	static actingAs(homeserverUrl: string, asToken: string, userId: string): TestMatrixUser {
		return new TestMatrixUser(homeserverUrl, userId, asToken, true);
	}

	static async register(homeserverUrl: string, name: string): Promise<TestMatrixUser> {
		return TestMatrixUser.registerAs(homeserverUrl, `${name}-${randomUUID().slice(0, 8)}`);
	}

	static async registerAs(homeserverUrl: string, localpart: string): Promise<TestMatrixUser> {
		const password = randomUUID();
		const response = await fetch(`${homeserverUrl}/_matrix/client/v3/register`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ username: localpart, password, auth: { type: 'm.login.dummy' } })
		});
		if (!response.ok) throw new Error(`Registration failed with ${response.status}`);
		const account = registered.parse(await response.json());
		const user = new TestMatrixUser(homeserverUrl, account.user_id, account.access_token);
		user.#password = password;
		return user;
	}

	// Another session of the user, as when they sign in on a second device: its own access token,
	// for a device of its own.
	async logInAgain(): Promise<TestMatrixUser> {
		if (this.#password === null) throw new Error('The test did not register this user');
		const response = await fetch(`${this.#homeserverUrl}/_matrix/client/v3/login`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'm.login.password',
				identifier: { type: 'm.id.user', user: this.userId },
				password: this.#password
			})
		});
		if (!response.ok) throw new Error(`Login failed with ${response.status}`);
		const session = registered.parse(await response.json());
		const user = new TestMatrixUser(this.#homeserverUrl, session.user_id, session.access_token);
		user.#password = this.#password;
		return user;
	}

	// Signs the session out, as a client does, which deletes its device on the homeserver.
	async logOut(): Promise<void> {
		await this.#request('POST', '/logout', {});
	}

	// An encrypted one is encrypted from its creation, before its invite, as Twake Chat's web client
	// makes a direct chat (development platform, 2026-12-19).
	async createDirectChat(
		inviteeUserId: string,
		{ encrypted = false }: { readonly encrypted?: boolean } = {}
	): Promise<string> {
		const encryption = {
			type: 'm.room.encryption',
			state_key: '',
			content: { algorithm: 'm.megolm.v1.aes-sha2' }
		};
		const room = createdRoom.parse(
			await this.#request('POST', '/createRoom', {
				preset: 'trusted_private_chat',
				is_direct: true,
				invite: [inviteeUserId],
				initial_state: encrypted ? [encryption] : []
			})
		);
		this.#ownRooms.add(room.room_id);
		return room.room_id;
	}

	async createRoom(invitees: readonly string[]): Promise<string> {
		const room = createdRoom.parse(
			await this.#request('POST', '/createRoom', { preset: 'private_chat', invite: invitees })
		);
		this.#ownRooms.add(room.room_id);
		return room.room_id;
	}

	async sendText(
		roomId: string,
		body: string,
		transactionId: string = randomUUID()
	): Promise<string> {
		return this.sendMessage(roomId, { msgtype: 'm.text', body }, transactionId);
	}

	// An m.room.message event with the given content, such as an edit; its event id.
	async sendMessage(
		roomId: string,
		content: object,
		transactionId: string = randomUUID()
	): Promise<string> {
		const path = `/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${encodeURIComponent(transactionId)}`;
		return sentEvent.parse(await this.#request('PUT', path, content)).event_id;
	}

	// An event of the given type and content, such as a sticker or a poll's start; its event id.
	async sendEvent(roomId: string, type: string, content: object): Promise<string> {
		const path = `/rooms/${encodeURIComponent(roomId)}/send/${encodeURIComponent(type)}/${encodeURIComponent(randomUUID())}`;
		return sentEvent.parse(await this.#request('PUT', path, content)).event_id;
	}

	// Reacts to the event with the key, as a client does; the reaction's event id.
	async sendReaction(roomId: string, eventId: string, key: string): Promise<string> {
		const path = `/rooms/${encodeURIComponent(roomId)}/send/m.reaction/${encodeURIComponent(randomUUID())}`;
		const content = { 'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key } };
		return sentEvent.parse(await this.#request('PUT', path, content)).event_id;
	}

	// Redacts the event, as a client takes a reaction back; the redaction's event id.
	async redact(roomId: string, eventId: string): Promise<string> {
		const path = `/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(eventId)}/${encodeURIComponent(randomUUID())}`;
		return sentEvent.parse(await this.#request('PUT', path, {})).event_id;
	}

	async leaveRoom(roomId: string): Promise<void> {
		await this.#request('POST', `/rooms/${encodeURIComponent(roomId)}/leave`, {});
	}

	// Marks the room read up to the event, as a client does once the user saw it.
	async sendReadReceipt(roomId: string, eventId: string): Promise<void> {
		const path = `/rooms/${encodeURIComponent(roomId)}/receipt/m.read/${encodeURIComponent(eventId)}`;
		await this.#request('POST', path, {});
	}

	async inviteUser(roomId: string, userId: string): Promise<void> {
		await this.#request('POST', `/rooms/${encodeURIComponent(roomId)}/invite`, { user_id: userId });
	}

	// Removes a member from the room, as a client does for a member of a lower power level.
	async kickUser(roomId: string, userId: string): Promise<void> {
		await this.#request('POST', `/rooms/${encodeURIComponent(roomId)}/kick`, { user_id: userId });
	}

	async banUser(roomId: string, userId: string): Promise<void> {
		await this.#request('POST', `/rooms/${encodeURIComponent(roomId)}/ban`, { user_id: userId });
	}

	async fetchMembership(roomId: string, userId: string): Promise<string | null> {
		const path = `/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(userId)}`;
		const content = await this.#request('GET', path, null);
		return content === null ? null : member.parse(content).membership;
	}

	// The avatar a member's event in the room gives, or null when it gives none.
	async fetchAvatarUrl(roomId: string, userId: string): Promise<string | null> {
		const path = `/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(userId)}`;
		const content = await this.#request('GET', path, null);
		return content === null ? null : (member.parse(content).avatar_url ?? null);
	}

	// The rooms someone else brought the user into that the test has not joined yet: those the user
	// is invited to, and those the bridge joined them to in their name (#7). A room the bridge
	// joined them to tells its inviter by its creator, the ghost of a 1:1 or the bridge bot of a
	// group, and whether it is direct by the user's direct chats. Synapse keeps the answer to a sync
	// that does not wait for two minutes, and gives it again to the same request: only the first
	// sync is a full one, and each later one waits for news since the one before.
	async fetchInvites(): Promise<Invite[]> {
		const path =
			this.#syncToken === null
				? '/sync?timeout=0'
				: `/sync?timeout=${SYNC_WAIT_MS}&since=${encodeURIComponent(this.#syncToken)}`;
		const response = sync.parse(await this.#request('GET', path, null));
		this.#syncToken = response.next_batch;
		for (const [roomId, room] of Object.entries(response.rooms?.invite ?? {})) {
			const own = room.invite_state.events.find(
				(event) => event.type === 'm.room.member' && event.state_key === this.userId
			);
			if (own === undefined) continue;
			this.#invites.set(roomId, {
				roomId,
				inviter: own.sender,
				isDirect: own.content['is_direct'] === true
			});
		}
		for (const roomId of Object.keys(response.rooms?.join ?? {})) {
			if (this.#ownRooms.has(roomId) || this.#invites.has(roomId)) continue;
			const inviter = await this.#fetchCreator(roomId);
			if (inviter === this.userId) {
				this.#ownRooms.add(roomId);
				continue;
			}
			this.#invites.set(roomId, { roomId, inviter, isDirect: await this.#isDirect(roomId) });
		}
		for (const roomId of [...this.#ownRooms, ...Object.keys(response.rooms?.leave ?? {})]) {
			this.#invites.delete(roomId);
		}
		return [...this.#invites.values()];
	}

	async joinRoom(roomId: string): Promise<void> {
		await this.#request('POST', `/rooms/${encodeURIComponent(roomId)}/join`, {});
		this.#ownRooms.add(roomId);
		this.#invites.delete(roomId);
	}

	// A token by which a third party learns from the homeserver who the user is, as a client asks.
	async requestOpenIdToken(): Promise<OpenIdToken> {
		const path = `/user/${encodeURIComponent(this.userId)}/openid/request_token`;
		const token = openIdToken.parse(await this.#request('POST', path, {}));
		return { accessToken: token.access_token, matrixServerName: token.matrix_server_name };
	}

	// Sets an HTTP pusher on the session, in the default format, as a client does to have its
	// notifications pushed to the gateway at the URL.
	async setHttpPusher(appId: string, pushkey: string, url: string): Promise<void> {
		await this.#request('POST', '/pushers/set', {
			kind: 'http',
			app_id: appId,
			pushkey,
			app_display_name: 'Black-box suite',
			device_display_name: 'Black-box suite',
			lang: 'fr',
			data: { url }
		});
	}

	// Sets the room's notifications from their default state, as Twake Chat's SDK does: dontNotify
	// turns them off with an override rule on the room's id, and mentionsOnly lets only the user's
	// mentions notify with a room rule; neither rule has an action (Matrix Dart SDK 13.0.0,
	// lib/src/room.dart, Room.setPushRuleState, read 2026-12-17). Twake Chat's mute sets mentionsOnly
	// (linagora/twake-on-matrix at b4704b5826b7, lib/pages/chat_list/chat_list.dart, toggleMuteRoom,
	// read 2026-12-17).
	async setRoomPushRuleState(roomId: string, state: RoomPushRuleState): Promise<void> {
		const ruleId = encodeURIComponent(roomId);
		if (state === 'dontNotify') {
			await this.#request('PUT', `/pushrules/global/override/${ruleId}`, {
				actions: [],
				conditions: [{ kind: 'event_match', key: 'room_id', pattern: roomId }]
			});
			return;
		}
		await this.#request('PUT', `/pushrules/global/room/${ruleId}`, { actions: [] });
	}

	async fetchPushers(): Promise<Pusher[]> {
		const page = pushers.parse(await this.#request('GET', '/pushers', null));
		return page.pushers.map((pusher) => ({
			kind: pusher.kind,
			appId: pusher.app_id,
			pushkey: pusher.pushkey,
			url: pusher.data.url ?? null
		}));
	}

	// The rooms the user's direct chats list with the other user.
	async fetchDirectRooms(otherUserId: string): Promise<string[]> {
		return (await this.#fetchDirectChats())[otherUserId] ?? [];
	}

	// The user's direct chats, by the user each is with, or none before the first.
	async #fetchDirectChats(): Promise<Record<string, string[]>> {
		const path = `/user/${encodeURIComponent(this.userId)}/account_data/m.direct`;
		const content = await this.#request('GET', path, null);
		return content === null ? {} : directChats.parse(content);
	}

	async #fetchCreator(roomId: string): Promise<string> {
		const state = stateEvents.parse(
			await this.#request('GET', `/rooms/${encodeURIComponent(roomId)}/state`, null)
		);
		const create = state.find(({ type }) => type === 'm.room.create');
		if (create === undefined) throw new Error(`No creation event in ${roomId}`);
		return create.sender;
	}

	async #isDirect(roomId: string): Promise<boolean> {
		return Object.values(await this.#fetchDirectChats()).some((rooms) => rooms.includes(roomId));
	}

	// Every member of a room the user is in, whatever their membership.
	async fetchMembers(roomId: string): Promise<RoomMember[]> {
		const page = memberEvents.parse(
			await this.#request('GET', `/rooms/${encodeURIComponent(roomId)}/members`, null)
		);
		return page.chunk.map((event) => ({
			userId: event.state_key,
			membership: event.content.membership,
			displayName: event.content.displayname ?? null
		}));
	}

	async fetchDisplayName(userId: string): Promise<string | null> {
		const content = await this.#request(
			'GET',
			`/profile/${encodeURIComponent(userId)}/displayname`,
			null
		);
		return content === null ? null : (profile.parse(content).displayname ?? null);
	}

	// The room's name, or null when it has none.
	async fetchRoomName(roomId: string): Promise<string | null> {
		const content = await this.#request(
			'GET',
			`/rooms/${encodeURIComponent(roomId)}/state/m.room.name`,
			null
		);
		return content === null ? null : roomName.parse(content).name;
	}

	// Each name the room was given, oldest first, as the user's view of the timeline holds them.
	async fetchRoomNameEvents(roomId: string): Promise<TimelineRoomName[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.room.name')
			.reverse()
			.map((event) => ({
				sender: event.sender,
				name: typeof event.content['name'] === 'string' ? event.content['name'] : ''
			}));
	}

	// The content of the room's state event of that type and state key, or null when it has none.
	async fetchState(
		roomId: string,
		type: string,
		stateKey = ''
	): Promise<Record<string, unknown> | null> {
		const content = await this.#request('GET', this.#statePath(roomId, type, stateKey), null);
		return content === null ? null : stateContent.parse(content);
	}

	// Sets the room's state event of that type, with an empty state key, as a client does; its event
	// id.
	async sendState(roomId: string, type: string, content: object): Promise<string> {
		const path = this.#statePath(roomId, type, '');
		return sentEvent.parse(await this.#request('PUT', path, content)).event_id;
	}

	// The room's avatar, or null when it has none.
	async fetchRoomAvatarUrl(roomId: string): Promise<string | null> {
		const content = await this.#request(
			'GET',
			`/rooms/${encodeURIComponent(roomId)}/state/m.room.avatar`,
			null
		);
		return content === null ? null : (roomAvatar.parse(content).url ?? null);
	}

	async fetchMessages(roomId: string, sender: string): Promise<TimelineMessage[]> {
		return (await this.fetchRoomMessages(roomId)).filter((message) => message.sender === sender);
	}

	// The room's m.room.message events, oldest first, whoever sent them.
	async fetchRoomMessages(roomId: string): Promise<TimelineMessage[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.room.message')
			.reverse()
			.map((event) => ({
				eventId: event.event_id,
				sender: event.sender,
				msgtype: typeof event.content['msgtype'] === 'string' ? event.content['msgtype'] : null,
				body: typeof event.content['body'] === 'string' ? event.content['body'] : null
			}));
	}

	// Each event of the room's timeline, oldest first.
	async fetchTimelineKinds(roomId: string): Promise<TimelineKind[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk.reverse().map((event) => ({
			type: event.type,
			stateKey: event.state_key ?? null,
			membership:
				typeof event.content['membership'] === 'string' ? event.content['membership'] : null
		}));
	}

	// The room's reactions that were not redacted, oldest first: a redacted one keeps no content.
	async fetchReactions(roomId: string): Promise<TimelineReaction[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.reaction')
			.reverse()
			.flatMap((event) => {
				const parsed = annotation.safeParse(event.content);
				if (!parsed.success) return [];
				const { event_id: relatesTo, key } = parsed.data['m.relates_to'];
				return [{ eventId: event.event_id, sender: event.sender, relatesTo, key }];
			});
	}

	// The room's redactions, oldest first: who redacted which event. The event a redaction names is
	// in its content from room version 11 and at the top of the event before.
	async fetchRedactions(roomId: string): Promise<TimelineRedaction[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.room.redaction')
			.reverse()
			.flatMap((event) => {
				const inContent = event.content['redacts'];
				const redacts = typeof inContent === 'string' ? inContent : event.redacts;
				return redacts === undefined
					? []
					: [{ eventId: event.event_id, sender: event.sender, redacts, content: event.content }];
			});
	}

	// The sender's m.room.message events in the room, oldest first, with their whole content.
	async fetchMessageContents(roomId: string, sender: string): Promise<TimelineContent[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter((event) => event.type === 'm.room.message' && event.sender === sender)
			.reverse()
			.map((event) => ({
				eventId: event.event_id,
				sentAt: event.origin_server_ts,
				content: event.content
			}));
	}

	// Uploads the content as the user, as a client does before it sends an image; its mxc URI.
	async uploadMedia(bytes: Uint8Array, contentType: string, fileName: string): Promise<string> {
		const url = new URL(`${this.#homeserverUrl}/_matrix/media/v3/upload`);
		url.searchParams.set('filename', fileName);
		if (this.#actsAs) url.searchParams.set('user_id', this.userId);
		const response = await fetch(url, {
			method: 'POST',
			headers: { authorization: `Bearer ${this.#accessToken}`, 'content-type': contentType },
			body: Buffer.from(bytes)
		});
		if (!response.ok) throw new Error(`The upload failed with ${response.status}`);
		return uploaded.parse(await response.json()).content_uri;
	}

	// The bytes of an mxc URI, through the authenticated media a client of the homeserver uses.
	async downloadMedia(contentUri: string): Promise<Buffer> {
		const { host, pathname } = new URL(contentUri.replace(/^mxc:/, 'https:'));
		const response = await fetch(
			`${this.#homeserverUrl}/_matrix/client/v1/media/download/${host}${pathname}`,
			{ headers: { authorization: `Bearer ${this.#accessToken}` } }
		);
		if (!response.ok) throw new Error(`The download failed with ${response.status}`);
		return Buffer.from(await response.arrayBuffer());
	}

	// The notices the sender posted in the room, oldest first, but for a portal room's opening notice,
	// which its own tests read with the room's other messages: the notices a test waits for are those
	// a message brings.
	async fetchNotices(roomId: string, sender: string): Promise<TimelineNotice[]> {
		const path = `/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=100`;
		const page = timeline.parse(await this.#request('GET', path, null));
		return page.chunk
			.filter(
				(event) =>
					event.type === 'm.room.message' &&
					event.sender === sender &&
					event.content['msgtype'] === 'm.notice' &&
					!OPENING_NOTICES.has(event.content['body'])
			)
			.reverse()
			.map((event) => {
				const relation = replyRelation.safeParse(event.content['m.relates_to']);
				return {
					eventId: event.event_id,
					body: typeof event.content['body'] === 'string' ? event.content['body'] : null,
					inReplyTo: relation.success ? relation.data['m.in_reply_to'].event_id : null
				};
			});
	}

	// The name a client shows for an event's sender: their display name in the room's state at that
	// event, or null when they have none there.
	async fetchSenderName(roomId: string, eventId: string): Promise<string | null> {
		const path = `/rooms/${encodeURIComponent(roomId)}/context/${encodeURIComponent(eventId)}?limit=0`;
		const context = eventContext.parse(await this.#request('GET', path, null));
		const member = context.state.find(
			(event) => event.type === 'm.room.member' && event.state_key === context.event.sender
		);
		const name = member?.content['displayname'];
		return typeof name === 'string' ? name : null;
	}

	#statePath(roomId: string, type: string, stateKey: string): string {
		return `/rooms/${encodeURIComponent(roomId)}/state/${encodeURIComponent(type)}/${encodeURIComponent(stateKey)}`;
	}

	async #request(method: string, path: string, body: object | null): Promise<unknown> {
		const url = new URL(`${this.#homeserverUrl}/_matrix/client/v3${path}`);
		if (this.#actsAs) url.searchParams.set('user_id', this.userId);
		const response = await fetch(url, {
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
