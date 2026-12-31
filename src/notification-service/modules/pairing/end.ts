import { and, desc, eq, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Counter } from 'prom-client';

import type { DatabaseHandle, DatabaseTransaction } from '../../../infra/db.js';
import type { Logger } from '../../../infra/logger.js';
import { activityNotifications } from '../activity-notifications/schema.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { pairings } from './schema.js';

// Why a pairing ends (spec #495, "The end of a pairing"): its Teams colleague signs out of the Twake
// Chat tab, no push came for it since its bound, they paired more sessions since than the service
// keeps, or Microsoft no longer knows its Teams user.
export type PairingEndCause = 'signed_out' | 'unused' | 'too_many' | 'teams_user_unknown';

// The pairings kept of one Teams user in one home tenant: each session of the tab makes its own, and
// a session that ends without a sign-out leaves its own behind for as long as a year.
export const MOST_PAIRINGS = 50;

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
	const ended = await deps.database.db.transaction((tx) =>
		erasePairings(tx, deps.registry, condition)
	);
	countAndLogEnds(deps, ended, cause);
	return ended.length;
}

async function erasePairings(
	tx: DatabaseTransaction,
	registry: TenantRegistry,
	condition: SQL | undefined
): Promise<EndedPairing[]> {
	const deleted = await deletePairings(tx, registry, condition);
	if (deleted.length > 0) {
		const ids = deleted.map(({ id }) => id);
		await tx
			.delete(activityNotifications)
			.where(
				and(inArray(activityNotifications.pairingId, ids), isNull(activityNotifications.outcome))
			);
	}
	return deleted;
}

// Ends the pairings that no push came for since the bound: a session that an administrator or the
// homeserver ended tells the service nothing. By the database's clock, which stamps each push.
export async function endUnusedPairings(deps: PairingEndDeps, maxIdleMs: number): Promise<void> {
	const bound = sql`now() - make_interval(secs => ${maxIdleMs / 1_000})`;
	await endPairings(deps, lte(pairings.lastPushedAt, bound), 'unused');
}

// Erases, in the transaction that stores a new pairing of the Teams user, theirs past the latest
// MOST_PAIRINGS: those that a push came for, or that were made, the longest ago. One activity
// notification tells a Teams user of a message, whichever of their pairings its push came for, so
// that those that stay go on telling them.
export async function eraseOldestPairings(
	tx: DatabaseTransaction,
	registry: TenantRegistry,
	{ tenantId, teamsUserId }: { readonly tenantId: string; readonly teamsUserId: string }
): Promise<EndedPairing[]> {
	const oldest = tx
		.select({ id: pairings.id })
		.from(pairings)
		.where(
			and(
				eq(pairings.teamsUserId, teamsUserId),
				eq(registry.computeTenantId(pairings.tenantId), tenantId)
			)
		)
		.orderBy(desc(pairings.lastPushedAt), desc(pairings.pairedAt))
		.offset(MOST_PAIRINGS);
	return erasePairings(tx, registry, inArray(pairings.id, oldest));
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
