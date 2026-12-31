import { Appservice, LogService, MatrixClient } from '@vector-im/matrix-bot-sdk';
import { z } from 'zod';

import type { Config } from '../config.js';
import { CATALOGUES } from '../i18n/catalogue.js';
import type { Language } from '../i18n/languages.js';
import { summarizeError, type LogIds } from '../infra/errors.js';
import {
	DOUBLE_PUPPET_MARK,
	roomEventSchema,
	type EventContent,
	type FetchedEvent
} from './events.js';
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

// Who posts what the bridge relays from Teams, and edits it, reacts to it and takes it back: the
// ghost of the Teams user who did it, with the main registration's token, or the linked internal
// user who did it, in their name, with the double-puppeting registration's (#7), whose events
// carry the bridge's mark.
export type Poster =
	| { readonly kind: 'ghost'; readonly userId: string }
	| { readonly kind: 'internalUser'; readonly userId: string };

// The ghost as a poster, or the bridge bot, null, when there is no ghost: who reads a room's events.
export function makeGhostReader(ghostUserId: string | null): Poster | null {
	return ghostUserId === null ? null : { kind: 'ghost', userId: ghostUserId };
}

// Content a ghost uploads to the homeserver's media repository.
export interface MediaUpload {
	readonly bytes: Uint8Array;
	readonly contentType: string;
	readonly fileName: string;
}

// A file the ghost sends: an uploaded content, with its name, type and size.
export interface FileMessage {
	readonly contentUri: string;
	readonly fileName: string;
	readonly mimetype: string;
	readonly size: number;
}

// An image the ghost sends: an uploaded content, with what a client needs to show it before it
// downloads it.
export interface ImageMessage extends FileMessage {
	// The size to show the image at, when known.
	readonly width: number | null;
	readonly height: number | null;
}

// A Matrix user's file as the bridge downloads it: its bytes and type, or that it is larger than
// the bridge takes.
export type MediaDownload =
	| { readonly kind: 'downloaded'; readonly bytes: Uint8Array; readonly contentType: string }
	| { readonly kind: 'too_large' };

// A Matrix user's file as the homeserver streams it: its body, its type and length as the
// homeserver gives them, and the parameters of its disposition, such as its name.
export interface MediaStream {
	readonly body: ReadableStream<Uint8Array>;
	readonly contentType: string;
	readonly contentLength: string | null;
	readonly dispositionParameters: string;
}

// What became of a ghost's display name. A homeserver may refuse it for good: Twake's platform
// refuses every change (Synapse's enable_set_displayname off), and the ghost keeps its localpart.
export type GhostNaming =
	{ readonly named: true } | { readonly named: false; readonly failure: HomeserverFailure };

const roomCreated = z.object({ room_id: z.string() }).transform((answer) => answer.room_id);
const eventSent = z.object({ event_id: z.string() }).transform((answer) => answer.event_id);
const contentUploaded = z
	.object({ content_uri: z.string().startsWith('mxc://') })
	.transform((answer) => answer.content_uri);
const mediaConfig = z
	.object({ 'm.upload.size': z.number().int().nonnegative().nullish() })
	.transform((answer) => answer['m.upload.size'] ?? null);
// A bundled replacement without its content, as a homeserver that bundles a summary of it would
// give, reads as none rather than failing the read of the event.
const eventFetched = roomEventSchema
	.pick({ type: true, sender: true, content: true, redacts: true })
	.extend({
		origin_server_ts: z.number(),
		unsigned: z
			.object({
				'm.relations': z
					.object({
						'm.replace': z.object({ content: z.record(z.string(), z.unknown()) }).optional()
					})
					.optional()
			})
			.optional()
			.catch(undefined)
	})
	.transform(({ unsigned, origin_server_ts: postedAt, ...event }): FetchedEvent => ({
		...event,
		replacement: unsigned?.['m.relations']?.['m.replace']?.content ?? null,
		postedAt: new Date(postedAt)
	}));
// A page of the relations endpoint, an event among its events, and a reaction: who set it, and its
// key.
const relationsPage = z.object({ chunk: z.array(z.unknown()) });
const relatedEvent = z.object({ event_id: z.string() });
const annotation = z.object({
	event_id: z.string(),
	sender: z.string(),
	content: z.object({ 'm.relates_to': z.object({ key: z.string() }) })
});
// A member event's content: its display name and avatar, and the other keys a change of either
// keeps.
const memberContent = z
	.object({
		membership: z.string(),
		displayname: z.string().nullish(),
		avatar_url: z.string().nullish()
	})
	.loose();

type MemberContent = z.infer<typeof memberContent>;

// A room's power levels event's content, whose other keys a change of the levels the bridge sets
// keeps. A level the event does not name is the default of the Matrix specification's m.room.power_levels
// (matrix-org/matrix-spec a54c00c, read 2026-12-24).
const powerLevelsContent = z
	.object({
		users: z.record(z.string(), z.number()).optional(),
		users_default: z.number().optional(),
		events: z.record(z.string(), z.number()).optional(),
		invite: z.number().optional(),
		ban: z.number().optional(),
		redact: z.number().optional(),
		state_default: z.number().optional()
	})
	.loose();

type PowerLevelsContent = z.infer<typeof powerLevelsContent>;

// The level a linked internal user takes in a group's portal room: it invites, and it removes a
// member of a lower level, which the specification's kick level of 50 allows (the authorisation
// rules of room version 1, matrix-org/matrix-spec a54c00c, read 2026-12-24); the bridge bot, above,
// keeps the room.
const LINKED_USER_POWER_LEVEL = 50;
const BOT_POWER_LEVEL = 100;

// The power levels that give the linked internal users theirs and keep the rest of the room's
// powers at the bot's level, or null when the room's levels are so already. An event type that
// anyone in the room may send stays so: a homeserver may list some at 0 in the rooms it creates
// (Synapse's default_power_level_content_override, configuration manual, v1.160.0, read
// 2026-12-24), and the ghosts, at the default level, send the chat's messages.
function makeMemberRights(
	current: PowerLevelsContent,
	linkedUserIds: readonly string[]
): PowerLevelsContent | null {
	const users = { ...current.users };
	const events = { ...current.events };
	const anyoneLevel = current.users_default ?? 0;
	let isChanged =
		current.invite !== LINKED_USER_POWER_LEVEL ||
		current.ban !== BOT_POWER_LEVEL ||
		current.redact !== BOT_POWER_LEVEL ||
		current.state_default !== BOT_POWER_LEVEL;
	for (const userId of linkedUserIds) {
		if ((users[userId] ?? 0) >= LINKED_USER_POWER_LEVEL) continue;
		users[userId] = LINKED_USER_POWER_LEVEL;
		isChanged = true;
	}
	for (const [eventType, level] of Object.entries(events)) {
		if (level <= anyoneLevel || level >= BOT_POWER_LEVEL) continue;
		events[eventType] = BOT_POWER_LEVEL;
		isChanged = true;
	}
	if (!isChanged) return null;
	return {
		...current,
		users,
		events,
		invite: LINKED_USER_POWER_LEVEL,
		ban: BOT_POWER_LEVEL,
		redact: BOT_POWER_LEVEL,
		state_default: BOT_POWER_LEVEL
	};
}

