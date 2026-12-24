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
import { fetchLinksByTeamsUserIds, fetchMemberLinks, type LinkRow } from './member-links.js';
import { computeDigest, fetchSentReactions, type RecordedReaction } from './message-map.js';
import type { PortalRoom } from './portal-room.js';
import { makeEventReader, makePosterOfUser } from './posters.js';
import { relayedReactions } from './schema.js';

export interface ReactionDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly logger: Logger;
}

// A reaction the portal room shows, as its row of relayed_reactions.
export type ShownReaction = typeof relayedReactions.$inferInsert;

// What a handling changed of the reactions a portal room shows: those it showed, and those it took
// back, to record with the notification's state.
export interface ReactionChanges {
	readonly shown: readonly ShownReaction[];
	readonly hidden: readonly ShownReaction[];
}

export const NO_REACTION_CHANGES: ReactionChanges = { shown: [], hidden: [] };

// The message whose reactions cross: its portal room, and the event it became there.
export interface ReactedMessage {
	readonly message: TeamsMessage;
	readonly room: Pick<PortalRoom, 'roomId' | 'chatType' | 'teamsUserId'>;
	readonly eventId: string;
	readonly ids: LogIds;
}

export type ReactionHandling =
	| { readonly kind: 'done'; readonly changes: ReactionChanges }
	| { readonly kind: 'postponed'; readonly failure: HomeserverFailure };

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
// lists. A reaction of a link's account that the bridge set itself for the internal user comes back
// in Teams' list, and shows nothing more: their reaction is in the room already; it counts as listed
// all the same, so that a row of it, as a reaction taken for one added in Teams leaves, goes only
// when Teams no longer lists it. One without an emoji does not cross. Reactions count by their key,
// so that two Teams types with one emoji show once. Each reaction's transaction id holds the event
// it annotates and when Teams says it was set, so that one set again after it was taken back, or on
// a message posted again after its writer undid its deletion, gets an event of its own; the
// homeserver keeps a transaction id for a while only, so a reaction it already shows, which it
// refuses again as M_DUPLICATE_ANNOTATION, is found among the event's annotations.
export async function relayReactions(
	deps: ReactionDeps,
	reacted: ReactedMessage
): Promise<ReactionHandling> {
	const { message, room, eventId, ids } = reacted;
	const shownRows = await fetchShownReactions(deps.database, message.chatId, message.id);
	const reactors = message.reactions.flatMap(({ user }) => (user === null ? [] : [user]));
	const links = await fetchMemberLinks(deps.database, reactors);
	const sentRows =
		links.length === 0 ? [] : await fetchSentReactions(deps.database, message.chatId, message.id);
	const listed = findListedReactions(deps, message, { links, sentRows }, ids);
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
		const transactionId = `${correlationId}.unreaction.${computeDigest(row.eventId)}`;
		const poster = makePosterOfUser(deps.ghosts, row.teamsUserId, link);
		const redacted = await deps.gateway.redactEvent(
			poster,
			room.roomId,
			row.eventId,
			transactionId
		);
		if (!redacted.ok && redacted.failure.kind === 'transient') {
			return { kind: 'postponed', failure: redacted.failure };
		}
		if (!redacted.ok) {
			deps.logger.warn(makeFailureIds(redacted.failure, ids), 'reaction not taken back');
		}
		hidden.push(row);
	}
	return { kind: 'done', changes: { shown, hidden } };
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
	message: TeamsMessage,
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
	message: TeamsMessage,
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
