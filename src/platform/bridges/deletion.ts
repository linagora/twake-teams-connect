import { countPendingCalls } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { summarizeError } from '../../infra/errors.js';
import { fetchLinkCounts } from '../../modules/link/counts.js';
import { hasRemovalToQueue } from '../../modules/removal/queued.js';
import { RegistrationRefusedError } from '../organizations/control-plane.js';
import { ForcedUpdateError } from '../organizations/forced-update.js';
import type { TraceAuthor } from '../trace/store.js';
import {
	BridgeNoticesPendingError,
	BridgeNotReadyError,
	describeFailure,
	describeReadiness,
	startBridge,
	startBridgeToRemove,
	type BridgeRunnerDeps
} from './creation.js';
import { dropBridgeDatabase, hasBridgeDatabase, withBridgeDatabase } from './databases.js';
import { copyBridgeLinkPeriods, endCopiedLinkPeriods } from './link-periods.js';
import { waitUntilNoneLeft } from './outbox-wait.js';
import {
	saveBridgeDeleted,
	saveBridgeDeleting,
	saveBridgeDeletionFailed,
	type BridgeRow
} from './store.js';
import { hasHomeTenant } from './tenants.js';

// How long a deletion lets the bridge's calls to the homeserver go without one less, before it
// gives up, and how often it looks.
const CALLS_STALL_MS = 120_000;
const CALLS_POLL_MS = 500;

// The steps of a bridge's deletion, in order, as a failure names the one it stopped at.
export type DeletionStep = 'links' | 'registrations' | 'database';

// What a platform admin does when the control plane will not take a bridge off its organization,
// which only the control plane can: the reason it gives says what stops it, and what is left of the
// deletion goes on once that is mended and the deletion is asked again.
const WHAT_TO_DO =
	'Unsuspend the organization or have its deployment repaired, then ask for the deletion again.';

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
// allowlist, ends its links, tells its internal users and closes its rooms in Twake Chat, and stops
// it, takes its registrations off its organization's Synapse, then drops its database and role, and
// erases its secrets, tenants and allowlist. Each step does what is left of it, so that a deletion
// run again for a bridge still `deleting`, after a failure or a stop of the platform, resumes; a
// deleted bridge stays as it is. Its row and its copied periods stay, for the statements. The mark
// may be there already, made by a deletion that does not wait for the bridge's turn (#330): it
// changes nothing for a deletion that goes on, and clears the failure of one that stopped
// meanwhile, the step that fails again saving its own. `author`, who asked, is kept with the mark
// for a platform that starts before the deletion ends, and is none for a deletion that nobody is
// known to have asked. A bridge that was never registered asks the control plane nothing, so that
// an organization it refuses to change, as one that is suspended or whose last deployment failed,
// does not stop the deletion (decisions, 2026-12-31).
export async function deleteBridge(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	author: TraceAuthor | null
): Promise<DeletionResult> {
	return deps.locks.run(bridgeId, async () => {
		const marked = await saveBridgeDeleting(deps.database, bridgeId, author);
		if (marked.kind === 'not found') return { kind: 'not found' };
		if (marked.kind === 'deleted') {
			return { kind: 'deleted', bridge: marked.bridge, removed: false };
		}
		// Whatever marked the bridge, its links end whatever its allowlist says.
		const bridge = { ...marked.bridge, allowlist: [] };
		const ids = { bridge: bridge.id, organization: bridge.organizationId };
		let step: DeletionStep = 'links';
		try {
			await endLinksAndStop(deps, bridge, { beingRemoved: true });
			step = 'registrations';
			if (bridge.mayBeRegistered) {
				await deps.registrar.unregister(bridge);
			} else {
				deps.logger.info(ids, 'bridge never registered, deleted without asking the control plane');
			}
			step = 'database';
			await dropBridgeDatabase(deps.config.databaseAdminUrl, bridge.id);
		} catch (error: unknown) {
			const reason = describeDeletionFailure(step, error);
			deps.logger.warn(
				{ ...ids, step, reason, error: summarizeError(error) },
				'bridge deletion failed'
			);
			await saveBridgeDeletionFailed(deps.database, bridge.id, { step, reason });
			return {
				kind: 'failed',
				bridge: { ...bridge, failedStep: step, failedReason: reason },
				step,
				reason
			};
		}
		const deleted = (await saveBridgeDeleted(deps.database, bridge.id, new Date())) ?? bridge;
		deps.logger.info(ids, 'bridge deleted');
		return { kind: 'deleted', bridge: deleted, removed: true };
	});
}

// What a step's failure tells the platform admin: for a registered bridge that the control plane
// refuses to take off its organization, or holds the deployment stopped for, the control plane's
// reason, then what to do and in which order.
function describeDeletionFailure(step: DeletionStep, error: unknown): string {
	const reason = describeFailure(error);
	const isHeldByControlPlane =
		error instanceof RegistrationRefusedError || error instanceof ForcedUpdateError;
	return step === 'registrations' && isHeldByControlPlane
		? `${reason.replace(/\.+$/, '')}. ${WHAT_TO_DO}`
		: reason;
}

// What the platform asks of a bridge's last start.
export interface LastStart {
	// Whether the bridge is deleted: its start then tells each internal user that the bridge is
	// removed and closes its rooms in Twake Chat (#318). A bridge that only loses its home tenant
	// may come back, and keeps them, as its start tells the links the allowlist no longer allows.
	readonly beingRemoved: boolean;
}

// Stops the bridge, so that no link starts anymore. While its database holds a link, or a call to
// the homeserver, or, for a bridge that is being removed, a removal to queue, and the control plane
// still deploys its organization's Twake Chat, it starts the bridge again: with the allowlist of
// the row it is given, which its callers empty, the start ends each link as an unlink does and the
// bridge bot tells each internal user; as a removal, it also closes the rooms. It waits for the
// bridge's calls to the homeserver before it stops the bridge again. Then it copies the bridge's
// periods a last time, and ends those the start did not end, as the bridge's links end with its
// database.
export async function endLinksAndStop(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	last: LastStart
): Promise<void> {
	await deps.processes.find(bridge.id)?.stop();
	if (await hasBridgeTables(deps, bridge)) {
		// A bridge that waits for its home tenant is registered nowhere: its bot cannot act in Twake Chat,
		// whose rooms stay as its last disconnection left them.
		const beingRemoved = last.beingRemoved && hasHomeTenant(bridge.tenants);
		if (
			(await withBridgeDatabase(deps, bridge, (database) => hasWorkLeft(database, beingRemoved))) &&
			(await deps.registrar.isDeployed(bridge))
		) {
			await finishBridgeWork(deps, bridge, beingRemoved);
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

async function hasWorkLeft(database: DatabaseHandle, beingRemoved: boolean): Promise<boolean> {
	const counts = await fetchLinkCounts(database);
	if (counts.some(({ count }) => count > 0) || (await countPendingCalls(database)) > 0) return true;
	return beingRemoved && (await hasRemovalToQueue(database));
}

// Starts the bridge, as the removal it is or not, waits until it is ready, then until its outbox is
// empty, which it waits for as long as the calls left go on getting fewer, and stops it, as it does
// when either wait fails.
async function finishBridgeWork(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	beingRemoved: boolean
): Promise<void> {
	const started = beingRemoved
		? await startBridgeToRemove(deps, bridge)
		: await startBridge(deps, bridge);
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
	return waitUntilNoneLeft(() => countPendingCalls(database), {
		stallMs: CALLS_STALL_MS,
		pollMs: CALLS_POLL_MS
	});
}
