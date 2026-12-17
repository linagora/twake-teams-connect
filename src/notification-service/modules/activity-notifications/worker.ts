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
import type { AdapterFailure, AdapterResult } from '../../../product/port.js';
import type { TeamsAppTab } from '../../config.js';
import type { TeamsAppAdapter } from '../../product/port.js';
import { pairings } from '../pairing/schema.js';
import { makeActivityNotificationRequest } from './request.js';
import {
	activityNotifications,
	type ActivityNotificationKind,
	type ActivityNotificationOutcome
} from './schema.js';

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

// What comes of an activity notification once Microsoft answered: its outcome, and the failure
// Microsoft's answer reads as, if any.
interface Settlement {
	readonly outcome: ActivityNotificationOutcome;
	readonly failure: AdapterFailure | null;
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
	const { outcome } = await withLogContext(
		{ correlationId: makeMatrixCorrelationId(eventId) },
		async () => {
			const request = makeActivityNotificationRequest(deps.tab, {
				teamsUserId,
				eventId,
				kind,
				roomId,
				senderName
			});
			const sent = await deps.adapter.sendActivityNotification(teamsUserId, request);
			const settlement = computeSettlement(sent);
			const endedPairings = await deps.database.db.transaction(async (tx) => {
				await tx
					.update(activityNotifications)
					.set({ outcome: settlement.outcome, roomId: null, senderName: null })
					.where(eq(activityNotifications.id, due.id));
				// A Teams user Microsoft no longer knows gets nothing more: the homeserver drops the
				// pushers of their pairings once the push gateway rejects their pushkeys (spec #188).
				if (settlement.failure !== 'NOT_FOUND') return [];
				return tx
					.delete(pairings)
					.where(eq(pairings.teamsUserId, teamsUserId))
					.returning({ id: pairings.id });
			});
			deps.outcomes.inc({ outcome: settlement.outcome });
			const ids = { eventId, roomId, pairingId };
			if (settlement.outcome === 'sent') deps.logger.info(ids, 'activity notification sent');
			if (settlement.outcome === 'failed') {
				deps.logger.warn({ ...ids, failure: settlement.failure }, 'activity notification failed');
			}
			endedPairings.forEach(({ id }) => {
				deps.logger.warn({ pairingId: id }, 'pairing ended');
			});
			return settlement;
		}
	);
	// Outside the event's log context, so that the line names the pairing alone: by it the bridge
	// admin finds whom the tenant admin should install the Teams app for (spec #188).
	if (outcome === 'app_not_installed') deps.logger.warn({ pairingId }, 'teams app not installed');
}

// Microsoft lacks the operation for a Teams user for whom the Teams app is not installed, which is
// counted apart, since only the tenant admin mends it (spec #188).
function computeSettlement(sent: AdapterResult<null>): Settlement {
	if (sent.ok) return { outcome: 'sent', failure: null };
	const outcome = sent.failure === 'UNSUPPORTED' ? 'app_not_installed' : 'failed';
	return { outcome, failure: sent.failure };
}
