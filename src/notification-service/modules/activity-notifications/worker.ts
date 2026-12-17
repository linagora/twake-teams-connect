import { eq, isNull } from 'drizzle-orm';
import type { Counter } from 'prom-client';

import type { DatabaseHandle } from '../../../infra/db.js';
import { withLogContext, type Logger } from '../../../infra/logger.js';
import {
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../../../infra/worker.js';
import { makeMatrixCorrelationId } from '../../../modules/bridging/correlation.js';
import type { TeamsAppTab } from '../../config.js';
import type { TeamsAppAdapter } from '../../product/port.js';
import { makeActivityNotificationRequest } from './request.js';
import { activityNotifications, type ActivityNotificationKind } from './schema.js';

const ACTIVITY_NOTIFICATION_LOCK = 'twake-teams-connect:activity-notification-worker';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;

export interface ActivityNotificationWorkerDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly tab: TeamsAppTab;
	readonly outcomes: Counter<'outcome'>;
	readonly logger: Logger;
	readonly stuckAfterMs: number;
}

interface DueActivityNotification {
	readonly id: string;
	readonly teamsUserId: string;
	readonly eventId: string;
	readonly pairingId: string;
	readonly kind: ActivityNotificationKind;
	readonly roomId: string | null;
	readonly senderName: string | null;
}

// Sends each due activity notification, oldest push first, then keeps its outcome and drops its
// room and the display name of who wrote or invited.
export function makeActivityNotificationWorker(deps: ActivityNotificationWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: ACTIVITY_NOTIFICATION_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'activity notification pass failed',
		runPass: async (isStopping) => {
			await handleDueEntries(
				() => fetchDueActivityNotifications(deps),
				(due) => sendActivityNotification(deps, due),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

async function fetchDueActivityNotifications(
	deps: ActivityNotificationWorkerDeps
): Promise<DueActivityNotification[]> {
	return deps.database.db
		.select({
			id: activityNotifications.id,
			teamsUserId: activityNotifications.teamsUserId,
			eventId: activityNotifications.eventId,
			pairingId: activityNotifications.pairingId,
			kind: activityNotifications.kind,
			roomId: activityNotifications.roomId,
			senderName: activityNotifications.senderName
		})
		.from(activityNotifications)
		.where(isNull(activityNotifications.outcome))
		.orderBy(activityNotifications.pushedAt)
		.limit(BATCH_SIZE);
}

// Every line logged meanwhile, the adapter's included, carries the event's correlation id, as the
// bridge's lines for a Matrix event do.
async function sendActivityNotification(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification
): Promise<void> {
	const { teamsUserId, eventId, pairingId, kind, roomId, senderName } = due;
	// The table's check keeps both until the outcome.
	if (roomId === null || senderName === null) {
		throw new Error('A due activity notification has no room or no sender');
	}
	await withLogContext({ correlationId: makeMatrixCorrelationId(eventId) }, async () => {
		const request = makeActivityNotificationRequest(deps.tab, {
			teamsUserId,
			eventId,
			kind,
			roomId,
			senderName
		});
		const sent = await deps.adapter.sendActivityNotification(teamsUserId, request);
		const outcome = sent.ok ? 'sent' : 'failed';
		await deps.database.db
			.update(activityNotifications)
			.set({ outcome, roomId: null, senderName: null })
			.where(eq(activityNotifications.id, due.id));
		deps.outcomes.inc({ outcome });
		const ids = { eventId, roomId, pairingId };
		if (sent.ok) {
			deps.logger.info(ids, 'activity notification sent');
		} else {
			deps.logger.warn({ ...ids, failure: sent.failure }, 'activity notification failed');
		}
	});
}
