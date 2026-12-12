import { and, asc, eq } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { isLifecycleEvent, type LifecycleEvent } from '../../product/port.js';
import { inbox } from '../inbox/schema.js';
import { subscriptions } from './schema.js';

const BATCH_SIZE = 50;

export interface LifecycleDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly metrics: Metrics;
}

type SubscriptionChange = Partial<typeof subscriptions.$inferInsert>;

// The lifecycle events waiting in the inbox, in the order they came. reauthorizationRequired makes
// the subscription due at once; subscriptionRemoved makes it pending, so that a new one replaces
// it. An event about a subscription the link no longer has is ignored.
export async function applyLifecycleEvents(deps: LifecycleDeps): Promise<void> {
	const { db } = deps.database;
	const events = await db
		.select()
		.from(inbox)
		.where(and(eq(inbox.kind, 'lifecycle'), eq(inbox.state, 'pending')))
		.orderBy(asc(inbox.id))
		.limit(BATCH_SIZE);
	for (const event of events) {
		const applied = await db.transaction(async (tx) => {
			const updated =
				isLifecycleEvent(event.event) && event.subscriptionId !== null
					? await tx
							.update(subscriptions)
							.set({
								...makeLifecycleChange(event.event),
								attempts: 0,
								teamsFailedAt: null,
								nextAttemptAt: new Date()
							})
							.where(eq(subscriptions.subscriptionId, event.subscriptionId))
							.returning({ linkId: subscriptions.linkId })
					: [];
			await tx.update(inbox).set({ state: 'done' }).where(eq(inbox.id, event.id));
			return updated.length > 0;
		});
		const result = applied ? 'applied' : 'ignored';
		deps.metrics.lifecycleEvents.inc({ event: event.event, result });
		deps.logger.info(
			{
				linkId: event.linkId,
				subscriptionId: event.subscriptionId,
				lifecycleEvent: event.event,
				result
			},
			'lifecycle event handled'
		);
	}
}

function makeLifecycleChange(event: LifecycleEvent): SubscriptionChange {
	switch (event) {
		case 'reauthorizationRequired':
			return {};
		case 'subscriptionRemoved':
			return {
				state: 'pending',
				subscriptionId: null,
				clientState: null,
				keyId: null,
				expiresAt: null
			};
	}
}
