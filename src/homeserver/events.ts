import { z } from 'zod';

const transactionSchema = z.object({ events: z.array(z.unknown()) });

export const roomEventSchema = z.object({
	type: z.string(),
	room_id: z.string(),
	event_id: z.string(),
	sender: z.string(),
	state_key: z.string().optional(),
	content: z.record(z.string(), z.unknown()),
	// A redaction's event, at the top of the event before room version 11.
	redacts: z.string().optional()
});

export type RoomEvent = z.infer<typeof roomEventSchema>;

// What a room event carries, whoever sent it.
export type EventContent = Pick<RoomEvent, 'type' | 'sender' | 'content' | 'redacts'>;

// A room event as the homeserver serves it, with the content of the latest replacement it bundles,
// or null: "servers should not replace the content with that of the replacement event", and give
// "the most recent valid replacement event" under unsigned m.relations m.replace (Matrix
// specification v1.19, Event replacements, read 2026-12-13).
export type FetchedEvent = EventContent & {
	readonly replacement: Readonly<Record<string, unknown>> | null;
	// When it was posted, by its sender's homeserver.
	readonly postedAt: Date;
};

// The text the room shows of a text message or an emote: its latest replacement's, or its own; null
// for another event.
export function findShownText(event: FetchedEvent): string | null {
	const original = findMessageText(event);
	if (original === null) return null;
	const replaced = z
		.object({ 'm.new_content': z.object({ body: z.string() }) })
		.safeParse(event.replacement);
	return replaced.success ? replaced.data['m.new_content'].body : original.text;
}

export interface RoomEventIds {
	readonly roomId: string;
	readonly eventId: string;
	readonly sender: string;
}

export interface InviteEvent extends RoomEventIds {
	readonly kind: 'invite';
	readonly invitee: string;
	readonly isDirect: boolean;
}

// A member who left the room by another's act, as a member removed or an invite withdrawn: a leave
// whose sender is not the one who left (matrix-org/matrix-spec a54c00c, m.room.member, read
// 2026-12-24).
export interface MemberRemovalEvent extends RoomEventIds {
	readonly kind: 'memberRemoval';
	readonly removed: string;
}

// The body of a text message or an emote, which lives in memory only: it is never stored or logged.
export interface MessageText {
	readonly kind: 'text' | 'emote';
	readonly text: string;
	// The event a reply answers, null for a message that answers none. A reply's text may start with
	// a fallback that quotes the message it answers.
	readonly inReplyTo: string | null;
}

export interface TextEvent extends RoomEventIds, MessageText {
	readonly kind: 'text';
}

export interface EmoteEvent extends RoomEventIds, MessageText {
	readonly kind: 'emote';
}

// An image a Matrix user sends, unencrypted: the content to download, what its event says of it,
// and its caption, empty for none. Its body is a caption when the event names its file apart: "If
// the filename is present, and its value is different than body, then body is considered to be a
// caption" (m.image, v1.19, read 2026-12-06: docs/research/2026-12-06-media-both-ways.md, C.3). Its
// name is a file's, for an image past the 3 MB the bridge sends to Teams, which crosses as a file
// does.
export interface MatrixImage {
	readonly kind: 'image';
	readonly contentUri: string;
	readonly name: string;
	readonly mimetype: string | null;
	readonly size: number | null;
	readonly caption: string;
	readonly inReplyTo: string | null;
}

export interface ImageEvent extends RoomEventIds, MatrixImage {}

// A file a Matrix user sends, unencrypted, an m.file, an m.video or an m.audio: the content to
// serve, its name, its size when the event gives one, and its caption, empty for none. Its name is
// its filename, or else its body, which the specification recommends "be the filename of the
// original upload"; its body is a caption by the rule of an image's (m.file, v1.19, read
// 2026-12-06: docs/research/2026-12-06-media-both-ways.md, C.3), which m.video and m.audio follow
// too (matrix-org/matrix-spec a083d4e, their event schemas, read 2026-12-12).
export interface MatrixFile {
	readonly kind: 'file';
	readonly contentUri: string;
	readonly name: string;
	readonly size: number | null;
	readonly caption: string;
	readonly inReplyTo: string | null;
}

