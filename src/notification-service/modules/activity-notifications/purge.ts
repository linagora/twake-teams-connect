import { and, isNotNull, lte, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../../infra/db.js';
import type { Logger } from '../../../infra/logger.js';
import { activityNotifications } from './schema.js';

// Deletes the activity notifications that have an outcome once their retention after the push is
// over, well past the homeserver's pushing them again: their key no longer serves to store a push
// once (#195). One still due stays, whatever its age.
export async function purgeActivityNotifications(
	database: DatabaseHandle,
	logger: Logger,
	retentionMs: number
): Promise<void> {
	// By the database's clock, which stamped each push.
	const purged = await database.db
		.delete(activityNotifications)
		.where(
			and(
				isNotNull(activityNotifications.outcome),
				lte(
					activityNotifications.pushedAt,
					sql`now() - make_interval(secs => ${retentionMs / 1_000})`
				)
			)
		)
		.returning({ id: activityNotifications.id });
	if (purged.length > 0) logger.info({ count: purged.length }, 'activity notifications purged');
}
