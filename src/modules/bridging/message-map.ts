import { and, eq } from 'drizzle-orm';

import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { messageMappings, type MessageDirection } from './schema.js';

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