export interface FileEvent extends RoomEventIds, MatrixFile {}

// A poll a Matrix user starts: its question and its answers, each on one line, in the order the room
// shows them. It crosses as a text (#120), since the bridge can post in Teams, in a user's name, no
// card that people vote in (docs/research/2026-12-31-polls-in-teams.md).
export interface MatrixPoll {
	readonly kind: 'poll';
	readonly question: string;
	readonly answers: readonly string[];
	readonly inReplyTo: string | null;
}

export interface PollEvent extends RoomEventIds, MatrixPoll {}

// What a file URL can serve: a file, or an image past what the bridge sends to Teams.
export type MatrixMedia = MatrixImage | MatrixFile;

// What a Matrix user writes that the bridge carries to Teams.
export type OutgoingMessage = MessageText | MatrixImage | MatrixFile | MatrixPoll;

// A reaction a Matrix user sets on an event: the event it annotates and its key.
export interface MatrixReaction {
	readonly kind: 'reaction';
	readonly relatesTo: string;
	readonly key: string;
}

// A redaction: the event it takes back, such as a reaction.
export interface MatrixRedaction {
	readonly kind: 'redaction';
	readonly redacts: string;
}

// What a Matrix user changes of an event that the bridge may carry to Teams.
export type OutgoingChange = MatrixReaction | MatrixRedaction;

export interface ReactionEvent extends RoomEventIds, MatrixReaction {}

export interface RedactionEvent extends RoomEventIds, MatrixRedaction {}

// An edit a Matrix user makes of a message, with the event it replaces. It reaches Teams through
// the send queue where the tenant consented to the permission the sign-in lacks
// (docs/research/2026-12-07-beyond-plain-text.md, B.4, and "Result of R18, 2026-12-25"); the bridge
// bot tells the user when it does not (#11, #404).
export interface MatrixEdit {
	readonly kind: 'edit';
	readonly replaces: string;
}

export interface EditEvent extends RoomEventIds, MatrixEdit {}

// A message of a type the bridge does not carry to Teams, which the bridge bot answers (#11).
export interface MatrixOtherMessage {
	readonly kind: 'other';
}

export interface OtherMessageEvent extends RoomEventIds, MatrixOtherMessage {}

// The room's encryption turned on, after which the bridge relays a portal room no more (#12).
export interface EncryptionEvent extends RoomEventIds {
	readonly kind: 'encryption';
}

export type InboundEvent =
	| InviteEvent
	| MemberRemovalEvent
	| EncryptionEvent
	| TextEvent
	| EmoteEvent
	| ImageEvent
	| FileEvent
	| PollEvent
	| ReactionEvent
	| RedactionEvent
	| EditEvent
	| OtherMessageEvent;

export interface ParsedTransaction {
	// The ids of all its events, those the bridge has no use for included.
	readonly eventIds: readonly string[];
	readonly events: readonly InboundEvent[];
	readonly ignored: number;
}

// The key the bridge sets to true in the content of each event it sends in a linked internal
// user's name (#7), as the mautrix bridges mark theirs, so that the event, which comes back to it in
// a transaction as one of the user's, never goes to Teams again.
export const DOUBLE_PUPPET_MARK = 'com.linagora.twake_teams_connect.double_puppet';

// Reads the events the bridge acts on; any other event, its own marked one included, or a
// malformed one, is counted and left.
export function parseTransaction(body: unknown): ParsedTransaction | null {
	const transaction = transactionSchema.safeParse(body);
	if (!transaction.success) return null;
	const eventIds: string[] = [];
	const events: InboundEvent[] = [];
	for (const raw of transaction.data.events) {
		const event = roomEventSchema.safeParse(raw);
		if (!event.success) continue;
		eventIds.push(event.data.event_id);
		const inbound = toInboundEvent(event.data);
		if (inbound !== null) events.push(inbound);
	}
	return { eventIds, events, ignored: transaction.data.events.length - events.length };
}