// The power levels that give the bridge bot level 100, which a 1:1's ghost does before it leaves the
// room it created, or null when the bot holds it already. The rest of the room's powers stay as
// the ghost, the room's creator, set them at its creation.
function makeBotPower(current: PowerLevelsContent, botUserId: string): PowerLevelsContent | null {
	if ((current.users?.[botUserId] ?? 0) >= BOT_POWER_LEVEL) return null;
	return { ...current, users: { ...current.users, [botUserId]: BOT_POWER_LEVEL } };
}

// A room's avatar event's content: its image, if any.
const roomAvatarContent = z.object({ url: z.string().nullish() });

type RoomAvatarContent = z.infer<typeof roomAvatarContent>;

// A room's name event's content: its name, which is none when the event gives an absent, null or
// empty one (Matrix specification, matrix-org/matrix-spec main, m.room.name, read 2026-12-24).
const roomNameContent = z.object({ name: z.string().nullish() });

type RoomNameContent = z.infer<typeof roomNameContent>;

// What the gateway reads in the homeserver's answers: an id, or an event's content.
type AnswerContent =
	string | EventContent | MemberContent | RoomAvatarContent | RoomNameContent | PowerLevelsContent;

// A room's member events, as the members endpoint lists them: each one's user and membership; an
// event of another shape is left out.
const membersPage = z.object({ chunk: z.array(z.unknown()) });
const memberEvent = z.object({
	state_key: z.string(),
	sender: z.string(),
	content: z.object({ membership: z.string() })
});

// A room's state events, as the state endpoint lists them: each one's type, state key and sender,
// and a member event's membership.
const roomState = z.array(
	z.object({
		type: z.string(),
		state_key: z.string(),
		sender: z.string(),
		content: z.object({ membership: z.string().nullish() })
	})
);

type StateEvent = z.infer<typeof roomState>[number];

// Who the homeserver took the caller for.
const whoAmI = z.object({ user_id: z.string() });

// The rooms a user is in: "The ID of each room in which the user has `joined` membership" (Get
// joined rooms, matrix-org/matrix-spec main, data/api/client-server/list_joined_rooms.yaml, read
// 2026-12-26). An application service reads it for any user of its namespaces, as it makes any
// call of the Client-Server API but those of account management: "The user specified in the query
// string must be covered by one of the application service's `user` namespaces" (Application
// Service API, Identity assertion, v1.20, read 2026-12-26).
const joinedRoomsPage = z.object({ joined_rooms: z.array(z.string()) });

// A session the homeserver opened: its access token.
const sessionOpened = z
	.object({ access_token: z.string().min(1) })
	.transform((answer) => answer.access_token);

// A room member, by the membership its member event gives, join, invite, leave, ban or knock, and
// who set it: a member who left sets their own, and one removed has it set by whoever removed them.
export interface RoomMembership {
	readonly userId: string;
	readonly membership: string;
	readonly setBy: string;
}

// The homeserver answered, but without the id the specification gives: the same call would get the
// same answer.
const UNEXPECTED_ANSWER: HomeserverFailure = { kind: 'permanent', status: null, errcode: null };

// A room created by a user outside the bridge's namespace, as whom the bridge cannot act: the same
// call would fail the same way.
const FOREIGN_ROOM: HomeserverFailure = { kind: 'permanent', status: null, errcode: null };

