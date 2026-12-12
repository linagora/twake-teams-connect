import type { DatabaseTransaction } from '../../infra/db.js';
import { catchUps } from './schema.js';

// Adds the link's catch-up, its cursor at the time of linking: in the transaction that makes the
// link.
export async function addCatchUp(tx: DatabaseTransaction, linkId: string): Promise<void> {
	await tx.insert(catchUps).values({ linkId });
}