function toInboundEvent(event: RoomEvent): InboundEvent | null {
	if (event.content[DOUBLE_PUPPET_MARK] === true) return null;
	const ids: RoomEventIds = {
		roomId: event.room_id,
		eventId: event.event_id,
		sender: event.sender
	};
	if (
		event.type === 'm.room.member' &&
		event.state_key !== undefined &&
		event.content['membership'] === 'invite'
	) {
		return {
			kind: 'invite',
			...ids,
			invitee: event.state_key,
			isDirect: event.content['is_direct'] === true
		};
	}
	if (
		event.type === 'm.room.member' &&
		event.state_key !== undefined &&
		event.state_key !== event.sender &&
		event.content['membership'] === 'leave'
	) {
		return { kind: 'memberRemoval', ...ids, removed: event.state_key };
	}
	if (event.type === 'm.room.encryption' && event.state_key === '') {
		return { kind: 'encryption', ...ids };
	}
	const message =
		findOutgoingMessage(event) ?? findOutgoingChange(event) ?? findUncarriedEvent(event);
	return message === null ? null : { ...ids, ...message };
}

// An edit replaces an event named by an m.replace relation (Matrix specification v1.19, Event
// replacements, read 2026-12-13). A location, an m.room.message of msgtype m.location, a sticker, an
// m.sticker event, which the specification's Instant Messaging and Sticker Messages modules name
// (v1.19, its table of contents read 2026-12-13), and a poll whose question or answers the bridge
// cannot read are messages it does not carry. A message redacted before it reached the bridge says
// nothing any more.
function findUncarriedEvent(event: EventContent): MatrixEdit | MatrixOtherMessage | null {
	if (event.type === 'm.sticker') return { kind: 'other' };
	if (!isMessageEvent(event) || isRedactedMessage(event)) return null;
	const replaced = replacementSchema.safeParse(event.content['m.relates_to']);
	if (replaced.success) return { kind: 'edit', replaces: replaced.data.event_id };
	const isCarriedType =
		event.type === 'm.room.message' && event.content['msgtype'] !== 'm.location';
	return isCarriedType ? null : { kind: 'other' };
}

const replacementSchema = z.object({ rel_type: z.literal('m.replace'), event_id: z.string() });

// What an edit carries to Teams: the event it replaces and what that event becomes, its
// `m.new_content`, which a message's content reads as: a text, an emote, an image or a file with its
// caption, or a poll (Matrix specification v1.19, Event replacements, read 2026-12-13). Null for an
// event that is no edit, and for an edit a redaction emptied.
export interface OutgoingEdit {
	readonly replaces: string;
	readonly content: OutgoingMessage;
}

export function findOutgoingEdit(event: EventContent): OutgoingEdit | null {
	if (!isMessageEvent(event)) return null;
	const replaced = replacementSchema.safeParse(event.content['m.relates_to']);
	const newContent = z.record(z.string(), z.unknown()).safeParse(event.content['m.new_content']);
	if (!replaced.success || !newContent.success) return null;
	const content = findOutgoingMessage({ ...event, content: newContent.data });
	return content === null ? null : { replaces: replaced.data.event_id, content };
}

// The types of a poll's start: MSC3381 names it m.poll.start and, for the rooms whose version does
// not hold the stable type, which is every room version so far, org.matrix.msc3381.poll.start (merged
// 2023-12-05, read 2026-12-31).
const POLL_TYPES: ReadonlySet<string> = new Set(['m.poll.start', 'org.matrix.msc3381.poll.start']);

// Whether the event is of a type that holds a message the bridge may carry, a poll's start included.
export function isMessageEvent({ type }: EventContent): boolean {
	return type === 'm.room.message' || POLL_TYPES.has(type);
}

// A reaction annotates its event with its key, an m.annotation (Matrix specification v1.19,
// Reactions, read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, C.3). A redaction
// names its event in its content from room version 11 and at the top of the event before; the
// homeserver adds each to the other room versions' events ("Client should look for the redacts key
// under content", room version 11, matrix-org/matrix-spec, read 2026-12-07).
export function findOutgoingChange(event: EventContent): OutgoingChange | null {
	if (event.type === 'm.reaction') {
		const parsed = annotationSchema.safeParse(event.content['m.relates_to']);
		if (!parsed.success) return null;
		return { kind: 'reaction', relatesTo: parsed.data.event_id, key: parsed.data.key };
	}
	if (event.type !== 'm.room.redaction') return null;
	const inContent = event.content['redacts'];
	const redacts = typeof inContent === 'string' ? inContent : event.redacts;
	return redacts === undefined ? null : { kind: 'redaction', redacts };
}