// The outbound half of the homeserver gateway: every call the bridge makes to the homeserver. The
// bridge bot makes those without a sender; a ghost, those that name it.
export interface HomeserverGateway {
	readonly botUserId: string;
	isBridgeUser(userId: string): boolean;
	joinRoom(roomId: string): Promise<HomeserverCallResult>;
	leaveRoom(roomId: string): Promise<HomeserverCallResult>;
	// The ghost invites the bridge bot to a room it is in.
	inviteBot(ghostUserId: string, roomId: string): Promise<HomeserverCallResult>;
	// A notice that answers an event replies to it; its event id. A message sent with a time carries
	// it as its origin_server_ts, as a portal room's history does (#98); without one, the
	// homeserver's.
	sendNotice(
		roomId: string,
		text: string,
		matrixTransactionId: string,
		inReplyTo: string | null,
		sentAt: Date | null
	): Promise<HomeserverIdResult>;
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
	// Gives the ghost the avatar in the room, through its member event there, as its name: an mxc URI
	// of content the ghost uploaded, or null to take the avatar away.
	ensureGhostRoomAvatar(
		ghostUserId: string,
		roomId: string,
		avatarUrl: string | null
	): Promise<HomeserverCallResult>;
	// The ghost gives a portal room it created the avatar, or takes it away for null, unless the room
	// shows it so already.
	ensurePortalRoomAvatar(
		ghostUserId: string,
		roomId: string,
		avatarUrl: string | null
	): Promise<HomeserverCallResult>;
	// The bridge bot, which created a group's portal room and holds its power, gives the room the name
	// unless it shows it already; true when it renamed the room. A state event is overwritten by the
	// next of its type and key and its PUT takes no transaction id, so a call that goes again after a
	// lost answer finds the name set (Matrix specification, matrix-org/matrix-spec main, Send a state
	// event to the given room, read 2026-12-24).
	ensurePortalRoomName(roomId: string, name: string): Promise<HomeserverResult<boolean>>;
	// The portal room of a 1:1 Teams chat, a direct chat the ghost creates and names, inviting the
	// user; its room id.
	createDirectRoom(
		ghostUserId: string,
		inviteeUserId: string,
		name: string,
		teamsChatId: string
	): Promise<HomeserverIdResult>;
	// The portal room of a Teams group chat, which the bridge bot creates and names, inviting the
	// users; its room id.
	createGroupRoom(
		name: string,
		inviteeUserIds: readonly string[],
		teamsChatId: string
	): Promise<HomeserverIdResult>;
	// A direct chat the bridge bot creates with the user, unencrypted, inviting them, where only the
	// bot may turn encryption on (#271); its room id.
	createBotDirectChat(userId: string): Promise<HomeserverIdResult>;
	// The ghost joins a room it is invited to; one it is in already, it stays in as it is.
	joinRoomAsGhost(ghostUserId: string, roomId: string): Promise<HomeserverCallResult>;
	// The ghost leaves a room it is in, or declines its invite into one.
	leaveRoomAsGhost(ghostUserId: string, roomId: string): Promise<HomeserverCallResult>;
	// The bridge bot invites the user to a room it created, or a 1:1's whose ghost gave it the room's
	// power (giveBotPower), or removes them from it.
	inviteToRoom(roomId: string, userId: string): Promise<HomeserverCallResult>;
	// The ghost invites the user to a 1:1's room that it created and holds the power of.
	inviteToRoomAsGhost(
		ghostUserId: string,
		roomId: string,
		userId: string
	): Promise<HomeserverCallResult>;
	kickFromRoom(roomId: string, userId: string): Promise<HomeserverCallResult>;
	// The bridge bot, which holds the room's power levels as its creator, lets a group's linked
	// internal users invite people and remove those of a lower level, by giving them power level 50,
	// and keeps anything else from them: the room's name, topic and avatar, the redaction of another's
	// message and a ban stay the bot's, as they were at the default power level 0 (#15). A level
	// already given stands and a room already so is left as it is, so that the call serves a room
	// again, as one opened before.
	ensureMemberRights(
		roomId: string,
		linkedUserIds: readonly string[]
	): Promise<HomeserverCallResult>;
	// Takes the person out of a room the bridge created, as the room's creator, which the room's
	// state names (#12). The bridge bot reads that state as a member. The creator is the ghost of a
	// 1:1, where the bot, at the default power level 0, cannot kick, which takes 50 (black-box run,
	// 2026-12-16), or the bot of a group. A creator that has left the room, as a 1:1's ghost does for
	// the user who linked, no longer acts there: "If the sender's current membership state is not
	// join, reject" (Matrix specification v1.20, authorisation rule 5 of room version 11 and rule 6
	// of room version 12, whose pages show no update date, read 2026-12-25). The bot acts then,
	// which holds the room's power by that time (giveBotPower). It withdraws an invite, and removes a
	// member who joined, as one who joined meanwhile; a person already out calls nothing more.
	takeOutOfRoom(roomId: string, person: string): Promise<HomeserverCallResult>;
	// The ghost that created a 1:1's room, before it leaves it for the user who linked (#17), gives the
	// bridge bot the room's power, level 100, unless the bot holds it already: the bot invites,
	// removes people, redacts and renames there from then on, and the ghost, which leaves, no longer
	// acts there. A sender may give a level up to its own, "If the new value is greater than the
	// sender's current power level, reject" (same pages, rule 9.9.1 of room version 11 and rule
	// 10.10.1 of room version 12, read 2026-12-25), which the creator meets: it alone may change the
	// room's power levels (black-box suite, 2026-12-16).
	giveBotPower(creatorGhostId: string, roomId: string): Promise<HomeserverCallResult>;
	// The room's members, read as the bridge bot, which must be in the room.
	listRoomMembers(roomId: string): Promise<HomeserverResult<readonly RoomMembership[]>>;
	// Whether the bridge bot is in the room and the room is a portal room that this bridge opened, as
	// its state tells: the bridge created it, and marked it with its Teams chat. A direct chat that the
	// bot opened has no such mark.
	isInPortalRoom(roomId: string): Promise<HomeserverResult<boolean>>;
	// A replacement of the poster's own text message with a new text; its event id. It names the
	// message it replaces, never a replacement, with the same sender and type (Event replacements,
	// v1.19, read 2026-12-13); its body, a star before the text as the specification's examples
	// show, is the fallback a client that does not apply it shows.
	sendTextEdit(
		poster: Poster,
		roomId: string,
		eventId: string,
		text: string,
		matrixTransactionId: string
	): Promise<HomeserverIdResult>;
	// A text message the poster sends, in reply to an event or to none, at a time as sendNotice; its
	// event id.
	sendText(
		poster: Poster,
		roomId: string,
		text: string,
		matrixTransactionId: string,
		inReplyTo: string | null,
		sentAt: Date | null
	): Promise<HomeserverIdResult>;
	// A text message written in the internal user's name at their request, which the bridge does not mark
	// as its own: the homeserver gives it back to the bridge as one they typed, for the send queue to
	// take to Teams (#591). Its event id.
	writeAsUser(
		matrixUserId: string,
		roomId: string,
		text: string,
		matrixTransactionId: string
	): Promise<HomeserverIdResult>;
	// Content the poster uploads; its mxc URI.
	uploadMedia(poster: Poster, upload: MediaUpload): Promise<HomeserverResult<string>>;
	// The content an mxc URI names, up to the given size, through the authenticated media a client
	// uses, with the application service's token. The homeserver checks no room membership for it:
	// the caller downloads only what an event of a portal room names.
	downloadMedia(contentUri: string, maxBytes: number): Promise<HomeserverResult<MediaDownload>>;
	// The same content, as the homeserver streams it, whatever its size. The time limit covers the
	// homeserver's answer, not its body, which takes as long as the file does.
	openMedia(contentUri: string): Promise<HomeserverResult<MediaStream>>;
	// The largest upload the homeserver takes, in bytes, as its media configuration names it, or
	// null when it names none.
	fetchUploadLimit(): Promise<HomeserverResult<number | null>>;
	// An image the poster sends, as an m.image, in reply to an event or to none, at a time as
	// sendNotice; its event id.
	sendImage(
		poster: Poster,
		roomId: string,
		image: ImageMessage,
		matrixTransactionId: string,
		inReplyTo: string | null,
		sentAt: Date | null
	): Promise<HomeserverIdResult>;
	// A file the poster sends, as an m.file, in reply to an event or to none, at a time as
	// sendNotice; its event id.
	sendFile(
		poster: Poster,
		roomId: string,
		file: FileMessage,
		matrixTransactionId: string,
		inReplyTo: string | null,
		sentAt: Date | null
	): Promise<HomeserverIdResult>;
	// A reaction the poster sets on an event of the room, as an m.reaction; its event id.
	sendReaction(
		poster: Poster,
		roomId: string,
		eventId: string,
		key: string,
		matrixTransactionId: string
	): Promise<HomeserverIdResult>;
	// The replacements of an event of the room, read as the reader or as the bridge bot for null: a
	// redaction of the event leaves them, "the subsequent edits are not actually redacted
	// themselves" (Matrix specification v1.19, Event replacements, read 2026-12-13).
	listReplacementIds(
		reader: Poster | null,
		roomId: string,
		eventId: string
	): Promise<HomeserverResult<readonly string[]>>;
	// The event of the poster's reaction with the key to an event of the room, or null for none.
	findReactionEvent(
		poster: Poster,
		roomId: string,
		eventId: string,
		key: string
	): Promise<HomeserverResult<string | null>>;
	// The poster redacts one of its own events of the room, or the bridge bot, for null, any event of a
	// room it created, which it holds the power over (#428).
	redactEvent(
		poster: Poster | null,
		roomId: string,
		eventId: string,
		matrixTransactionId: string
	): Promise<HomeserverCallResult>;
	// A room event, read as the reader, or as the bridge bot for null, which must be in the room. Its
	// content lives in memory only.
	fetchEvent(
		reader: Poster | null,
		roomId: string,
		eventId: string
	): Promise<HomeserverResult<FetchedEvent>>;
	isTokenAccepted(): Promise<boolean>;
	// The user the homeserver takes the bridge for when it asks who it is in the internal user's
	// name, with the double-puppeting registration's token. A refusal fails for good, a 401 too: the
	// homeserver then loaded no registration with the token, which only the bridge admin mends.
	fetchDoublePuppetUserId(matrixUserId: string): Promise<HomeserverResult<string>>;
	// The rooms the internal user has joined, read in their name with the double-puppeting
	// registration's token, in one call whatever their number (#436); a failure is classified as the
	// user's id is.
	fetchJoinedRooms(matrixUserId: string): Promise<HomeserverResult<readonly string[]>>;
	// A room's name, as the bridge bot reads it, which must be in the room; null for a room that has
	// none, or an empty one. The name of a room holds Teams users' display names: the caller keeps
	// it in memory only.
	fetchRoomName(roomId: string): Promise<HomeserverResult<string | null>>;
	// Whether the room is encrypted, as the ghost given, or the bridge bot for null, reads its state:
	// it holds an encryption event then (#12).
	isRoomEncrypted(ghostUserId: string | null, roomId: string): Promise<HomeserverResult<boolean>>;
	// Whether the user has a Matrix account, as the bridge bot reads their profile, which a missing
	// account has no row for: the homeserver answers 404, `M_UNKNOWN` on the black-box suite's
	// Synapse and not `M_NOT_FOUND`, so the status tells. It accepts an invite for a missing account,
	// which therefore proves nothing (#37).
	hasMatrixAccount(userId: string): Promise<HomeserverResult<boolean>>;
	// The member's membership in the room, as the ghost given, or the bridge bot for null, reads
	// it: null when the room holds no member event of theirs.
	fetchMembership(
		ghostUserId: string | null,
		roomId: string,
		memberUserId: string
	): Promise<HomeserverResult<string | null>>;
	// The internal user joins a room they are invited to, in their name, with the double-puppeting
	// registration's token (#7).
	joinRoomAsUser(matrixUserId: string, roomId: string): Promise<HomeserverCallResult>;
	// The room joins the internal user's direct chats with the other user, in their name, unless it
	// is there already: the list is read, then written whole, the one way the specification gives to
	// change it (#7).
	ensureDirectRoom(
		matrixUserId: string,
		otherUserId: string,
		roomId: string
	): Promise<HomeserverCallResult>;
	// The homeserver's client well-known (Matrix specification v1.19, Well-known URI), read with no
	// credential: its body as JSON. A homeserver of Twake Chat names the organization's Twake Chat
	// server in it. The call ends with the signal, as well as with the gateway's own time limit.
	fetchClientWellKnown(signal: AbortSignal): Promise<HomeserverResult<unknown>>;
	// A session of the bridge bot's own, for a server other than the homeserver, to which the
	// application service's token must never go: the bot signs in as its application service does
	// (the login type of the specification's Application Service API) under the device given, so
	// that its sessions do not pile up at the homeserver; the session's access token.
	signInBot(deviceId: string, signal: AbortSignal): Promise<HomeserverResult<string>>;
	// Ends a session of the bridge bot, which deletes its device.
	signOutBot(accessToken: string, signal: AbortSignal): Promise<HomeserverCallResult>;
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
	const doublePuppetClient = new MatrixClient(config.homeserverUrl, config.doublePuppetToken);
	// A call in the internal user's name, with the double-puppeting registration's token.
	const callAsUser = async (
		method: HomeserverRequest['method'],
		path: string,
		matrixUserId: string,
		body: object | null
	): Promise<HomeserverAnswer> => {
		const answered = await callWith(doublePuppetClient, method, path, matrixUserId, body);
		return answered.ok ? answered : { ok: false, failure: failAsUser(answered.failure) };
	};

