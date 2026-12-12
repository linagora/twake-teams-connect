import type { DatabaseTransaction } from '../../infra/db.js';
import type { ChangeType } from '../../product/port.js';
import { inbox } from './schema.js';

// Postgres takes at most 65,535 parameters a statement: a chat's changes go in batches.
const INSERT_BATCH_SIZE = 1_000;

// A change of a message a catch-up read, as a notification would have told it.
export interface CaughtUpChange {
	readonly event: ChangeType;
	readonly messageId: string;
}

// Stores the changes of the chat's messages a catch-up read, in their order, as notifications that
// no subscription sent and that name no resource: the inbox worker takes them as notifications.
export async function saveCaughtUpChanges(
	tx: DatabaseTransaction,
	linkId: string,
	chatId: string,
	changes: readonly CaughtUpChange[]
): Promise<void> {
	const entries = changes.map(({ event, messageId }): typeof inbox.$inferInsert => ({
		kind: 'notification',
		linkId,
		subscriptionId: null,
		event,
		chatId,
		messageId
	}));
	for (let start = 0; start < entries.length; start += INSERT_BATCH_SIZE) {
		await tx.insert(inbox).values(entries.slice(start, start + INSERT_BATCH_SIZE));
	}
}
