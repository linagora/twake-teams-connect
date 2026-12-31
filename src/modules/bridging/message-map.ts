import { createHash } from 'node:crypto';
import {
	and,
	asc,
	eq,
	getTableColumns,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	or,
	sql
} from 'drizzle-orm';

import type { Database, DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { messageMappings, relayedImages, sentReactions, type MessageDirection } from './schema.js';

// Postgres takes at most 65,535 parameters a statement: a chat's messages are looked up in batches.
const LOOKUP_BATCH_SIZE = 1_000;

// A reaction the bridge set in Teams for an internal user, by its event.
export type RecordedReaction = typeof sentReactions.$inferSelect;

// An image or a file of a Teams message the bridge handled, and the event it became, or null when
// it did not cross. A file keeps the images' table, under a key of its own.
export type HandledImage = typeof relayedImages.$inferInsert;

// The key of an image among its message's: a digest of its hosted content's id, which holds where
// Teams keeps the image, so that neither the database nor a transaction id holds that place.
export function makeImageKey(imageId: string): string {
	return computeDigest(imageId);
}

// The key of a file among its message's, kept with its images': a digest of its attachment's id,
// apart from any image's.
export function makeFileKey(fileId: string): string {
	return computeDigest(`file ${fileId}`);
}

// A short digest that stands for a value the database and transaction ids must not hold as it is.
export function computeDigest(value: string): string {
	return createHash('sha256').update(value).digest('base64url').slice(0, 22);
}

// Stores the images and files a handling of the message showed or announced, with its inbox entry's
// state.
export async function saveHandledImages(
	tx: DatabaseTransaction,
	images: readonly HandledImage[]
): Promise<void> {
	if (images.length === 0) return;
	await tx
		.insert(relayedImages)
		.values([...images])
		.onConflictDoNothing();
}

// The keys of the message's images and files the bridge handled already.
export async function fetchHandledImageKeys(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<ReadonlySet<string>> {
	const rows = await database.db
		.select({ imageKey: relayedImages.imageKey })
		.from(relayedImages)
		.where(
			and(
				eq(relayedImages.teamsChatId, teamsChatId),
				eq(relayedImages.teamsMessageId, teamsMessageId)
			)
		);
	return new Set(rows.map(({ imageKey }) => imageKey));
}

// The ids that map a Teams message to a Matrix event, and which way the bridge carried it.
export type MappedMessage = typeof messageMappings.$inferInsert;

// Stores the mapping of a relayed or sent message in the transaction that stores its inbox or send
// queue entry's state: a notification handled again, or repeated by Graph, then finds the message
// mapped.
export async function saveMessageMapping(
	tx: DatabaseTransaction,
	mapped: MappedMessage
): Promise<void> {
	await tx.insert(messageMappings).values(mapped).onConflictDoNothing();
}

// A message posted again once its writer undid its deletion takes the place of its redacted events
// in the message map, and forgets the images and files they showed, whose new events its inbox entry
// stores next; a message whose events were not redacted keeps its mapping.
export async function replaceRedactedMapping(
	tx: DatabaseTransaction,
	mapped: MappedMessage
): Promise<void> {
	const replaced = await tx
		.update(messageMappings)
		.set({
			eventId: mapped.eventId,
			relayedAt: new Date(),
			redactedAt: null,
			handledEditAt: mapped.handledEditAt ?? null
		})
		.where(
			and(
				eq(messageMappings.teamsChatId, mapped.teamsChatId),
				eq(messageMappings.teamsMessageId, mapped.teamsMessageId),
				isNotNull(messageMappings.redactedAt)
			)
		)
		.returning({ eventId: messageMappings.eventId });
	if (replaced.length === 0) return;
	await tx
		.delete(relayedImages)
		.where(
			and(
				eq(relayedImages.teamsChatId, mapped.teamsChatId),
				eq(relayedImages.teamsMessageId, mapped.teamsMessageId)
			)
		);
}

// Null when the bridge carried the message neither way.
export async function findMappedDirection(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<MessageDirection | null> {
	const [mapped] = await database.db
		.select({ direction: messageMappings.direction })
		.from(messageMappings)
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				eq(messageMappings.teamsMessageId, teamsMessageId)
			)
		);
	return mapped?.direction ?? null;
}

// A message of a chat that the bridge carried either way, and whether its events were redacted, as when
// its writer deleted it in Teams.
export interface KnownMessage {
	readonly isRedacted: boolean;
}

// Those of the chat's messages that the bridge carried, by their ids.
export async function fetchKnownMessages(
	tx: DatabaseTransaction,
	teamsChatId: string,
	teamsMessageIds: readonly string[]
): Promise<ReadonlyMap<string, KnownMessage>> {
	const known = new Map<string, KnownMessage>();
	for (let start = 0; start < teamsMessageIds.length; start += LOOKUP_BATCH_SIZE) {
		const rows = await tx
			.select({ id: messageMappings.teamsMessageId, redactedAt: messageMappings.redactedAt })
			.from(messageMappings)
			.where(
				and(
					eq(messageMappings.teamsChatId, teamsChatId),
					inArray(
						messageMappings.teamsMessageId,
						teamsMessageIds.slice(start, start + LOOKUP_BATCH_SIZE)
					)
				)
			);
		for (const { id, redactedAt } of rows) known.set(id, { isRedacted: redactedAt !== null });
	}
	return known;
}

// The events a Teams message the bridge carried either way became: its first event, then those of
// its images and files, each once, for a message relayed from Teams; the one event of a message sent
// from Twake Chat, which shows its images and files in one; when they were redacted, as when its
// writer deleted it in Teams, or null; and the edit time Teams gave of the last edit the bridge
// handled, or null.
export interface MappedEvents {
	readonly eventIds: readonly string[];
	readonly redactedAt: Date | null;
	readonly handledEditAt: Date | null;
}

// Null when the bridge carried the message neither way.
export async function fetchMappedEvents(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<MappedEvents | null> {
	const [mapped] = await database.db
		.select({
			eventId: messageMappings.eventId,
			redactedAt: messageMappings.redactedAt,
			handledEditAt: messageMappings.handledEditAt
		})
		.from(messageMappings)
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				eq(messageMappings.teamsMessageId, teamsMessageId)
			)
		);
	if (mapped === undefined) return null;
	const shown = await database.db
		.select({ eventId: relayedImages.eventId })
		.from(relayedImages)
		.where(
			and(
				eq(relayedImages.teamsChatId, teamsChatId),
				eq(relayedImages.teamsMessageId, teamsMessageId),
				isNotNull(relayedImages.eventId)
			)
		)
		.orderBy(asc(relayedImages.handledAt));
	const eventIds = new Set([mapped.eventId, ...shown.flatMap(({ eventId }) => eventId ?? [])]);
	const { redactedAt, handledEditAt } = mapped;
	return { eventIds: [...eventIds], redactedAt, handledEditAt };
}

