import { and, eq } from 'drizzle-orm';

import { isRedactedMessage } from '../../homeserver/events.js';
import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type Poster
} from '../../homeserver/gateway.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import {
	isSameTeamsUser,
	type MessageReaction,
	type TeamsMessage,
	type TeamsUser
} from '../../product/port.js';
import { makeTeamsCorrelationId } from './correlation.js';
import type { GhostDirectory } from './ghosts.js';
import {
	fetchLinksByIds,
	fetchLinksByTeamsUserIds,
	fetchMemberLinks,
	type LinkRow
} from './member-links.js';
import {
	computeDigest,
	deleteSentReactions,
	type RecordedReaction,
	type RecordedReactionRead
} from './message-map.js';
import type { PortalRoom } from './portal-room.js';
import { makeEventReader, makePosterOfUser } from './posters.js';
import { relayedReactions } from './schema.js';

export interface ReactionDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly logger: Logger;
	// How long after the bridge set a reaction in Teams a read of the message may still not list it
	// (#428).
	readonly reactionListingMs: number;
}

// A reaction the portal room shows, as its row of relayed_reactions.
export type ShownReaction = typeof relayedReactions.$inferInsert;

// What a handling changed of the reactions a portal room shows: those it showed, and those it took
// back, to record with the notification's state; and the reactions an internal user set in Twake
// Chat, which the bridge set in Teams, that it took back from the room once Teams no longer listed
// them, by their events, whose records go (#428).
export interface ReactionChanges {
	readonly shown: readonly ShownReaction[];
	readonly hidden: readonly ShownReaction[];
	readonly sentTakenBack: readonly string[];
}

export const NO_REACTION_CHANGES: ReactionChanges = { shown: [], hidden: [], sentTakenBack: [] };

// How many reactions a handling took back from the room: a reaction an internal user set in Twake
// Chat that the room also recorded as shown from Teams counts once.
export function countReactionsTakenBack({ hidden, sentTakenBack }: ReactionChanges): number {
	return new Set([...hidden.map(({ eventId }) => eventId), ...sentTakenBack]).size;
}

// A message with the reactions Teams lists of it: none for a deleted one, which Teams may no longer
// serve.
type MessageReactions = Pick<TeamsMessage, 'chatId' | 'id' | 'reactions'>;

// The message whose reactions cross: its portal room, and the event it became there.
export interface ReactedMessage {
	readonly message: MessageReactions;
	readonly room: Pick<PortalRoom, 'roomId' | 'chatType' | 'teamsUserId' | 'isHandedToBot'>;
	readonly eventId: string;
	readonly ids: LogIds;
	// The reactions the bridge set in Teams for the message, as its record held them before the
	// message was read, so that each was set before that read: a reaction set between the two reads
	// would be in the record and not in the message (#428). The send queue also holds the chat's lock
	// from its call to Teams until it recorded the reaction, which the notification's handling holds
	// for both its reads, so that none is set between them either.
	readonly sentReactions: readonly RecordedReactionRead[];
	// Whether the listing is the message's last, as a deleted message's is, which no later read
	// completes: nothing is left aside for a late one.
	readonly isListingFinal: boolean;
}

export type ReactionHandling =
	| { readonly kind: 'done'; readonly changes: ReactionChanges }
	| { readonly kind: 'postponed'; readonly failure: HomeserverFailure }
	// A reaction the bridge set a moment ago, which the message does not list yet, stays in the room
	// and the message is read again after this long.
	| { readonly kind: 'settling'; readonly waitMs: number };

// The message's next read comes a little after the end of the listing time, so that the record is
// older than it by then. The record's age is the database's, and the postponement's due time the
// bridge's: a bridge clock more than this behind reads early, and waits again.
const SETTLING_SLACK_MS = 1_000;