	// A call that names a ghost is made in the ghost's name, with the application service's token.
	const request = async ({
		method,
		path,
		body,
		ghostUserId
	}: HomeserverRequest): Promise<HomeserverAnswer> =>
		callWith(bot, method, path, ghostUserId, body);
	const call = async (
		method: HomeserverRequest['method'],
		path: string,
		body: object | null,
		ghostUserId: string | null = null
	): Promise<HomeserverCallResult> => {
		return toCallResult(await request({ method, path, body, ghostUserId }));
	};
	const parseAnswer = <T extends AnswerContent>(
		result: HomeserverAnswer,
		schema: z.ZodType<T>
	): HomeserverResult<T> => {
		if (!result.ok) return result;
		const parsed = schema.safeParse(result.answer);
		return parsed.success
			? { ok: true, value: parsed.data }
			: { ok: false, failure: UNEXPECTED_ANSWER };
	};
	const requestParsed = async <T extends AnswerContent>(
		homeserverRequest: HomeserverRequest,
		schema: z.ZodType<T>
	): Promise<HomeserverResult<T>> => parseAnswer(await request(homeserverRequest), schema);
	// A call made as the poster, or as the bridge bot for null: a ghost's with the application
	// service's token, an internal user's with the double-puppeting registration's, whose content
	// the bridge marks as its own (#7).
	const requestAs = async (
		poster: Poster | null,
		method: HomeserverRequest['method'],
		path: string,
		content: object | null
	): Promise<HomeserverAnswer> => {
		if (poster?.kind !== 'internalUser') {
			return request({ method, path, body: content, ghostUserId: poster?.userId ?? null });
		}
		const marked = content === null ? null : { ...content, [DOUBLE_PUPPET_MARK]: true };
		return callAsUser(method, path, poster.userId, marked);
	};

