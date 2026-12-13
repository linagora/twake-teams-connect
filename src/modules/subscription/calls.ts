import type { SecretBox } from '../../infra/crypto.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import type { AdapterResult, LinkAccess, TeamsAdapter } from '../../product/port.js';
import { countRateLimited, makeFailedCall } from '../bridging/retry.js';
import { fetchFreshAccess, type LinkCredentials } from '../link/refresh-token.js';

export type SubscriptionOperation = 'create' | 'renew' | 'delete';

export interface SubscriptionCallDeps {
	readonly adapter: TeamsAdapter;
	readonly secretBox: SecretBox;
	readonly logger: Logger;
	readonly metrics: Metrics;
}

// The subscription of a link that has ended, with the link's credentials, which no row holds any
// more: only memory keeps them, until the subscription is deleted at Graph.
export interface EndedSubscription {
	readonly linkId: string;
	readonly subscriptionId: string;
	readonly credentials: LinkCredentials;
}

// Deletes the subscriptions of ended links at Graph, once the transaction that ended the links has
// committed. Each refresh token serves once more, and the one it returns is dropped. A
// subscription the bridge cannot delete expires on its own, and the notification endpoint drops
// what it sends meanwhile.
export async function deleteEndedSubscriptions(
	deps: SubscriptionCallDeps,
	ended: readonly EndedSubscription[]
): Promise<void> {
	for (const { linkId, subscriptionId, credentials } of ended) {
		const ids = { linkId, subscriptionId };
		try {
			const refreshed = await fetchFreshAccess(deps, credentials, ids);
			if (!refreshed.ok) {
				countSubscriptionCall(deps.metrics, 'delete', refreshed);
				countRateLimited(deps.metrics, makeFailedCall('refreshAccess', refreshed));
				deps.logger.warn({ ...ids, failure: refreshed.failure }, 'subscription left to expire');
				continue;
			}
			await deleteSubscriptionWithAccess(deps, refreshed.value.access, subscriptionId, ids);
		} catch (error: unknown) {
			reportError(deps.logger, error, ids, 'subscription deletion failed');
			deps.metrics.subscriptionCalls.inc({ operation: 'delete', result: 'failed' });
		}
	}
}

export async function deleteSubscriptionWithAccess(
	deps: SubscriptionCallDeps,
	access: LinkAccess,
	subscriptionId: string,
	ids: LogIds
): Promise<void> {
	const deleted = await requestSubscriptionDeletion(deps, access, subscriptionId);
	logSubscriptionDeletion(deps.logger, deleted, ids);
}

export async function requestSubscriptionDeletion(
	deps: SubscriptionCallDeps,
	access: LinkAccess,
	subscriptionId: string
): Promise<AdapterResult<null>> {
	const deleted = await deps.adapter.deleteSubscription(access, subscriptionId);
	countSubscriptionCall(deps.metrics, 'delete', deleted);
	if (!deleted.ok) countRateLimited(deps.metrics, makeFailedCall('deleteSubscription', deleted));
	return deleted;
}

// A subscription Graph no longer has counts as deleted; one it kept is left to expire.
export function logSubscriptionDeletion(
	logger: Logger,
	deleted: AdapterResult<null>,
	ids: LogIds
): void {
	if (deleted.ok || deleted.failure === 'NOT_FOUND') {
		logger.info({ ...ids, result: deleted.ok ? 'done' : 'not found' }, 'subscription deleted');
		return;
	}
	logger.warn({ ...ids, failure: deleted.failure }, 'subscription left to expire');
}

// Counting cannot fail, and has nothing to tell the caller.
export function countSubscriptionCall(
	metrics: Metrics,
	operation: SubscriptionOperation,
	result: AdapterResult<unknown>
): void {
	metrics.subscriptionCalls.inc({
		operation,
		result: result.ok ? 'done' : result.failure.toLowerCase()
	});
}