// Teams' backward-compatible reaction types, as the bridge shows them: no Microsoft page maps them to
// emoji (docs/research/2026-12-07-beyond-plain-text.md, A.3), so this table is the bridge's choice,
// each the emoji its name describes.
const LEGACY_REACTIONS: ReadonlyMap<string, string> = new Map([
	['like', '👍'],
	['heart', '❤️'],
	['laugh', '😆'],
	['surprised', '😮'],
	['sad', '😢'],
	['angry', '😡']
]);

const EMOJI_PRESENTATION_SELECTOR = String.fromCodePoint(0xfe0f);
// A whole fully qualified emoji, a sequence included; the v flag gives the property of strings.
const RGI_EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');

// The key of the m.reaction a Teams reaction becomes: its emoji, or for a legacy type the table's;
// null for a custom reaction, or a type that is not one whole emoji.
function computeReactionKey(reactionType: string): string | null {
	return LEGACY_REACTIONS.get(reactionType) ?? findEmoji(reactionType);
}

// The text as one whole fully qualified emoji, or null when it is not one. A lone emoji with a text
// presentation too gets the presentation selector first: "it should include the unicode emoji
// presentation selector ([U+FE0F]) for codepoints which allow it" (Matrix specification v1.19,
// Reactions, read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, C.3).
export function findEmoji(text: string): string | null {
	const codePoints = [...text];
	const [only] = codePoints;
	const qualified =
		codePoints.length === 1 &&
		only !== undefined &&
		/\p{Emoji}/u.test(only) &&
		!/\p{Emoji_Presentation}/u.test(only)
			? `${only}${EMOJI_PRESENTATION_SELECTOR}`
			: text;
	return RGI_EMOJI.test(qualified) ? qualified : null;
}