	// The room's state events, which the bridge bot reads as a member of the room.
	const fetchRoomState = async (roomId: string): Promise<HomeserverResult<StateEvent[]>> => {
		const listed = await request({
			method: 'GET',
			path: `${room(roomId)}/state`,
			body: null,
			ghostUserId: null
		});
		if (!listed.ok) return listed;
		const state = roomState.safeParse(listed.answer);
		return state.success
			? { ok: true, value: state.data }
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
	// The ghost's member event in the room, with the key set to the value, or left out for null,
	// unless the event shows it so already. The membership read is written back: the homeserver
	// takes another one as a join or a leave.
	const ensureGhostMember = async (
		ghostUserId: string,
		roomId: string,
		key: 'displayname' | 'avatar_url',
		value: string | null
	): Promise<HomeserverCallResult> => {
		const path = `${room(roomId)}/state/m.room.member/${encodeURIComponent(ghostUserId)}`;
		const member = await requestParsed(
			{ method: 'GET', path, body: null, ghostUserId },
			memberContent
		);
		if (!member.ok) return member;
		if ((member.value[key] ?? null) === value) return { ok: true };
		const { [key]: _replaced, ...others } = member.value;
		return call('PUT', path, value === null ? others : { ...others, [key]: value }, ghostUserId);
	};
	// An application service gives an event a time of its own with the ts parameter, which sets its
	// origin_server_ts on a send, since the specification's v1.3, and which Synapse reads only from an
	// application service (docs/research/2026-12-07-beyond-plain-text.md, C.2).
	const send = (roomId: string, matrixTransactionId: string, sentAt: Date | null = null): string =>
		`${room(roomId)}/send/m.room.message/${encodeURIComponent(matrixTransactionId)}${
			sentAt === null ? '' : `?ts=${String(sentAt.getTime())}`
		}`;
	// The poster sends the event's content: a message, a replacement of one, a reaction. The ts
	// parameter holds for a ghost and for an internal user: each is an application service.
	const sendAs = async (
		poster: Poster,
		path: string,
		content: object
	): Promise<HomeserverIdResult> =>
		parseAnswer(await requestAs(poster, 'PUT', path, content), eventSent);

	return {
		botUserId: appservice.botUserId,
		isBridgeUser: (userId) => appservice.isNamespacedUser(userId),
		joinRoom: (roomId) => call('POST', `${room(roomId)}/join`, {}),
		leaveRoom: (roomId) => call('POST', `${room(roomId)}/leave`, {}),
		inviteBot: (ghostUserId, roomId) =>
			call('POST', `${room(roomId)}/invite`, { user_id: appservice.botUserId }, ghostUserId),
		sendNotice: (roomId, text, matrixTransactionId, inReplyTo, sentAt) =>
			requestParsed(
				{
					method: 'PUT',
					path: send(roomId, matrixTransactionId, sentAt),
					body: { msgtype: 'm.notice', body: text, ...makeReplyRelation(inReplyTo) },
					ghostUserId: null
				},
				eventSent
			),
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
		ensureGhostRoomName: (ghostUserId, roomId, displayName) =>
			ensureGhostMember(ghostUserId, roomId, 'displayname', displayName),
		ensureGhostRoomAvatar: (ghostUserId, roomId, avatarUrl) =>
			ensureGhostMember(ghostUserId, roomId, 'avatar_url', avatarUrl),
		// A room without an avatar answers its read M_NOT_FOUND (black-box suite, 2026-12-14); an avatar
		// event without a url, as one that took the avatar away, shows none either.
		ensurePortalRoomAvatar: async (ghostUserId, roomId, avatarUrl) => {
			const path = `${room(roomId)}/state/m.room.avatar`;
			const current = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId },
				roomAvatarContent
			);
			if (!current.ok && current.failure.errcode !== 'M_NOT_FOUND') return current;
			const shownUrl = current.ok ? (current.value.url ?? null) : null;
			if (shownUrl === avatarUrl) return { ok: true };
			return call('PUT', path, avatarUrl === null ? {} : { url: avatarUrl }, ghostUserId);
		},
		// A room without a name event answers its read M_NOT_FOUND: "The room has no state with the
		// given type or key" (Matrix specification, matrix-org/matrix-spec main, Get the state
		// identified by the type and key, read 2026-12-24), as one without an avatar does.
		ensurePortalRoomName: async (roomId, name) => {
			const path = `${room(roomId)}/state/m.room.name`;
			const current = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId: null },
				roomNameContent
			);
			if (!current.ok && current.failure.errcode !== 'M_NOT_FOUND') return current;
			if (current.ok && current.value.name === name) return { ok: true, value: false };
			const renamed = await call('PUT', path, { name });
			return renamed.ok ? { ok: true, value: true } : renamed;
		},
		createDirectRoom: (ghostUserId, inviteeUserId, name, teamsChatId) =>
			requestParsed(
				{
					method: 'POST',
					path: '/_matrix/client/v3/createRoom',
					body: {
						...makePortalRoomBody(teamsChatId, appservice.botUserId, config.bridgeLanguage),
						is_direct: true,
						invite: [inviteeUserId],
						name
					},
					ghostUserId
				},
				roomCreated
			),
		// The room's members stay the bot, the ghosts and the chat's linked internal users (#14).
		createGroupRoom: (name, inviteeUserIds, teamsChatId) =>
			requestParsed(
				{
					method: 'POST',
					path: '/_matrix/client/v3/createRoom',
					body: {
						...makePortalRoomBody(teamsChatId, appservice.botUserId, config.bridgeLanguage),
						invite: [...inviteeUserIds],
						name
					},
					ghostUserId: null
				},
				roomCreated
			),
		// The private_chat preset, as for a 1:1's portal room, leaves the user at the default level,
		// which cannot turn encryption on (black-box suite), where trusted_private_chat gives invitees
		// the creator's level. The room has no encryption event unless the homeserver encrypts the
		// rooms it creates by default, as Synapse's encryption_enabled_by_default_for_room_type can.
		createBotDirectChat: (userId) =>
			requestParsed(
				{
					method: 'POST',
					path: '/_matrix/client/v3/createRoom',
					body: { preset: 'private_chat', is_direct: true, invite: [userId] },
					ghostUserId: null
				},
				roomCreated
			),
		// A join of a ghost already in the room, as after a restart, gives its member event the ghost's
		// own profile, whose name is its localpart where the homeserver refuses it a display name: the
		// name and the avatar it held in the room go (development platform, 2026-12-15). The ghost reads
		// its member event first, and joins only a room it is not in; a read that fails for good leaves
		// the join to tell.
		joinRoomAsGhost: async (ghostUserId, roomId) => {
			const path = `${room(roomId)}/state/m.room.member/${encodeURIComponent(ghostUserId)}`;
			const member = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId },
				memberContent
			);
			if (member.ok && member.value.membership === 'join') return { ok: true };
			if (!member.ok && member.failure.kind === 'transient') return member;
			return call('POST', `${room(roomId)}/join`, {}, ghostUserId);
		},
		leaveRoomAsGhost: (ghostUserId, roomId) =>
			call('POST', `${room(roomId)}/leave`, {}, ghostUserId),
		inviteToRoom: (roomId, userId) => call('POST', `${room(roomId)}/invite`, { user_id: userId }),
		inviteToRoomAsGhost: (ghostUserId, roomId, userId) =>
			call('POST', `${room(roomId)}/invite`, { user_id: userId }, ghostUserId),
		kickFromRoom: (roomId, userId) => call('POST', `${room(roomId)}/kick`, { user_id: userId }),
		ensureMemberRights: async (roomId, linkedUserIds) => {
			const path = `${room(roomId)}/state/m.room.power_levels`;
			const current = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId: null },
				powerLevelsContent
			);
			if (!current.ok) return current;
			const given = makeMemberRights(current.value, linkedUserIds);
			return given === null ? { ok: true } : call('PUT', path, given);
		},
		giveBotPower: async (creatorGhostId, roomId) => {
			const path = `${room(roomId)}/state/m.room.power_levels`;
			const current = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId: creatorGhostId },
				powerLevelsContent
			);
			if (!current.ok) return current;
			const given = makeBotPower(current.value, appservice.botUserId);
			return given === null ? { ok: true } : call('PUT', path, given, creatorGhostId);
		},
		takeOutOfRoom: async (roomId, person) => {
			const state = await fetchRoomState(roomId);
			if (!state.ok) return state;
			// Every room's state holds its creation event, whose sender created the room.
			const creator = state.value.find(({ type }) => type === 'm.room.create')?.sender;
			if (creator === undefined) return { ok: false, failure: UNEXPECTED_ANSWER };
			if (!appservice.isNamespacedUser(creator)) return { ok: false, failure: FOREIGN_ROOM };
			const membershipOf = (userId: string): string | null | undefined =>
				state.value.find(
					({ type, state_key: stateKey }) => type === 'm.room.member' && stateKey === userId
				)?.content.membership;
			const membership = membershipOf(person);
			if (membership !== 'invite' && membership !== 'join') return { ok: true };
			// A creator that left the room acts no more there: the bot does, at the level it was given.
			const isCreatorGhostJoined =
				creator !== appservice.botUserId && membershipOf(creator) === 'join';
			return call(
				'POST',
				`${room(roomId)}/kick`,
				{ user_id: person },
				isCreatorGhostJoined ? creator : null
			);
		},
		listRoomMembers: async (roomId) => {
			const listed = await request({
				method: 'GET',
				path: `${room(roomId)}/members`,
				body: null,
				ghostUserId: null
			});
			if (!listed.ok) return listed;
			const page = membersPage.safeParse(listed.answer);
			if (!page.success) return { ok: false, failure: UNEXPECTED_ANSWER };
			const members = page.data.chunk.flatMap((raw): RoomMembership[] => {
				const event = memberEvent.safeParse(raw);
				return event.success
					? [
							{
								userId: event.data.state_key,
								membership: event.data.content.membership,
								setBy: event.data.sender
							}
						]
					: [];
			});
			return { ok: true, value: members };
		},
		isInPortalRoom: async (roomId) => {
			const state = await fetchRoomState(roomId);
			if (!state.ok) return state.failure.status === 403 ? { ok: true, value: false } : state;
			// A bot that left the room still reads its state: the homeserver refuses it only to one who
			// "weren't previously a member of the room" (matrix-org/matrix-spec a54c00c, rooms.yaml, read
			// 2026-12-29).
			const isIn = state.value.some(
				({ type, state_key: stateKey, content }) =>
					type === 'm.room.member' &&
					stateKey === appservice.botUserId &&
					content.membership === 'join'
			);
			const isOwn = state.value.some(
				({ type, sender }) => type === 'm.room.create' && appservice.isNamespacedUser(sender)
			);
			const isMarked = state.value.some(
				({ type, state_key: stateKey }) =>
					type === BRIDGE_INFO_TYPES[0] && stateKey.startsWith(BRIDGE_INFO_KEY_PREFIX)
			);
			return { ok: true, value: isIn && isOwn && isMarked };
		},
		sendTextEdit: (poster, roomId, eventId, text, matrixTransactionId) =>
			sendAs(poster, send(roomId, matrixTransactionId), {
				msgtype: 'm.text',
				body: `* ${text}`,
				'm.new_content': { msgtype: 'm.text', body: text },
				'm.relates_to': { rel_type: 'm.replace', event_id: eventId }
			}),
		sendText: (poster, roomId, text, matrixTransactionId, inReplyTo, sentAt) =>
			sendAs(poster, send(roomId, matrixTransactionId, sentAt), {
				msgtype: 'm.text',
				body: text,
				...makeReplyRelation(inReplyTo)
			}),
		writeAsUser: async (matrixUserId, roomId, text, matrixTransactionId) =>
			parseAnswer(
				await callAsUser('PUT', send(roomId, matrixTransactionId), matrixUserId, {
					msgtype: 'm.text',
					body: text
				}),
				eventSent
			),
		// The upload takes the poster's user_id, as every call of an application service does, and its
		// bytes as they are (Content repository, v1.19, read 2026-12-06:
		// docs/research/2026-12-06-media-both-ways.md, C.1).
		uploadMedia: async (poster, upload) => {
			const client = poster.kind === 'ghost' ? bot : doublePuppetClient;
			try {
				const answer: unknown = await client.doRequest(
					'POST',
					'/_matrix/media/v3/upload',
					{ user_id: poster.userId, filename: upload.fileName },
					Buffer.from(upload.bytes),
					REQUEST_TIMEOUT_MS,
					false,
					upload.contentType
				);
				const parsed = contentUploaded.safeParse(answer);
				return parsed.success
					? { ok: true, value: parsed.data }
					: { ok: false, failure: UNEXPECTED_ANSWER };
			} catch (error: unknown) {
				const failure = classifyFailure(error);
				return {
					ok: false,
					failure: poster.kind === 'ghost' ? failure : failAsUser(failure)
				};
			}
		},
		downloadMedia: (contentUri, maxBytes) => fetchMedia(config, contentUri, maxBytes),
		openMedia: (contentUri) => openMediaStream(config, contentUri),
		// m.upload.size of the media configuration a client reads, which a reverse proxy may undercut
		// (docs/research/2026-12-06-media-both-ways.md, C.1): an upload it refuses is refused for good.
		fetchUploadLimit: async () => {
			const answered = await request({
				method: 'GET',
				path: '/_matrix/client/v1/media/config',
				body: null,
				ghostUserId: null
			});
			if (!answered.ok) return answered;
			const parsed = mediaConfig.safeParse(answered.answer);
			return parsed.success
				? { ok: true, value: parsed.data }
				: { ok: false, failure: UNEXPECTED_ANSWER };
		},
		// The body is the image's file name, without a caption: the message's text goes as a message
		// of its own. The size to show the image at is info's w and h (m.image, v1.19, read 2026-12-06:
		// the media note, C.3).
		sendImage: (poster, roomId, image, matrixTransactionId, inReplyTo, sentAt) =>
			sendAs(poster, send(roomId, matrixTransactionId, sentAt), {
				msgtype: 'm.image',
				body: image.fileName,
				url: image.contentUri,
				info: {
					mimetype: image.mimetype,
					size: image.size,
					...(image.width === null ? {} : { w: image.width }),
					...(image.height === null ? {} : { h: image.height })
				},
				...makeReplyRelation(inReplyTo)
			}),
		// The body is the file's name, and so is its filename, so that no client takes the body for a
		// caption: "If the filename is present, and its value is different than body, then body is
		// considered to be a caption, otherwise body is a filename." (m.file, v1.19, read 2026-12-06:
		// the media note, C.3).
		sendFile: (poster, roomId, file, matrixTransactionId, inReplyTo, sentAt) =>
			sendAs(poster, send(roomId, matrixTransactionId, sentAt), {
				msgtype: 'm.file',
				body: file.fileName,
				filename: file.fileName,
				url: file.contentUri,
				info: { mimetype: file.mimetype, size: file.size },
				...makeReplyRelation(inReplyTo)
			}),
		// A reaction annotates its event with its key: an m.reaction whose m.relates_to has the
		// rel_type m.annotation, the event_id and the key (Matrix specification v1.19, Reactions, read
		// 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, C.3).
		sendReaction: (poster, roomId, eventId, key, matrixTransactionId) =>
			sendAs(poster, `${room(roomId)}/send/m.reaction/${encodeURIComponent(matrixTransactionId)}`, {
				'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key }
			}),
		// A message's few edits fit the first page of the relations endpoint.
		listReplacementIds: async (reader, roomId, eventId) => {
			const listed = await requestAs(
				reader,
				'GET',
				`/_matrix/client/v1/rooms/${encodeURIComponent(roomId)}/relations/${encodeURIComponent(eventId)}/m.replace?limit=100`,
				null
			);
			if (!listed.ok) return listed;
			const page = relationsPage.safeParse(listed.answer);
			if (!page.success) return { ok: false, failure: UNEXPECTED_ANSWER };
			const replacementIds = page.data.chunk.flatMap((raw) => {
				const event = relatedEvent.safeParse(raw);
				return event.success ? [event.data.event_id] : [];
			});
			return { ok: true, value: replacementIds };
		},
		// The annotations of an event, as the relations endpoint lists them (Matrix specification
		// v1.19, Relationships, read 2026-12-07): a 1:1's few reactions fit its first page.
		findReactionEvent: async (poster, roomId, eventId, key) => {
			const listed = await requestAs(
				poster,
				'GET',
				`/_matrix/client/v1/rooms/${encodeURIComponent(roomId)}/relations/${encodeURIComponent(eventId)}/m.annotation/m.reaction?limit=100`,
				null
			);
			if (!listed.ok) return listed;
			const page = relationsPage.safeParse(listed.answer);
			if (!page.success) return { ok: false, failure: UNEXPECTED_ANSWER };
			// A redacted reaction keeps no key, and is not the one sought.
			const found = page.data.chunk.find((raw) => {
				const reaction = annotation.safeParse(raw);
				return (
					reaction.success &&
					reaction.data.sender === poster.userId &&
					reaction.data.content['m.relates_to'].key === key
				);
			});
			const event = annotation.safeParse(found);
			return { ok: true, value: event.success ? event.data.event_id : null };
		},
		redactEvent: async (poster, roomId, eventId, matrixTransactionId) =>
			toCallResult(
				await requestAs(
					poster,
					'PUT',
					`${room(roomId)}/redact/${encodeURIComponent(eventId)}/${encodeURIComponent(matrixTransactionId)}`,
					{}
				)
			),
		fetchEvent: async (reader, roomId, eventId) =>
			parseAnswer(
				await requestAs(
					reader,
					'GET',
					`${room(roomId)}/event/${encodeURIComponent(eventId)}`,
					null
				),
				eventFetched
			),
		isTokenAccepted: async () => (await call('GET', WHO_AM_I_PATH, null)).ok,
		fetchDoublePuppetUserId: async (matrixUserId) => {
			const answered = await callAsUser('GET', WHO_AM_I_PATH, matrixUserId, null);
			if (!answered.ok) return answered;
			const parsed = whoAmI.safeParse(answered.answer);
			return parsed.success
				? { ok: true, value: parsed.data.user_id }
				: { ok: false, failure: UNEXPECTED_ANSWER };
		},
		fetchJoinedRooms: async (matrixUserId) => {
			const answered = await callAsUser(
				'GET',
				'/_matrix/client/v3/joined_rooms',
				matrixUserId,
				null
			);
			if (!answered.ok) return answered;
			const parsed = joinedRoomsPage.safeParse(answered.answer);
			return parsed.success
				? { ok: true, value: parsed.data.joined_rooms }
				: { ok: false, failure: UNEXPECTED_ANSWER };
		},
		// A room without a name event answers its read M_NOT_FOUND, as for the room's rename.
		fetchRoomName: async (roomId) => {
			const read = await requestParsed(
				{ method: 'GET', path: `${room(roomId)}/state/m.room.name`, body: null, ghostUserId: null },
				roomNameContent
			);
			if (read.ok) {
				const { name } = read.value;
				return {
					ok: true,
					value: name === undefined || name === null || name === '' ? null : name
				};
			}
			return read.failure.errcode === 'M_NOT_FOUND' ? { ok: true, value: null } : read;
		},
		isRoomEncrypted: async (ghostUserId, roomId) => {
			const path = `${room(roomId)}/state/m.room.encryption/`;
			const read = await request({ method: 'GET', path, body: null, ghostUserId });
			if (read.ok) return { ok: true, value: true };
			return read.failure.errcode === 'M_NOT_FOUND' ? { ok: true, value: false } : read;
		},
		hasMatrixAccount: async (userId) => {
			const read = await request({
				method: 'GET',
				path: `/_matrix/client/v3/profile/${encodeURIComponent(userId)}`,
				body: null,
				ghostUserId: null
			});
			if (read.ok) return { ok: true, value: true };
			return read.failure.status === 404 ? { ok: true, value: false } : read;
		},
		fetchMembership: async (ghostUserId, roomId, memberUserId) => {
			const path = `${room(roomId)}/state/m.room.member/${encodeURIComponent(memberUserId)}`;
			const member = await requestParsed(
				{ method: 'GET', path, body: null, ghostUserId },
				memberContent
			);
			if (member.ok) return { ok: true, value: member.value.membership };
			return member.failure.errcode === 'M_NOT_FOUND' ? { ok: true, value: null } : member;
		},
		joinRoomAsUser: async (matrixUserId, roomId) =>
			toCallResult(await callAsUser('POST', `${room(roomId)}/join`, matrixUserId, {})),
		ensureDirectRoom: async (matrixUserId, otherUserId, roomId) => {
			const path = `/_matrix/client/v3/user/${encodeURIComponent(matrixUserId)}/account_data/m.direct`;
			const read = await callAsUser('GET', path, matrixUserId, null);
			if (!read.ok && read.failure.errcode !== 'M_NOT_FOUND') return read;
			const parsed = directChats.safeParse(read.ok ? read.answer : {});
			if (!parsed.success) return { ok: false, failure: UNEXPECTED_ANSWER };
			const direct = parsed.data;
			const rooms = direct[otherUserId] ?? [];
			if (rooms.includes(roomId)) return { ok: true };
			return toCallResult(
				await callAsUser('PUT', path, matrixUserId, {
					...direct,
					[otherUserId]: [...rooms, roomId]
				})
			);
		},
		fetchClientWellKnown: (signal) =>
			fetchJsonFromHomeserver(config, '/.well-known/matrix/client', { method: 'GET' }, signal),
		signInBot: async (deviceId, signal) => {
			const answered = await fetchJsonFromHomeserver(
				config,
				'/_matrix/client/v3/login',
				{
					method: 'POST',
					headers: {
						authorization: `Bearer ${config.asToken}`,
						'content-type': 'application/json'
					},
					body: JSON.stringify({
						type: 'm.login.application_service',
						identifier: { type: 'm.id.user', user: config.botLocalpart },
						device_id: deviceId
					})
				},
				signal
			);
			if (!answered.ok) return answered;
			const session = sessionOpened.safeParse(answered.value);
			return session.success
				? { ok: true, value: session.data }
				: { ok: false, failure: UNEXPECTED_ANSWER };
		},
		signOutBot: async (accessToken, signal) => {
			const ended = await fetchJsonFromHomeserver(
				config,
				'/_matrix/client/v3/logout',
				{
					method: 'POST',
					headers: {
						authorization: `Bearer ${accessToken}`,
						'content-type': 'application/json'
					},
					body: '{}'
				},
				signal
			);
			return ended.ok ? { ok: true } : ended;
		}
	};
}