const annotationSchema = z.object({
	rel_type: z.literal('m.annotation'),
	event_id: z.string(),
	key: z.string()
});

// Whether a redaction emptied the message: "The content object must also be stripped of all keys,
// unless it is one of the following event types", which neither m.room.message nor a poll's start is
// among (Matrix specification v1.19, Room version 11, Redactions, read 2026-12-13). A notice, which
// holds no message the bridge sends, still holds its keys.
export function isRedactedMessage(event: EventContent): boolean {
	return isMessageEvent(event) && Object.keys(event.content).length === 0;
}

// A text message, an emote, an image, a file or a poll, other than an edit.
export function findOutgoingMessage(event: EventContent): OutgoingMessage | null {
	const { content } = event;
	if (POLL_TYPES.has(event.type)) return isEdit(content) ? null : findPoll(content);
	if (event.type === 'm.room.message' && content['msgtype'] === 'm.image') {
		return isEdit(content) ? null : findImage(content);
	}
	if (event.type === 'm.room.message' && FILE_MSGTYPES.has(content['msgtype'])) {
		return isEdit(content) ? null : findFile(content);
	}
	return findMessageText(event);
}

// A video and a sound are files the guest account cannot attach either: they reach Teams at their
// file URL (ADR 0008).
const FILE_MSGTYPES: ReadonlySet<unknown> = new Set(['m.file', 'm.video', 'm.audio']);

// An encrypted image names its file in `file` rather than `url`: portal rooms stay unencrypted.
function findImage(content: Readonly<Record<string, unknown>>): MatrixImage | null {
	const media = findMedia(content);
	return media === null ? null : { kind: 'image', ...media };
}

function findFile(content: Readonly<Record<string, unknown>>): MatrixFile | null {
	const media = findMedia(content);
	if (media === null) return null;
	const { contentUri, name, size, caption, inReplyTo } = media;
	return { kind: 'file', contentUri, name, size, caption, inReplyTo };
}

// What a media event gives the bridge: its content; its name, the filename or else the body; the
// type and size its info gives; the caption its body is when the filename differs from it; and
// the event it replies to.
interface MediaContent {
	readonly contentUri: string;
	readonly name: string;
	readonly mimetype: string | null;
	readonly size: number | null;
	readonly caption: string;
	readonly inReplyTo: string | null;
}

function findMedia(content: Readonly<Record<string, unknown>>): MediaContent | null {
	const url = content['url'];
	if (typeof url !== 'string' || !url.startsWith('mxc://')) return null;
	const body = typeof content['body'] === 'string' ? content['body'] : '';
	const fileName = typeof content['filename'] === 'string' ? content['filename'] : null;
	const info = mediaInfoSchema.safeParse(content['info']);
	return {
		contentUri: url,
		name: fileName ?? body,
		mimetype: info.success ? (info.data.mimetype ?? null) : null,
		size: info.success ? (info.data.size ?? null) : null,
		caption: fileName !== null && fileName !== body ? body : '',
		inReplyTo: findInReplyTo(content)
	};
}

// What a media event's info gives the bridge; a field of another type reads as absent.
const mediaInfoSchema = z.object({
	mimetype: z.string().optional().catch(undefined),
	size: z.number().int().nonnegative().optional().catch(undefined)
});

// MSC3381 gives a poll's start two shapes (merged 2023-12-05, read 2026-12-31): the question and the
// answers under the unstable type, which Twake Chat's web client and its mobile app send, or under
// m.poll. "The array is truncated to 20 maximum options."
const MAX_POLL_ANSWERS = 20;

function findPoll(content: Readonly<Record<string, unknown>>): MatrixPoll | null {
	const poll = pollSchema.safeParse(content['org.matrix.msc3381.poll.start'] ?? content['m.poll']);
	if (!poll.success) return null;
	const question = findPollText(poll.data.question);
	const answers = poll.data.answers
		.slice(0, MAX_POLL_ANSWERS)
		.map(findPollText)
		.filter((answer) => answer !== null);
	if (question === null || answers.length === 0) return null;
	return { kind: 'poll', question, answers, inReplyTo: findInReplyTo(content) };
}

