import { Appservice, LogService } from '@vector-im/matrix-bot-sdk';
import { z } from 'zod';

import type { Config } from '../config.js';
import { summarizeError, type LogIds } from '../infra/errors.js';
import { roomEventSchema, type EventContent } from './events.js';
import { makeRegistration } from './registration.js';

const REQUEST_TIMEOUT_MS = 15_000;

export interface HomeserverFailure {
	// A transient failure may pass on a later try; a permanent one never will.
	readonly kind: 'transient' | 'permanent';
	readonly status: number | null;
	readonly errcode: string | null;
}

export type HomeserverCallResult =
	{ readonly ok: true } | { readonly ok: false; readonly failure: HomeserverFailure };

export type HomeserverResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly failure: HomeserverFailure };

// A call that makes a room or an event: its id.
export type HomeserverIdResult = HomeserverResult<string>;

// What became of a ghost's display name. A homeserver may refuse it for good: Twake's platform
// refuses every change (Synapse's enable_set_displayname off), and the ghost keeps its localpart.
export type GhostNaming =
	{ readonly named: true } | { readonly named: false; readonly failure: HomeserverFailure };

const roomCreated = z.object({ room_id: z.string() }).transform((answer) => answer.room_id);
const eventSent = z.object({ event_id: z.string() }).transform((answer) => answer.event_id);
const eventFetched = roomEventSchema.pick({ type: true, content: true });
// A member event's content: its display name, and the other keys a change of name keeps.
const memberContent = z
	.object({ membership: z.string(), displayname: z.string().nullish() })
	.loose();

type MemberContent = z.infer<typeof memberContent>;

// The homeserver answered, but without the id the specification gives: the same call would get the
// same answer.
const UNEXPECTED_ANSWER: HomeserverFailure = { kind: 'permanent', status: null, errcode: null };

// The outbound half of the homeserver gateway: every call the bridge makes to the homeserver. The
// bridge bot makes those without a sender; a ghost, those that name it.
export interface HomeserverGateway {
	readonly botUserId: string;
	isBridgeUser(userId: string): boolean;
	joinRoom(roomId: string): Promise<HomeserverCallResult>;
	leaveRoom(roomId: string): Promise<HomeserverCallResult>;
	// The ghost invites the bridge bot to a room it is in.
	inviteBot(ghostUserId: string, roomId: string): Promise<HomeserverCallResult>;
	// A notice that answers an event replies to it.
	sendNotice(
		roomId: string,
		text: string,
		matrixTransactionId: string,
		inReplyTo: string | null
	): Promise<HomeserverCallResult>;
	// Registers the ghost unless it exists, and gives it the display name, which the homeserver may
	// refuse for good.
	ensureGhost(ghostUserId: string, displayName: string): Promise<HomeserverResult<GhostNaming>>;
	// Registers the bridge bot unless it exists; once it is, answers without a call. The homeserver
	// lets the bot act unregistered, but serves no profile for it, and a client reads a user's
	// profile before it opens a direct chat with them. The bot keeps its localpart as display name.
	ensureBot(): Promise<HomeserverCallResult>;
	// Gives the ghost the display name in the room, through its member event there, unless the event
	// shows it already: a homeserver that refuses the ghost a display name of its own accepts one
	// per room.
	ensureGhostRoomName(
		ghostUserId: string,
		roomId: string,
		displayName: string
	): Promise<HomeserverCallResult>;
	// A direct chat the ghost creates and names, inviting the user; its room id.
	createDirectRoom(
		ghostUserId: string,
		inviteeUserId: string,
		name: string
	): Promise<HomeserverIdResult>;
	// A text message the ghost sends; its event id.
	sendText(
		ghostUserId: string,
		roomId: string,
		text: string,
		matrixTransactionId: string
	): Promise<HomeserverIdResult>;
	// A room event, read as the ghost, which must be in the room. Its content lives in memory only.
	fetchEvent(
		ghostUserId: string,
		roomId: string,
		eventId: string
	): Promise<HomeserverResult<EventContent>>;
	isTokenAccepted(): Promise<boolean>;
}

// A failed call's status and errcode, for the log line of what it failed.
export function makeFailureIds(failure: HomeserverFailure, ids: LogIds): LogIds {
	return { ...ids, status: failure.status ?? 'none', errcode: failure.errcode ?? 'none' };
}