// Every portal room is the bridge's own (#12, ADR 0003), unencrypted since its creation sends no
// encryption event.
function makePortalRoomBody(
	teamsChatId: string,
	botUserId: string,
	language: Language
): Record<string, unknown> {
	return {
		preset: 'private_chat',
		// With the bridge information, what the room says of itself, in the bridge's language.
		topic: CATALOGUES[language].bot.portalRoomTopic,
		// Its creator, the ghost of a 1:1 or the bridge bot of a group, alone invites: with the preset's
		// own power levels, any member could (black-box suite, 2026-12-12). The homeserver's default
		// power levels already keep for the creator alone the power to encrypt the room and to change
		// its power levels (black-box suite, 2026-12-16).
		power_level_content_override: { invite: 100 },
		initial_state: [
			{ type: 'm.room.join_rules', state_key: '', content: { join_rule: 'invite' } },
			// A member reads the room from their invite, which the bridge sends as it brings them in.
			// From their join instead, an internal user the homeserver refused to join in their name (#7)
			// never read the messages posted while they stayed invited (black-box suite, 2026-12-16).
			{
				type: 'm.room.history_visibility',
				state_key: '',
				content: { history_visibility: 'invited' }
			},
			...makeBridgeInfoState(teamsChatId, botUserId)
		]
	};
}