// The oldest message that the chat's portal room shows, whichever way the bridge carried it, among those
// it carried up to the date; null for none. Graph makes a message's id of the time of its creation in
// milliseconds, as every run saw (docs/research/2026-12-31-teams-retention-rules.md, section 4).
export async function findOldestShownMessage(
	database: DatabaseHandle,
	teamsChatId: string,
	carriedUntil: Date
): Promise<string | null> {
	const [oldest] = await database.db
		.select({ id: messageMappings.teamsMessageId })
		.from(messageMappings)
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				isNull(messageMappings.redactedAt),
				lte(messageMappings.relayedAt, carriedUntil)
			)
		)
		.orderBy(asc(messageMappings.teamsMessageId))
		.limit(1);
	return oldest?.id ?? null;
}

// Records that the message's events are to be redacted, before the first redaction: a deletion
// undone after some of them then posts the message again. A redaction recorded earlier keeps its
// time.
export async function saveMessageRedaction(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<void> {
	await database.db
		.update(messageMappings)
		.set({ redactedAt: new Date() })
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				eq(messageMappings.teamsMessageId, teamsMessageId),
				isNull(messageMappings.redactedAt)
			)
		);
}

// Records the edit the bridge handled, once the portal room shows it, once it found that it shows
// nothing, or once the homeserver refused it for good: a notification of the same edit, handled
// again or repeated by Graph, then finds it handled. An edit recorded later keeps its time.
export async function saveMessageEdit(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string,
	editedAt: Date
): Promise<void> {
	await saveMessageEditIn(database.db, teamsChatId, teamsMessageId, editedAt);
}