// Shows in the portal room each reaction of the message that the room does not show yet, as the
// m.reaction of the Teams user who set it: their ghost's, or, for a linked internal user, their own
// Matrix account's, in their name (#7), and redacts each one the room shows that Teams no longer
// lists. A reaction of a link's account that the bridge set itself for the internal user, from
// Twake Chat, comes back in Teams' list, and shows nothing more: their reaction is in the room
// already; it counts as listed all the same, so that a row of it, as a reaction taken for one added
// in Teams leaves, goes only when Teams no longer lists it. When the message no longer lists it, its
// author took it back in Teams, and the bridge redacts it in the room, as its author, in their name,
// and forgets its record: but not one the bridge set less than the listing time ago, which Teams
// may not list yet. The room keeps it, and the message is read again once that time is over (#428). One
// without an emoji does not cross. Reactions count by their key, so that two Teams types with one
// emoji show once. Each reaction's transaction id holds the event it annotates and when Teams says
// it was set, so that one set again after it was taken back, or on a message posted again after its
// writer undid its deletion, gets an event of its own; the homeserver keeps a transaction id for a
// while only, so a reaction it already shows, which it refuses again as M_DUPLICATE_ANNOTATION, is
// found among the event's annotations.
export async function relayReactions(
	deps: ReactionDeps,
	reacted: ReactedMessage
): Promise<ReactionHandling> {
	const { message, room, eventId, ids, sentReactions: sentRows } = reacted;
	const shownRows = await fetchShownReactions(deps.database, message.chatId, message.id);
	const reactors = message.reactions.flatMap(({ user }) => (user === null ? [] : [user]));
	const links = await fetchMemberLinks(deps.database, reactors);
	const listed = findListedReactions(deps, message, { links, sentRows }, ids);
	const sentLinks = await fetchLinksByIds(
		deps.database,
		sentRows.map(({ linkId }) => linkId)
	);
	const unlisted = sentRows.filter((row) => !isSentReactionListed(message, row, sentLinks));
	const settling = reacted.isListingFinal
		? []
		: unlisted.filter(({ ageMs }) => ageMs < deps.reactionListingMs);
	if (settling.length > 0) {
		const waitMs = Math.max(...settling.map(({ ageMs }) => deps.reactionListingMs - ageMs));
		return { kind: 'settling', waitMs: waitMs + SETTLING_SLACK_MS };
	}
	const unshown = listed.filter(
		({ user, key, isSetByBridge }) =>
			!isSetByBridge &&
			!shownRows.some((candidate) => isSameReaction(candidate, makeRow(message, user, key)))
	);
	const [first] = unshown;
	const state =
		first === undefined ? EVENT_SHOWN : await fetchReactedEventState(deps, reacted, first);
	if (state.kind === 'postponed') return state;
	const toShow = state.kind === 'shown' ? unshown : [];
	const correlationId = makeTeamsCorrelationId(message.chatId, message.id);
	const shown: ShownReaction[] = [];
	for (const { reaction, user, key, link } of toShow) {
		const row = makeRow(message, user, key);
		const poster = makePosterOfUser(deps.ghosts, user.teamsUserId, link);
		const digest = computeReactionDigest(eventId, user, key, reaction);
		const transactionId = `${correlationId}.reaction.${digest}`;
		const sent = await deps.gateway.sendReaction(poster, room.roomId, eventId, key, transactionId);
		const shownEventId = sent.ok
			? sent.value
			: await findShownReaction(deps, sent.failure, { poster, roomId: room.roomId, eventId, key });
		if (typeof shownEventId === 'string') {
			shown.push({ ...row, eventId: shownEventId });
		} else if (shownEventId.kind === 'transient') {
			return { kind: 'postponed', failure: shownEventId };
		} else {
			deps.logger.warn(makeFailureIds(shownEventId, ids), 'reaction not shown');
		}
	}
	// A redaction the homeserver refuses for good is not tried again: the row goes all the same.
	const hidden: ShownReaction[] = [];
	const redactedEventIds = new Set<string>();
	const listedRows = listed.map(({ user, key }) => makeRow(message, user, key));
	const toHide = shownRows.filter(
		(row) => !listedRows.some((candidate) => isSameReaction(candidate, row))
	);
	const hiddenLinks = await fetchLinksByTeamsUserIds(
		deps.database,
		toHide.map(({ teamsUserId }) => teamsUserId)
	);
	for (const row of toHide) {
		const link =
			hiddenLinks.find(({ teamsUserId }) => teamsUserId.toLowerCase() === row.teamsUserId) ?? null;
		const poster = makePosterOfUser(deps.ghosts, row.teamsUserId, link);
		const redacted = await takeBackReaction(deps, reacted, correlationId, poster, row.eventId);
		if (redacted.kind === 'postponed') return redacted;
		redactedEventIds.add(row.eventId);
		hidden.push(row);
	}
	// A reaction the bridge set from Twake Chat that the message no longer lists was taken back in
	// Teams: its author's own account takes it back from the room, as the sender of its event, and its
	// record goes, as does one of a reaction the room recorded as shown from Teams, whose event is the
	// same (#428).
	const sentTakenBack: string[] = [];
	for (const row of unlisted) {
		const link = sentLinks.find(({ id }) => id === row.linkId);
		if (link !== undefined && !redactedEventIds.has(row.eventId)) {
			const poster: Poster = { kind: 'internalUser', userId: link.matrixUserId };
			const redacted = await takeBackReaction(deps, reacted, correlationId, poster, row.eventId);
			if (redacted.kind === 'postponed') return redacted;
		}
		sentTakenBack.push(row.eventId);
	}
	const sentEventIds = new Set(sentRows.map(({ eventId: sentEventId }) => sentEventId));
	for (const { eventId: hiddenEventId } of hidden) {
		if (sentEventIds.has(hiddenEventId) && !sentTakenBack.includes(hiddenEventId)) {
			sentTakenBack.push(hiddenEventId);
		}
	}
	return { kind: 'done', changes: { shown, hidden, sentTakenBack } };
}

// Redacts a reaction's event as the poster, with a transaction id of the event's, so that a
// redaction repeated after a stop gets the one the homeserver already made; a failure that may pass
// later postpones the handling, and one for good is logged, the reaction left as it is.
async function takeBackReaction(
	deps: ReactionDeps,
	reacted: ReactedMessage,
	correlationId: string,
	poster: Poster,
	reactionEventId: string
): Promise<
	| { readonly kind: 'redacted' }
	| { readonly kind: 'postponed'; readonly failure: HomeserverFailure }
