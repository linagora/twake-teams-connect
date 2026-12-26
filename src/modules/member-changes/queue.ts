import type { DatabaseTransaction } from '../../infra/db.js';
import { memberChanges, type AdditionByAddress } from './schema.js';

// Queues the addition of the person an address names, once, by the event that asked for it, behind
// the changes its chat already waits for: the member change worker carries it in their order and at
// their pace (#436).
export async function queueAdditionByAddress(
	tx: DatabaseTransaction,
	addition: AdditionByAddress
): Promise<void> {
	await tx
		.insert(memberChanges)
		.values({ ...addition, kind: 'addition' })
		.onConflictDoNothing();
}