const pollSchema = z.object({ question: z.unknown(), answers: z.array(z.unknown()) });

// The text of a question or of an answer: one string in the unstable shape, and in the stable one a
// list of the same text in several types, whose plain one names its type or none.
const pollTextSchema = z.object({
	'org.matrix.msc1767.text': z.string().optional(),
	'm.text': z.array(z.object({ body: z.string(), mimetype: z.string().optional() })).optional()
});

// On one line, as a client shows it, so that each answer keeps a line of its own; null for none.
function findPollText(part: unknown): string | null {
	const parsed = pollTextSchema.safeParse(part);
	if (!parsed.success) return null;
	const { 'org.matrix.msc1767.text': unstable, 'm.text': stable = [] } = parsed.data;
	const plain = stable.find(({ mimetype = 'text/plain' }) => mimetype === 'text/plain');
	const text = (unstable ?? plain?.body ?? '').replace(/\s+/gu, ' ').trim();
	return text === '' ? null : text;
}

// A text message or an emote, other than an edit. An edit is a message whose body is a fallback
// for clients that do not apply it, marked by an m.replace relation (Matrix specification, Event
// replacements, matrix-org/matrix-spec f7fb1a6, read 2026-12-06): an edit does not reach Teams,
// and the bridge bot tells its writer so (#11).
export function findMessageText(event: EventContent): MessageText | null {
	const { content } = event;
	const body = content['body'];
	const kind = findMessageKind(content['msgtype']);
	if (event.type !== 'm.room.message' || kind === null) return null;
	if (typeof body !== 'string' || isEdit(content)) return null;
	return { kind, text: body, inReplyTo: findInReplyTo(content) };
}

// A reply's text without the fallback that quotes its message, which the specification asks
// clients to strip (Rich replies, matrix-org/matrix-spec 974b0b7, read 2026-12-06). The fallback's
// format, until v1.13 (1d35e7a, v1.12), opens with the quoted message's sender and ends with an
// empty line: a reply from a client that sends none keeps a quote of its own.
export function stripReplyFallback(text: string): string {
	const lines = text.split('\n');
	if (!FALLBACK_FIRST_LINE.test(lines[0] ?? '')) return text;
	const replyStart = lines.findIndex((line) => !isFallbackLine(line));
	if (replyStart === -1) return '';
	const reply = lines.slice(replyStart);
	if (reply[0] === '') reply.shift();
	return reply.join('\n');
}

// `> <@alice:example.org> …`, or `> * <@alice:example.org> …` when it quotes an emote.
const FALLBACK_FIRST_LINE = /^> (?:\* )?<@[^>\s]+>/;

// A blank line of the quoted message is the prefix `> ` alone, which trimming leaves as `>`.
function isFallbackLine(line: string): boolean {
	return line.startsWith('> ') || line === '>';
}

function findMessageKind(msgtype: unknown): MessageText['kind'] | null {
	if (msgtype === 'm.text') return 'text';
	if (msgtype === 'm.emote') return 'emote';
	return null;
}

function isEdit(content: Readonly<Record<string, unknown>>): boolean {
	const relation = findRelation(content);
	return relation !== null && 'rel_type' in relation && relation.rel_type === 'm.replace';
}

// A reply names the event it answers in m.relates_to's m.in_reply_to (Rich replies,
// matrix-org/matrix-spec 974b0b7, read 2026-12-06).
function findInReplyTo(content: Readonly<Record<string, unknown>>): string | null {
	const parsed = replyRelationSchema.safeParse(findRelation(content));
	return parsed.success ? parsed.data['m.in_reply_to'].event_id : null;
}

const replyRelationSchema = z.object({ 'm.in_reply_to': z.object({ event_id: z.string() }) });

function findRelation(content: Readonly<Record<string, unknown>>): object | null {
	const relation = content['m.relates_to'];
	return typeof relation === 'object' && relation !== null ? relation : null;
}
