import { reportError, type LogIds } from '../../infra/errors.js';
import { findBridge } from '../bridges/store.js';
import { saveAndRestart } from '../bridges/tenants-and-allowlist.js';
import type { ConnectionDeps } from './flow.js';
import { fetchPreparingTenants, hasSomeoneBecomeReady } from './readiness.js';

// What follows a session that made the account of at least one person ready in its tenant: the bridge
// starts again once, with the tenants that its people still wait for, so that its bot gives them the
// sign-in URL as it does after a change of the allowlist (#386, docs/decisions.md, 2026-12-25). It
// runs under the lock of the bridge's changes, and compares what the bridge's process was told at its
// last start with the readiness the records give then, so that one restart serves every account that
// any session made, whenever the people were added, and a session that made none restarts nothing,
// nor one that ends with nobody to tell. A bridge that is being deleted, or does not run, is not
// restarted, nor is one when the platform stops: both are read again as the restart is about to save,
// since the lock keeps out the changes and not a deletion. A restart that fails is logged and leaves
// the setup's result as it is: the bridge reads the readiness again at its next start.
export async function restartBridgeOfPeopleMadeReady(
	deps: ConnectionDeps,
	bridgeId: string,
	ids: LogIds
): Promise<void> {
	try {
		await deps.locks.run(bridgeId, async () => {
			const told = deps.told.find(bridgeId);
			const bridge = await findBridge(deps.database, bridgeId);
			if (told === null || bridge === null || bridge.state !== 'running') return;
			if (deps.setupRuns.isStopping) return;
			const now = await fetchPreparingTenants(
				deps.database,
				bridge,
				deps.config.onboarding !== null
			);
			if (!hasSomeoneBecomeReady(told, now)) {
				deps.logger.info(ids, 'bridge kept as it is after the session: no account made ready');
				return;
			}
			const result = await saveAndRestart(
				deps,
				bridge,
				{ name: 'readiness', isUnchanged: false },
				async () => {
					const latest = await findBridge(deps.database, bridgeId);
					return latest !== null && latest.state === 'running' && !deps.setupRuns.isStopping
						? latest
						: null;
				}
			);
			if (result.kind === 'failed') {
				deps.logger.warn(
					{ ...ids, step: result.step, reason: result.reason },
					'bridge not restarted for the accounts a session made ready'
				);
			}
		});
	} catch (error: unknown) {
		reportError(
			deps.logger,
			error,
			ids,
			'bridge restart for the accounts a session made ready failed'
		);
	}
}