export function makeHomeserverGateway(config: Config): HomeserverGateway {
	silenceSdkLogs();
	// The SDK's own HTTP listener never starts: Fastify receives the transactions, so that their
	// ids commit with their effects. The SDK serves the calls to the homeserver only.
	const appservice = new Appservice({
		homeserverName: config.homeserverName,
		homeserverUrl: config.homeserverUrl,
		port: config.httpPort,
		bindAddress: config.httpHost,
		registration: makeRegistration(config)
	});
	const bot = appservice.botClient;

	// A call that names a ghost is made in the ghost's name, with the application service's token.
	const request = async (homeserverRequest: HomeserverRequest): Promise<HomeserverAnswer> => {
		const { method, path, body, ghostUserId } = homeserverRequest;
		const query = ghostUserId === null ? null : { user_id: ghostUserId };
		try {
			const answer: unknown = await bot.doRequest(method, path, query, body, REQUEST_TIMEOUT_MS);
			return { ok: true, answer };
		} catch (error: unknown) {
			return { ok: false, failure: classifyFailure(error) };
		}
	};
	const call = async (
		method: HomeserverRequest['method'],
		path: string,
		body: object | null,
		ghostUserId: string | null = null
	): Promise<HomeserverCallResult> => {
		const result = await request({ method, path, body, ghostUserId });
		return result.ok ? { ok: true } : result;
	};
	const requestParsed = async <T extends string | EventContent | MemberContent>(
		homeserverRequest: HomeserverRequest,
		schema: z.ZodType<T>
	): Promise<HomeserverResult<T>> => {
		const result = await request(homeserverRequest);
		if (!result.ok) return result;
		const parsed = schema.safeParse(result.answer);
		return parsed.success
			? { ok: true, value: parsed.data }
			: { ok: false, failure: UNEXPECTED_ANSWER };
	};

	// Registers a user of the bridge's namespace; one that exists already counts as registered.
	const ensureRegistered = async (userId: string): Promise<HomeserverCallResult> => {
		const registered = await call('POST', '/_matrix/client/v3/register', {
			type: 'm.login.application_service',
			username: getLocalpart(userId),
			inhibit_login: true
		});
		return !registered.ok && registered.failure.errcode === 'M_USER_IN_USE'
			? { ok: true }
			: registered;
	};
	let botRegistered = false;

	const room = (roomId: string): string => `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}`;
	const send = (roomId: string, matrixTransactionId: string): string =>
		`${room(roomId)}/send/m.room.message/${encodeURIComponent(matrixTransactionId)}`;

	return {
		botUserId: appservice.botUserId,
		isBridgeUser: (userId) => appservice.isNamespacedUser(userId),
		joinRoom: (roomId) => call('POST', `${room(roomId)}/join`, {}),
		leaveRoom: (roomId) => call('POST', `${room(roomId)}/leave`, {}),
		inviteBot: (ghostUserId, roomId) =>
			call('POST', `${room(roomId)}/invite`, { user_id: appservice.botUserId }, ghostUserId),
		// A reply names its event in m.relates_to, without the fallback that quotes it, which the
		// specification no longer asks for since v1.13 (Rich replies, matrix-org/matrix-spec
		// 974b0b7, read 2026-12-06).
		sendNotice: (roomId, text, matrixTransactionId, inReplyTo) =>
			call('PUT', send(roomId, matrixTransactionId), {
				msgtype: 'm.notice',
				body: text,
				...(inReplyTo === null
					? {}
					: { 'm.relates_to': { 'm.in_reply_to': { event_id: inReplyTo } } })
			}),
		ensureGhost: async (ghostUserId, displayName) => {
			const registered = await ensureRegistered(ghostUserId);
			if (!registered.ok) return registered;
			const named = await call(
				'PUT',
				`/_matrix/client/v3/profile/${encodeURIComponent(ghostUserId)}/displayname`,
				{ displayname: displayName },
				ghostUserId
			);
			if (named.ok) return { ok: true, value: { named: true } };
			return named.failure.kind === 'permanent'
				? { ok: true, value: { named: false, failure: named.failure } }
				: named;
		},
		ensureBot: async () => {
			if (botRegistered) return { ok: true };
			const registered = await ensureRegistered(appservice.botUserId);
			botRegistered = registered.ok;
			return registered;
		},
		ensureGhostRoomName: async (ghostUserId, roomId, displayName) => {
			const path = `${room(roomId)}/state/m.room.member/${encodeURIComponent(ghostUserId)}`;
			const member = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId },
				memberContent
			);
			if (!member.ok) return member;
			if (member.value.displayname === displayName) return { ok: true };
			// The membership read is written back: the homeserver takes another one as a join or a leave.
			return call('PUT', path, { ...member.value, displayname: displayName }, ghostUserId);
		},
		createDirectRoom: (ghostUserId, inviteeUserId, name) =>
			requestParsed(
				{
					method: 'POST',
					path: '/_matrix/client/v3/createRoom',
					body: { preset: 'private_chat', is_direct: true, invite: [inviteeUserId], name },
					ghostUserId
				},
				roomCreated
			),
		sendText: (ghostUserId, roomId, text, matrixTransactionId) =>
			requestParsed(
				{
					method: 'PUT',
					path: send(roomId, matrixTransactionId),
					body: { msgtype: 'm.text', body: text },
					ghostUserId
				},
				eventSent
			),
		fetchEvent: (ghostUserId, roomId, eventId) =>
			requestParsed(
				{
					method: 'GET',
					path: `${room(roomId)}/event/${encodeURIComponent(eventId)}`,
					body: null,
					ghostUserId
				},
				eventFetched
			),
		isTokenAccepted: async () => (await call('GET', '/_matrix/client/v3/account/whoami', null)).ok
	};
}

interface HomeserverRequest {
	readonly method: 'GET' | 'POST' | 'PUT';
	readonly path: string;
	readonly body: object | null;
	// The ghost the call is made as, or null for the bridge bot.
	readonly ghostUserId: string | null;
}

type HomeserverAnswer =
	| { readonly ok: true; readonly answer: unknown }
	| { readonly ok: false; readonly failure: HomeserverFailure };

function getLocalpart(userId: string): string {
	return userId.slice(1, userId.indexOf(':'));
}

function classifyFailure(error: unknown): HomeserverFailure {
	const { status, errcode } = summarizeError(error);
	// No status means the request did not complete. A 401 means the bridge's own token was
	// refused, which a corrected deployment fixes, never the call itself.
	const transient =
		status === null || status === 401 || status === 408 || status === 429 || status >= 500;
	return { kind: transient ? 'transient' : 'permanent', status, errcode };
}

// The SDK logs request and response bodies and user ids. The bridge logs each failure itself,
// with ids only.
function silenceSdkLogs(): void {
	const discard = (): void => undefined;
	LogService.setLogger({
		info: discard,
		warn: discard,
		error: discard,
		debug: discard,
		trace: discard
	});
}