const BRIDGE_INFO_TYPES = ['m.bridge', 'uk.half-shot.bridge'] as const;
const BRIDGE_INFO_KEY_PREFIX = 'com.linagora.twake_teams_connect://msteams/';

// The bridge information of MSC2346, under the proposal's type, m.bridge, and under
// uk.half-shot.bridge, which the proposal, still open, lets a bridge use in its place
// (matrix-org/matrix-spec-proposals#2346 at commit 4991806, read 2026-12-16): a client may read
// either. Its state key is unique per chat, as the proposal asks, in the form it suggests.
function makeBridgeInfoState(teamsChatId: string, botUserId: string): Record<string, unknown>[] {
	const content = {
		bridgebot: botUserId,
		protocol: { id: 'msteams', displayname: 'Microsoft Teams' },
		channel: { id: teamsChatId }
	};
	const stateKey = `${BRIDGE_INFO_KEY_PREFIX}${encodeURIComponent(teamsChatId)}`;
	return BRIDGE_INFO_TYPES.map((type) => ({
		type,
		state_key: stateKey,
		content
	}));
}

// A call whose answer the caller does not read: its success, or its failure.
function toCallResult(answer: HomeserverAnswer): HomeserverCallResult {
	return answer.ok ? { ok: true } : answer;
}

