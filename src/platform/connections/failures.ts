import type { BridgeRunnerDeps } from '../bridges/creation.js';
import type { BridgeRow } from '../bridges/store.js';
import type { ConnectionFailure, TraceTarget } from '../schema.js';
import { recordChange } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import { saveConnectionFailure, type ConnectionRow } from './store.js';

// Where a tenant admin's way through a connection URL stopped: the URL's page and its button to
// Microsoft, Microsoft's answer to the consent, or its answer to the sign-in, or to the onboarding
// app's page.
export type UseStep = 'open' | 'consent' | 'sign-in' | 'onboarding';

// The connection a tenant admin goes through, and its bridge.
export interface OpenedConnection {
	readonly connection: ConnectionRow;
	readonly bridge: BridgeRow;
}

// Whoever once held a URL can ask its page again and again, and the trace is kept: a failure that
// the URL's row holds already, recorded within this time, is not recorded again.
const RECORD_AGAIN_AFTER_MS = 10 * 60 * 1000;

type FailureDeps = Pick<BridgeRunnerDeps, 'database' | 'logger'>;

// Records a use that failed, by ids, under the author of the URL's ask, and keeps why on the URL.
// Nothing here changes the bridge's tenants: a use that fails leaves them as they were. The tenant
// that the record names is the one that the use came to: for an update URL it is the tenant the URL
// is for, and never the tenant of an account that signed in elsewhere.
export async function recordFailedUse(
	deps: FailureDeps,
	step: UseStep,
	failure: ConnectionFailure,
	{ connection, bridge }: OpenedConnection,
	tenantId: string | null
): Promise<void> {
	if (isRecordedLately(connection, failure)) return;
	const named = connection.forTenantId ?? tenantId;
	await recordChange(deps, readAuthor(connection), {
		action: 'connection.use',
		organizationId: bridge.organizationId,
		targets: [
			{ kind: 'bridge', id: bridge.id, change: null },
			...(named === null
				? []
				: [{ kind: 'tenant', id: named, change: null } satisfies TraceTarget]),
			{ kind: 'connection', id: connection.id, change: null }
		],
		outcome: 'failed',
		step,
		reason: failure
	});
	await keepFailure(deps, connection, failure);
}

// Keeps on the URL why the last attempt through it failed, and when, for whoever gave it to read.
export async function keepFailure(
	deps: FailureDeps,
	connection: ConnectionRow,
	failure: ConnectionFailure
): Promise<void> {
	await saveConnectionFailure(deps.database, connection.id, failure);
}

function isRecordedLately(connection: ConnectionRow, failure: ConnectionFailure): boolean {
	return (
		connection.failure === failure &&
		connection.failedAt !== null &&
		Date.now() - connection.failedAt.getTime() < RECORD_AGAIN_AFTER_MS
	);
}
