import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge } from '../bridges/store.js';
import { listPendingConnections, type ConnectionRow } from './store.js';

export type PendingResult =
	| { readonly kind: 'listed'; readonly connections: readonly ConnectionRow[] }
	| { readonly kind: 'not found' };

// The connection URLs of a bridge that its tenant admins could still use, the oldest first. A bridge
// that is deleted has none that can be: it is not found, as for an ask.
export async function fetchPendingConnections(
	deps: Pick<BridgeRunnerDeps, 'database'>,
	bridgeId: string
): Promise<PendingResult> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
	return { kind: 'listed', connections: await listPendingConnections(deps.database, bridge.id) };
}
