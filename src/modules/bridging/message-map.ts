import type { DatabaseTransaction } from '../../infra/db.js';
import { messageMappings } from './schema.js';

// The ids that map a Teams message to a Matrix event.
export type MappedMessage = typeof messageMappings.$inferInsert;

// Stores the mapping of a relayed message in the transaction that stores its inbox entry's state:
// a notification handled again, or repeated by Graph, then finds the message mapped.
export async function saveMessageMapping(
	tx: DatabaseTransaction,
	mapped: MappedMessage
): Promise<void> {
	await tx.insert(messageMappings).values(mapped).onConflictDoNothing();
}
