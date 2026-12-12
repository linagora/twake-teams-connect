import { lt } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { requestCatchUps } from '../catch-up/catch-ups.js';
import { subscriptions } from './schema.js';

// Graph tries a notification it could not deliver again for up to four hours (Receive change
// notifications through webhooks, updated 2026-04-22, read 2026-12-12); the bridge takes one that
// did not come by then as lost (inference). A subscription renews every 45 minutes by default, so
// one unrenewed for longer than that window tells a bridge stopped for longer.
const GRAPH_RETRY_WINDOW_MS = 4 * 60 * 60 * 1_000;

export interface LongStopDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
}

// At startup, before the workers run, so that none has renewed a subscription yet: asks for a
// catch-up of each link whose subscription went unrenewed for longer than Graph's retries.
export async function requestCatchUpsAfterLongStop(deps: LongStopDeps): Promise<void> {
	const stoppedSince = new Date(Date.now() - GRAPH_RETRY_WINDOW_MS);
	const requested = await deps.database.db.transaction(async (tx) => {
		const unrenewed = await tx
			.select({ linkId: subscriptions.linkId })
			.from(subscriptions)
			.where(lt(subscriptions.renewedAt, stoppedSince));
		return requestCatchUps(
			tx,
			unrenewed.map(({ linkId }) => linkId),
			'restart'
		);
	});
	for (const linkId of requested) {
		deps.logger.info({ linkId, reason: 'restart' }, 'catch-up requested');
	}
}
