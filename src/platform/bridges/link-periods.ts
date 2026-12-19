import { and, eq, isNull, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import { fetchLinkPeriods, type LinkPeriod } from '../../modules/link/periods.js';
import { linkPeriods } from '../schema.js';
import type { BridgePeriod } from '../statements.js';
import type { BridgeRunnerDeps } from './creation.js';
import { withBridgeDatabase } from './databases.js';
import { listBridgesIn, type BridgeRow } from './store.js';

const COPY_LOCK = 'twake-teams-connect:platform-link-periods-copy';
// A pass that runs longer is stuck, which a report says: the copy waits on the bridges' databases
// alone, and turns no probe false, since a restart of the platform would stop every bridge.
const STUCK_AFTER_MS = 600_000;
// Postgres takes up to 65535 parameters in a statement, six for each period.
const PERIODS_PER_STATEMENT = 1_000;

export type LinkPeriodsCopyDeps = Pick<
	BridgeRunnerDeps,
	'config' | 'database' | 'secretBox' | 'logger'
>;

// Copies each running bridge's link periods into the platform's database, at the platform's start
// and every PLATFORM_LINK_PERIODS_COPY_SECONDS. A pass that ends with the platform's stop leaves
// the bridges it did not reach to the next start.
export function makeLinkPeriodsCopy(deps: LinkPeriodsCopyDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: COPY_LOCK,
		pollIntervalMs: deps.config.linkPeriodsCopyMs,
		stuckAfterMs: STUCK_AFTER_MS,
		failureMessage: 'link periods copy failed',
		runPass: async (isStopping) => {
			for (const bridge of await listBridgesIn(deps.database, 'running')) {
				if (isStopping()) return;
				try {
					const copied = await copyBridgeLinkPeriods(deps, bridge);
					deps.logger.debug({ bridge: bridge.id, periods: copied }, 'link periods copied');
				} catch (error: unknown) {
					reportError(deps.logger, error, { bridge: bridge.id }, 'link periods copy failed');
				}
			}
		}
	});
}

// Copies the bridge's periods, as the copy's passes do, which leave a bridge whose database does
// not answer with its last copy, and as a deletion does a last time.
export async function copyBridgeLinkPeriods(
	deps: LinkPeriodsCopyDeps,
	bridge: BridgeRow
): Promise<number> {
	const periods = await fetchBridgeLinkPeriods(deps, bridge);
	await saveLinkPeriods(deps.database, bridge.id, periods);
	return periods.length;
}

// The platform reads them as the bridge's role, from the bridge's database, through the bridge's
// own query: the bridge serves no list of its internal users.
async function fetchBridgeLinkPeriods(
	deps: LinkPeriodsCopyDeps,
	bridge: BridgeRow
): Promise<LinkPeriod[]> {
	return withBridgeDatabase(deps, bridge, fetchLinkPeriods);
}

// Ends the bridge's copied periods that are still open, as its deletion ends its links: with its
// database, whether its last start ended them or not.
export async function endCopiedLinkPeriods(
	database: DatabaseHandle,
	bridgeId: string,
	endedAt: Date
): Promise<void> {
	await database.db
		.update(linkPeriods)
		.set({ endedAt })
		.where(and(eq(linkPeriods.bridgeId, bridgeId), isNull(linkPeriods.endedAt)));
}

// A period copied again takes its end, once: a closed period never opens again, not even from a
// bridge's database restored from an older state.
async function saveLinkPeriods(
	database: DatabaseHandle,
	bridgeId: string,
	periods: readonly LinkPeriod[]
): Promise<void> {
	for (let index = 0; index < periods.length; index += PERIODS_PER_STATEMENT) {
		const chunk = periods.slice(index, index + PERIODS_PER_STATEMENT);
		await database.db
			.insert(linkPeriods)
			.values(
				chunk.map((period) => ({
					bridgeId,
					periodId: period.id,
					matrixUserId: period.matrixUserId,
					tenantId: period.tenantId,
					startedAt: period.startedAt,
					endedAt: period.endedAt
				}))
			)
			.onConflictDoUpdate({
				target: [linkPeriods.bridgeId, linkPeriods.periodId],
				set: { endedAt: sql`excluded.ended_at` },
				setWhere: isNull(linkPeriods.endedAt)
			});
	}
}

// The copied periods of a bridge, or of every bridge.
export async function fetchCopiedLinkPeriods(
	database: DatabaseHandle,
	bridgeId: string | null = null
): Promise<BridgePeriod[]> {
	return database.db
		.select({
			bridgeId: linkPeriods.bridgeId,
			matrixUserId: linkPeriods.matrixUserId,
			startedAt: linkPeriods.startedAt,
			endedAt: linkPeriods.endedAt
		})
		.from(linkPeriods)
		.where(bridgeId === null ? undefined : eq(linkPeriods.bridgeId, bridgeId));
}
