import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';

import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { messageMappings, relayedImages, sentReactions, type MessageDirection } from './schema.js';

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
