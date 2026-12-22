import type { DatabaseHandle } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import { deleteBridgeAs, resumeCreationAs } from '../trace/changes.js';
import { resumeCreation, type BridgeRunnerDeps } from './creation.js';
import { deleteBridge } from './deletion.js';
import { listBridgesIn, readAskedBy, type BridgeRow } from './store.js';

// The bridges whose creation or deletion a stop of the platform interrupted: a reader takes a bridge
// that is `creating` or `deleting` with no failed step for work that goes on, which nothing does once
// the process that made it is gone. It is read before the platform accepts a call, so that the work
// that a call asks for after the platform started is never taken for work that a stop interrupted.
// Work that had stopped at a step waits to be asked again, as it did.
export async function fetchInterruptedBridgeWork(
	database: DatabaseHandle
): Promise<readonly BridgeRow[]> {
	const creating = await listBridgesIn(database, 'creating');
	const deleting = await listBridgesIn(database, 'deleting');
	return [...creating, ...deleting].filter((bridge) => bridge.failedStep === null);
}

// Goes on with that work, each on its own, in its bridge's turn, and records it once it ended, under
// the author who asked for it, whom the bridge's row remembers. It returns at once, since the work
// takes minutes and the platform has the bridges that run to start: each piece tells how it began and
// how it ended in the log, and in the trace when it has an author. The platform runs alone (ADR
// 0009): its Deployment keeps one platform at a time, upgrades included, with `replicas: 1` and the
// `Recreate` strategy (charts/twake-teams-connect/templates/platform/deployment.yaml), so that a
// rollout does not run the same work in two platforms.
export function resumeBridgeWorkAndForget(
	deps: BridgeRunnerDeps,
	interrupted: readonly BridgeRow[]
): void {
	for (const bridge of interrupted) {
		const work = bridge.state === 'creating' ? 'creation' : 'deletion';
		const ids = { bridge: bridge.id, organization: bridge.organizationId, work };
		deps.logger.info(ids, 'bridge work goes on after a stop of the platform');
		resumeWork(deps, bridge, work).catch((error: unknown) => {
			reportError(
				deps.logger,
				error,
				ids,
				'bridge work did not go on after a stop of the platform'
			);
		});
	}
}

// Goes on with one bridge's work. A platform which did not keep the author who asked left work going
// on without one: it goes on all the same, and nothing records it, since a record names its author.
async function resumeWork(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	work: 'creation' | 'deletion'
): Promise<void> {
	const author = readAskedBy(bridge);
	if (work === 'deletion') {
		await (author === null
			? deleteBridge(deps, bridge.id, null)
			: deleteBridgeAs(deps, author, bridge.id));
		return;
	}
	await (author === null
		? resumeCreation(deps, bridge.id)
		: resumeCreationAs(deps, author, bridge.id));
}