> {
	const transactionId = `${correlationId}.unreaction.${computeDigest(reactionEventId)}`;
	const redacted = await deps.gateway.redactEvent(
		poster,
		reacted.room.roomId,
		reactionEventId,
		transactionId
	);
	if (!redacted.ok && redacted.failure.kind === 'transient') {
		return { kind: 'postponed', failure: redacted.failure };
	}
	if (!redacted.ok) {
		deps.logger.warn(makeFailureIds(redacted.failure, reacted.ids), 'reaction not taken back');
	}
	return { kind: 'redacted' };
}

// Records the reactions a handling showed or took back, with its inbox entry's state.
export async function saveReactionChanges(
	tx: DatabaseTransaction,
	changes: ReactionChanges
): Promise<void> {
	if (changes.shown.length > 0) {
		await tx
			.insert(relayedReactions)
			.values([...changes.shown])
			.onConflictDoNothing();
	}
	for (const row of changes.hidden) {
		await tx
			.delete(relayedReactions)
			.where(
				and(
					eq(relayedReactions.teamsChatId, row.teamsChatId),
					eq(relayedReactions.teamsMessageId, row.teamsMessageId),
					eq(relayedReactions.teamsUserId, row.teamsUserId),
					eq(relayedReactions.reactionKey, row.reactionKey)
				)
			);
	}
	await deleteSentReactions(tx, changes.sentTakenBack);
}

// A reaction Teams lists, as one user and key.
interface ListedReaction {
	readonly reaction: MessageReaction;
	readonly user: TeamsUser;
	readonly key: string;
	// The link of the user, when they are a linked internal user.
	readonly link: LinkRow | null;
	// Whether the bridge set it in Teams for that user, from Twake Chat.
	readonly isSetByBridge: boolean;
}

// Whether the event the reactions annotate still shows its message.
type EventState =
	| { readonly kind: 'shown' }
	| { readonly kind: 'hidden' }
	| { readonly kind: 'postponed'; readonly failure: HomeserverFailure };

const EVENT_SHOWN: EventState = { kind: 'shown' };
const EVENT_HIDDEN: EventState = { kind: 'hidden' };

// Read before the first reaction the room does not show yet. An internal user who deletes their
// message in Twake Chat redacts its event, but the Teams message stays, since that deletion does not
// reach Teams, and the chat's Teams users may still react to it: on the redacted event, no client
// would show their reactions (run R17, docs/research/2026-12-07-beyond-plain-text.md). The room's
// ghost reads the event in a 1:1, as the reactor's own when they have no link; the bridge bot does
// in a group, where the ghost of a member who reacted may be outside the room. An event the
// homeserver refuses to serve for good takes no reaction either.
async function fetchReactedEventState(
	deps: ReactionDeps,
	reacted: ReactedMessage,
	first: ListedReaction
): Promise<EventState> {
	const { room, eventId, ids } = reacted;
	const reader = makeEventReader(deps.ghosts, room, first.user, first.link);
	const read = await deps.gateway.fetchEvent(reader, room.roomId, eventId);
	if (!read.ok && read.failure.kind === 'transient') {
		return { kind: 'postponed', failure: read.failure };
	}
	if (!read.ok) {
		deps.logger.warn({ ...makeFailureIds(read.failure, ids), eventId }, 'reaction not shown');
		return EVENT_HIDDEN;
	}
	if (!isRedactedMessage(read.value)) return EVENT_SHOWN;
	deps.logger.info({ ...ids, eventId, reason: 'event redacted' }, 'reaction not shown');
	return EVENT_HIDDEN;
}

// The links of the message's reactors, and the reactions the bridge set in Teams to the message.
interface Reactors {
	readonly links: readonly LinkRow[];
	readonly sentRows: readonly RecordedReaction[];
}