// The same in a transaction of the caller's: the send queue records an edit the bridge made in Teams
// with its entry's state, so that the notification Teams sends of it, which the inbox worker handles
// once the chat's lock is free, finds it handled (#404).
export async function saveMessageEditIn(
	db: Database | DatabaseTransaction,
	teamsChatId: string,
	teamsMessageId: string,
	editedAt: Date
): Promise<void> {
	await db
		.update(messageMappings)
		.set({ handledEditAt: editedAt })
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				eq(messageMappings.teamsMessageId, teamsMessageId),
				or(isNull(messageMappings.handledEditAt), lt(messageMappings.handledEditAt, editedAt))
			)
		);
}

// The Teams message the bridge carried as the event, or from it, in the chat: the message's first
// event, or one of its images or files shown after it; null when it carried none.
export async function fetchMappedTeamsMessageId(
	database: DatabaseHandle,
	teamsChatId: string,
	eventId: string
): Promise<string | null> {
	const [mapped] = await database.db
		.select({ teamsMessageId: messageMappings.teamsMessageId })
		.from(messageMappings)
		.where(and(eq(messageMappings.teamsChatId, teamsChatId), eq(messageMappings.eventId, eventId)));
	if (mapped !== undefined) return mapped.teamsMessageId;
	const [image] = await database.db
		.select({ teamsMessageId: relayedImages.teamsMessageId })
		.from(relayedImages)
		.where(and(eq(relayedImages.teamsChatId, teamsChatId), eq(relayedImages.eventId, eventId)));
	return image?.teamsMessageId ?? null;
}

// The event of the first of the messages, in their order, that the bridge carried either way; null
// when it carried none of them.
export async function fetchFirstMappedEventId(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageIds: readonly string[]
): Promise<string | null> {
	if (teamsMessageIds.length === 0) return null;
	const rows = await database.db
		.select({ teamsMessageId: messageMappings.teamsMessageId, eventId: messageMappings.eventId })
		.from(messageMappings)
		.where(
			and(
				eq(messageMappings.teamsChatId, teamsChatId),
				inArray(messageMappings.teamsMessageId, [...teamsMessageIds])
			)
		);
	const events = new Map(rows.map(({ teamsMessageId, eventId }) => [teamsMessageId, eventId]));
	for (const teamsMessageId of teamsMessageIds) {
		const eventId = events.get(teamsMessageId);
		if (eventId !== undefined) return eventId;
	}
	return null;
}

// The reaction the bridge set in Teams as the event; null when it set none.
export async function fetchSentReaction(
	database: DatabaseHandle,
	eventId: string
): Promise<RecordedReaction | null> {
	const [sent] = await database.db
		.select()
		.from(sentReactions)
		.where(eq(sentReactions.eventId, eventId));
	return sent ?? null;
}

// A reaction the bridge set in Teams, with how long ago, by the database's clock, which stamped it
// when the send queue recorded it, right after Teams answered.
export interface RecordedReactionRead extends RecordedReaction {
	readonly ageMs: number;
}

// The reactions the bridge set in Teams to the message, for the internal users it acted for. The
// notification's handling reads them before it reads the message, so that a record found was made
// before that read (#428).
export async function fetchSentReactions(
	database: DatabaseHandle,
	teamsChatId: string,
	teamsMessageId: string
): Promise<RecordedReactionRead[]> {
	return database.db
		.select({
			...getTableColumns(sentReactions),
			ageMs: sql<number>`(extract(epoch from now() - ${sentReactions.sentAt}) * 1000)::float8`
		})
		.from(sentReactions)
		.where(
			and(
				eq(sentReactions.teamsChatId, teamsChatId),
				eq(sentReactions.teamsMessageId, teamsMessageId)
			)
		);
}

// Records a reaction set in Teams, with its send queue entry's state.
export async function saveSentReaction(
	tx: DatabaseTransaction,
	reaction: typeof sentReactions.$inferInsert
): Promise<void> {
	await tx.insert(sentReactions).values(reaction).onConflictDoNothing();
}

// Forgets a reaction taken back in Teams, with its send queue entry's state.
export async function deleteSentReaction(tx: DatabaseTransaction, eventId: string): Promise<void> {
	await tx.delete(sentReactions).where(eq(sentReactions.eventId, eventId));
}

// Forgets the reactions the bridge took back from the portal room once Teams no longer listed them,
// with the notification's state: nothing more would redact them (#428).
export async function deleteSentReactions(
	tx: DatabaseTransaction,
	eventIds: readonly string[]
): Promise<void> {
	if (eventIds.length === 0) return;
	await tx.delete(sentReactions).where(inArray(sentReactions.eventId, [...eventIds]));
}
