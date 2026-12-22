import { inArray, type SQL } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import type { EndedSubscription } from '../subscription/calls.js';
import { fetchEndedSubscriptions } from '../subscription/subscriptions.js';
import { closeLinkPeriods } from './periods.js';
import { links } from './schema.js';

// A link that ended: its internal user, its tenant, and the bridge bot's direct chat where it
// confirmed the link.
export interface EndedLink {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly roomId: string;
}

export interface EndedLinks {
	readonly links: readonly EndedLink[];
	// The subscriptions to delete at Graph once the transaction commits, with the tokens that only
	// memory keeps meanwhile.
	readonly subscriptions: readonly EndedSubscription[];
}

// Ends the links the condition names: their rows go, with their sealed refresh tokens, their
// subscriptions and their catch-ups, and their periods close. Locks the links first, as the
// subscription manager does before it stores a link's new refresh token or subscription: the ended
// subscriptions then come with the latest of both. A broken link's refresh token no longer serves
// to delete its subscription, which expires at Graph.
export async function endLinks(
	tx: DatabaseTransaction,
	condition: SQL | undefined
): Promise<EndedLinks> {
	const ended = await tx.select().from(links).where(condition).for('update');
	if (ended.length === 0) return { links: [], subscriptions: [] };
	const endedSubscriptions = await fetchEndedSubscriptions(
		tx,
		ended.filter((link) => link.brokenAt === null)
	);
	const endedIds = ended.map((link) => link.id);
	await tx.delete(links).where(inArray(links.id, endedIds));
	await closeLinkPeriods(tx, endedIds);
	return {
		links: ended.map(({ matrixUserId, tenantId, roomId }) => ({ matrixUserId, tenantId, roomId })),
		subscriptions: endedSubscriptions
	};
}