// The failure of a call in an internal user's name, with the double-puppeting registration's
// token: a 401 fails for good, as the homeserver then loaded no registration with the token, which
// only the bridge admin mends.
function failAsUser(failure: HomeserverFailure): HomeserverFailure {
	return failure.status === 401 ? { ...failure, kind: 'permanent' } : failure;
}

// A user's direct chats, by the user each is with: their rooms.
const directChats = z.record(z.string(), z.array(z.string()));

const WHO_AM_I_PATH = '/_matrix/client/v3/account/whoami';

// One call to the homeserver with the client's token, in the name of the user given, if any: its
// answer, or its failure classified. The SDK replaces a path's query string with the query it is
// given: the path's own parameters, as a page's limit or a send's ts, join the user_id there.
async function callWith(
	client: MatrixClient,
	method: HomeserverRequest['method'],
	pathWithQuery: string,
	userId: string | null,
	body: object | null
): Promise<HomeserverAnswer> {
	const queryStart = pathWithQuery.indexOf('?');
	const path = queryStart === -1 ? pathWithQuery : pathWithQuery.slice(0, queryStart);
	const params: Record<string, string> =
		queryStart === -1
			? {}
			: Object.fromEntries(new URLSearchParams(pathWithQuery.slice(queryStart + 1)));
	if (userId !== null) params['user_id'] = userId;
	const query = Object.keys(params).length === 0 ? null : params;
	try {
		const answer: unknown = await client.doRequest(method, path, query, body, REQUEST_TIMEOUT_MS);
		return { ok: true, answer };
	} catch (error: unknown) {
		return { ok: false, failure: classifyFailure(error) };
	}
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

// One call to the homeserver outside the SDK, for the paths the SDK's client does not serve with
// the credential the call needs. It follows no redirect, which would carry the credential to another
// address, and ends with the signal or the gateway's time limit. Its answer is the JSON body, or
// null when the body is none; a failure is classified.
async function fetchJsonFromHomeserver(
	config: Config,
	path: string,
	init: RequestInit,
	signal: AbortSignal
): Promise<HomeserverResult<unknown>> {
	try {
		const response = await fetch(`${config.homeserverUrl.replace(/\/+$/u, '')}${path}`, {
			...init,
			redirect: 'error',
			signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)])
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { ok: false, failure: classifyStatus(response.status) };
		}
		const body: unknown = await response.json().catch(() => null);
		return { ok: true, value: body };
	} catch {
		return { ok: false, failure: { kind: 'transient', status: null, errcode: null } };
	}
}

// The unauthenticated download endpoints are frozen since v1.12, and Synapse answers 404 there for
// media stored since it turned authenticated media on: a client downloads under
// /_matrix/client/v1/media/, following redirects (docs/research/2026-12-06-media-both-ways.md,
// C.2). A file larger than the bridge takes is not read further than that.
async function fetchMedia(
	config: Config,
	contentUri: string,
	maxBytes: number
): Promise<HomeserverResult<MediaDownload>> {
	const url = makeMediaDownloadUrl(config, contentUri);
	if (url === null) return { ok: false, failure: UNEXPECTED_ANSWER };
	try {
		const response = await fetch(url, {
			headers: { authorization: `Bearer ${config.asToken}` },
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { ok: false, failure: classifyStatus(response.status) };
		}
		const declared = Number(response.headers.get('content-length') ?? Number.NaN);
		if (declared > maxBytes) {
			await response.body?.cancel();
			return { ok: true, value: { kind: 'too_large' } };
		}
		const bytes = await fetchBodyUpTo(response, maxBytes);
		if (bytes === null) return { ok: true, value: { kind: 'too_large' } };
		const [mediaType = ''] = (response.headers.get('content-type') ?? '').split(';');
		return {
			ok: true,
			value: { kind: 'downloaded', bytes, contentType: mediaType.trim().toLowerCase() }
		};
	} catch {
		return { ok: false, failure: { kind: 'transient', status: null, errcode: null } };
	}
}

async function openMediaStream(
	config: Config,
	contentUri: string
): Promise<HomeserverResult<MediaStream>> {
	const url = makeMediaDownloadUrl(config, contentUri);
	if (url === null) return { ok: false, failure: UNEXPECTED_ANSWER };
	const answered = new AbortController();
	const timer = setTimeout(() => answered.abort(), REQUEST_TIMEOUT_MS);
	try {
		const response = await fetch(url, {
			headers: { authorization: `Bearer ${config.asToken}` },
			signal: answered.signal
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { ok: false, failure: classifyStatus(response.status) };
		}
		if (response.body === null) return { ok: false, failure: UNEXPECTED_ANSWER };
		const { headers } = response;
		const disposition = headers.get('content-disposition') ?? '';
		const parametersStart = disposition.indexOf(';');
		return {
			ok: true,
			value: {
				body: response.body,
				contentType: headers.get('content-type') ?? 'application/octet-stream',
				// fetch decodes a compressed body, whose length is no longer the one given.
				contentLength: headers.has('content-encoding') ? null : headers.get('content-length'),
				dispositionParameters: parametersStart === -1 ? '' : disposition.slice(parametersStart)
			}
		};
	} catch {
		return { ok: false, failure: { kind: 'transient', status: null, errcode: null } };
	} finally {
		clearTimeout(timer);
	}
}

// The download URL of an mxc URI, or null for one the bridge does not download.
export function makeMediaDownloadUrl(
	config: Pick<Config, 'homeserverUrl'>,
	contentUri: string
): string | null {
	const match = MXC_URI.exec(contentUri);
	if (match === null) return null;
	const [, serverName = '', mediaId = ''] = match;
	return `${config.homeserverUrl}/_matrix/client/v1/media/download/${encodeURIComponent(serverName)}/${encodeURIComponent(mediaId)}`;
}

// A failed call made outside the SDK: only the status tells what kind of failure it was.
function classifyStatus(status: number): HomeserverFailure {
	const transient = status === 401 || status === 408 || status === 429 || status >= 500;
	return { kind: transient ? 'transient' : 'permanent', status, errcode: null };
}

// The bridge downloads an mxc URI only when its server name and its media id hold none but the
// characters Synapse gives them, and its server name begins with none of its dots: the address made
// of them stays under the homeserver's media path, whatever an event's content holds.
const MXC_URI = /^mxc:\/\/([A-Za-z0-9:[\]-][A-Za-z0-9.:[\]-]*)\/([A-Za-z0-9_-]+)$/;

// The body's bytes, or null once they pass the limit.
async function fetchBodyUpTo(response: Response, maxBytes: number): Promise<Uint8Array | null> {
	const reader = response.body?.getReader();
	if (reader === undefined) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		total += read.value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(read.value);
	}
	return Buffer.concat(chunks);
}

function getLocalpart(userId: string): string {
	return userId.slice(1, userId.indexOf(':'));
}

// A reply names its event in m.relates_to, without the fallback that quotes it, which the
// specification no longer asks for since v1.13 (Rich replies, matrix-org/matrix-spec 974b0b7, read
// 2026-12-06).
function makeReplyRelation(inReplyTo: string | null): Record<string, unknown> {
	return inReplyTo === null ? {} : { 'm.relates_to': { 'm.in_reply_to': { event_id: inReplyTo } } };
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