// The message's reactions that cross, one for each user and key, those of Teams users without a link
// and of linked internal users, with the reaction types read as the room shows them, by their key.
// Those the bridge set for an internal user are listed too, and marked: the room shows them
// already as theirs.
function findListedReactions(
	deps: ReactionDeps,
	message: MessageReactions,
	{ links, sentRows }: Reactors,
	ids: LogIds
): ListedReaction[] {
	const listed: ListedReaction[] = [];
	for (const reaction of message.reactions) {
		const { user } = reaction;
		if (user === null) continue;
		const key = computeReactionKey(reaction.reactionType);
		if (key === null) {
			deps.logger.info({ ...ids, reason: 'no emoji' }, 'reaction not shown');
			continue;
		}
		const row = makeRow(message, user, key);
		if (listed.some((other) => isSameReaction(makeRow(message, other.user, other.key), row))) {
			continue;
		}
		const link = links.find((candidate) => isSameTeamsUser(candidate, user)) ?? null;
		const isSetByBridge =
			link !== null &&
			sentRows.some(
				(sent) => sent.linkId === link.id && computeReactionKey(sent.reactionType) === key
			);
		listed.push({ reaction, user, key, link, isSetByBridge });
	}
	return listed;
}

// Whether the message lists the reaction the bridge set for the link's account: a reaction of that
// account with the same key. The account is told by its id alone: an Entra object id is a GUID, and
// a listing that names no tenant for a user is read as one of the tenant of the link that reads it,
// which would not match the account's own. A record whose link ended, or with no key, counts as
// listed, since nothing is to be taken back for it.
function isSentReactionListed(
	message: MessageReactions,
	sent: RecordedReaction,
	sentLinks: readonly LinkRow[]
): boolean {
	const link = sentLinks.find(({ id }) => id === sent.linkId);
	const key = computeReactionKey(sent.reactionType);
	if (link === undefined || key === null) return true;
	return message.reactions.some(
		({ user, reactionType }) =>
			user !== null &&
			user.teamsUserId.toLowerCase() === link.teamsUserId.toLowerCase() &&
			computeReactionKey(reactionType) === key
	);
}

// The event of the poster's reaction with the key, which the homeserver refused to make twice, among
// the annotations of the event; the failure otherwise.
async function findShownReaction(
	deps: ReactionDeps,
	failure: HomeserverFailure,
	reaction: { poster: Poster; roomId: string; eventId: string; key: string }
): Promise<string | HomeserverFailure> {
	if (failure.errcode !== 'M_DUPLICATE_ANNOTATION') return failure;
	const found = await deps.gateway.findReactionEvent(
		reaction.poster,
		reaction.roomId,
		reaction.eventId,
		reaction.key
	);
	if (!found.ok) return found.failure;
	return found.value ?? failure;
}

async function fetchShownReactions(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<ShownReaction[]> {
	return database.db
		.select()
		.from(relayedReactions)
		.where(
			and(
				eq(relayedReactions.teamsChatId, teamsChatId),
				eq(relayedReactions.teamsMessageId, teamsMessageId)
			)
		);
}

// The row of a reaction, without its event: its key, as a digest, which the database holds rather
// than the emoji.
function makeRow(
	message: MessageReactions,
	user: TeamsUser,
	key: string
): Omit<ShownReaction, 'eventId'> {
	return {
		teamsChatId: message.chatId,
		teamsMessageId: message.id,
		teamsUserId: user.teamsUserId.toLowerCase(),
		reactionKey: computeDigest(key)
	};
}

function isSameReaction(
	one: Omit<ShownReaction, 'eventId'>,
	other: Omit<ShownReaction, 'eventId'>
): boolean {
	return one.teamsUserId === other.teamsUserId && one.reactionKey === other.reactionKey;
}

function computeReactionDigest(
	eventId: string,
	user: TeamsUser,
	key: string,
	reaction: MessageReaction
): string {
	return computeDigest(
		`${eventId} ${user.teamsUserId.toLowerCase()} ${key} ${reaction.createdAt.toISOString()}`
	);
}
