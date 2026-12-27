import { and, eq, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Counter } from 'prom-client';

import type { DatabaseHandle, DatabaseTransaction } from '../../../infra/db.js';
import type { Logger } from '../../../infra/logger.js';
import { activityNotifications } from '../activity-notifications/schema.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { pairings } from './schema.js';

// Why a pairing ends (spec #495, "The end of a pairing"): its Teams colleague signs out of the Twake
// Chat tab, no push came for it since its bound, or Microsoft no longer knows its Teams user.
export type PairingEndCause = 'signed_out' | 'unused' | 'teams_user_unknown';

// A pairing that ended, by the ids its log line names.
export interface EndedPairing {
	readonly id: string;
	readonly tenantId: string | null;
}

export interface PairingEndDeps {
	readonly database: DatabaseHandle;
	readonly registry: TenantRegistry;
	readonly pairingEnds: Counter<'cause'>;
	readonly logger: Logger;
}

// Stamps the pairing with the push that came for it, and holds it until the transaction ends, so that
// its end waits and erases what the push stored. False for a pairing that ended meanwhile.
export async function stampPush(tx: DatabaseTransaction, pairingId: string): Promise<boolean> {
	const stamped = await tx
		.update(pairings)
		.set({ lastPushedAt: sql`now()` })
		.where(eq(pairings.id, pairingId))
		.returning({ id: pairings.id });
	return stamped.length > 0;
}

// Deletes the pairings that the condition names. Whoever ends pairings and changes their activity
// notifications deletes the pairings first: each push that holds one has then stored its own, and
// two that end the same pairing never wait for each other.
export async function deletePairings(
	tx: DatabaseTransaction,
	registry: TenantRegistry,
	condition: SQL | undefined
): Promise<EndedPairing[]> {
	return tx
		.delete(pairings)
		.where(condition)
		.returning({ id: pairings.id, tenantId: registry.computeTenantId(pairings.tenantId) });
}

// Ends the pairings that the condition names, each with its activity notifications that still wait,
// and tells how many.
export async function endPairings(
	deps: PairingEndDeps,
	condition: SQL | undefined,
	cause: PairingEndCause
): Promise<number> {
	const ended = await deps.database.db.transaction(async (tx) => {
		const deleted = await deletePairings(tx, deps.registry, condition);
		if (deleted.length > 0) {
			const ids = deleted.map(({ id }) => id);
			await tx
				.delete(activityNotifications)
				.where(
					and(inArray(activityNotifications.pairingId, ids), isNull(activityNotifications.outcome))
				);
		}
		return deleted;
	});
	countAndLogEnds(deps, ended, cause);
	return ended.length;
}

// Ends the pairings that no push came for since the bound: a session that an administrator or the
// homeserver ended tells the service nothing. By the database's clock, which stamps each push.
export async function endUnusedPairings(deps: PairingEndDeps, maxIdleMs: number): Promise<void> {
	const bound = sql`now() - make_interval(secs => ${maxIdleMs / 1_000})`;
	await endPairings(deps, lte(pairings.lastPushedAt, bound), 'unused');
}

// Only the tenant admin's doing ends the pairings of a Teams user that Microsoft no longer knows, and
// the bridge admin may want to know of it.
export function countAndLogEnds(
	{ pairingEnds, logger }: Pick<PairingEndDeps, 'pairingEnds' | 'logger'>,
	ended: readonly EndedPairing[],
	cause: PairingEndCause
): void {
	ended.forEach(({ id: pairingId, tenantId }) => {
		pairingEnds.inc({ cause });
		const level = cause === 'teams_user_unknown' ? 'warn' : 'info';
		logger[level]({ pairingId, tenantId, cause }, 'pairing ended');
	});
}
