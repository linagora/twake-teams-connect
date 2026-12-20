import { setTimeout as sleep } from 'node:timers/promises';

import { countPendingCalls } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { summarizeError } from '../../infra/errors.js';
import { fetchLinkCounts } from '../../modules/link/counts.js';
import {
	BridgeNoticesPendingError,
	BridgeNotReadyError,
	describeFailure,
	describeReadiness,
	startBridge,
	type BridgeRunnerDeps
} from './creation.js';
import { dropBridgeDatabase, hasBridgeDatabase, withBridgeDatabase } from './databases.js';
import { copyBridgeLinkPeriods, endCopiedLinkPeriods } from './link-periods.js';
import {
	findBridge,
	saveBridgeDeleted,
	saveBridgeDeleting,
	saveBridgeState,
	type BridgeRow
} from './store.js';

// How long a deletion waits for the bridge's notices to reach the homeserver, and how often it
// looks.
const NOTICES_TIMEOUT_MS = 120_000;
const NOTICES_POLL_MS = 500;

// The steps of a bridge's deletion, in order, as a failure names the one it stopped at.
export type DeletionStep = 'links' | 'registrations' | 'database';

// A bridge already deleted answers `deleted` too, with `removed` false: this deletion removed
// nothing, which the trace says.
export type DeletionResult =
	| { readonly kind: 'deleted'; readonly bridge: BridgeRow; readonly removed: boolean }
	| { readonly kind: 'not found' }
	| {
			readonly kind: 'failed';
			readonly bridge: BridgeRow;
			readonly step: DeletionStep;
			readonly reason: string;
	  };

// Deletes a bridge and its data, after the bridge's other work: marks it `deleting`, with an empty
// allowlist, ends its links and stops it, takes its registrations off its organization's Synapse,
// then drops its database and role, and erases its secrets, tenants and allowlist. Each step does
// what is left of it, so that a deletion run again for a bridge still `deleting`, after a failure
// or a stop of the platform, resumes; a deleted bridge stays as it is. Its row and its copied
// periods stay, for the statements.
export async function deleteBridge(
	deps: BridgeRunnerDeps,
	bridgeId: string
): Promise<DeletionResult> {
	return deps.locks.run(bridgeId, async () => {
		const found = await findBridge(deps.database, bridgeId);
		if (found === null) return { kind: 'not found' };
		if (found.state === 'deleted') return { kind: 'deleted', bridge: found, removed: false };
		const bridge = (await saveBridgeDeleting(deps.database, bridgeId)) ?? found;
		const ids = { bridge: bridge.id, organization: bridge.organizationId };
		let step: DeletionStep = 'links';
		try {
			await endLinksAndStop(deps, bridge);
			step = 'registrations';
			await deps.registrar.unregister(bridge);
			step = 'database';
			await dropBridgeDatabase(deps.config.databaseAdminUrl, bridge.id);
		} catch (error: unknown) {
			const reason = describeFailure(error);
			deps.logger.warn(
				{ ...ids, step, reason, error: summarizeError(error) },
				'bridge deletion failed'
			);
			await saveBridgeState(deps.database, bridge.id, 'deleting', step);
			return { kind: 'failed', bridge: { ...bridge, failedStep: step }, step, reason };
		}
		const deleted = (await saveBridgeDeleted(deps.database, bridge.id, new Date())) ?? bridge;
		deps.logger.info(ids, 'bridge deleted');
		return { kind: 'deleted', bridge: deleted, removed: true };
	});
}

// Stops the bridge, so that no link starts anymore. While its database holds a link, or a call to
// the homeserver, and the control plane still deploys its organization's Twake Chat, it starts the
// bridge again with the allowlist of the row it is given, which its callers empty: the start ends
// each link as an unlink does, and the bridge bot tells each internal user, whose notices it waits
// for before it stops the bridge again. Then it copies the bridge's periods a last time, and ends
// those the start did not end, as the bridge's links end with its database.
export async function endLinksAndStop(deps: BridgeRunnerDeps, bridge: BridgeRow): Promise<void> {
	await deps.processes.find(bridge.id)?.stop();
	if (await hasBridgeTables(deps, bridge)) {
		if (
			(await withBridgeDatabase(deps, bridge, hasWorkLeft)) &&
			(await deps.registrar.isDeployed(bridge))
		) {
			await finishBridgeWork(deps, bridge);
		}
		await copyBridgeLinkPeriods(deps, bridge);
	}
	await endCopiedLinkPeriods(deps.database, bridge.id, new Date());
}

// Whether the bridge made its tables, which it does at its first start: a bridge whose creation
// stopped before has neither links nor periods.
async function hasBridgeTables(deps: BridgeRunnerDeps, bridge: BridgeRow): Promise<boolean> {
	if (!(await hasBridgeDatabase(deps.config.databaseAdminUrl, bridge.id))) return false;
	return withBridgeDatabase(deps, bridge, async (database) => {
		const [table] = await database.sql<
			{ present: boolean }[]
		>`select to_regclass('links') is not null as present`;
		return table?.present === true;
	});
}

async function hasWorkLeft(database: DatabaseHandle): Promise<boolean> {
	const counts = await fetchLinkCounts(database);
	return counts.some(({ count }) => count > 0) || (await countPendingCalls(database)) > 0;
}

// Starts the bridge, waits until it is ready, then until its outbox is empty, and stops it, as it
// does when either wait fails.
async function finishBridgeWork(deps: BridgeRunnerDeps, bridge: BridgeRow): Promise<void> {
	const started = await startBridge(deps, bridge);
	try {
		const notReady = describeReadiness(
			await started.waitUntilReady(deps.config.bridgeReadyTimeoutMs)
		);
		if (notReady !== null) throw new BridgeNotReadyError(notReady);
		if (!(await withBridgeDatabase(deps, bridge, waitUntilOutboxEmpty))) {
			throw new BridgeNoticesPendingError(
				"The bridge's notices did not reach the homeserver in time"
			);
		}
	} finally {
		await started.stop();
	}
}

async function waitUntilOutboxEmpty(database: DatabaseHandle): Promise<boolean> {
	const deadline = Date.now() + NOTICES_TIMEOUT_MS;
	while (Date.now() < deadline) {
		if ((await countPendingCalls(database)) === 0) return true;
		await sleep(NOTICES_POLL_MS);
	}
	return false;
}
