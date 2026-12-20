import { makeRandomToken } from '../../infra/crypto.js';
import { makeUrlUnder } from '../../infra/url.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import { hasHomeTenant } from '../bridges/tenants.js';
import { WAITING_FOR_HOME_TENANT, type ConnectionRole } from '../schema.js';
import { saveConnection, type ConnectionRow } from './store.js';

// How long a connection URL serves, unless it was used. The tenant admin may need days to find the
// right administrator.
export const CONNECTION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

// A connection URL is the public address's `connect` path, then its token.
export function makeConnectionUrl(publicUrl: string, token: string): string {
	return makeUrlUnder(publicUrl, `connect/${token}`).toString();
}

// A connection URL is for a bridge that runs, or that waits for its home tenant, which its home
// tenant's connection makes start.
export function isConnectable(bridge: BridgeRow): boolean {
	return bridge.state === 'running' || bridge.state === WAITING_FOR_HOME_TENANT;
}

// A bridge takes one home tenant: a URL for it is for a bridge that has none.
export function findRoleRefusal(
	bridge: BridgeRow,
	role: ConnectionRole
): 'home tenant exists' | null {
	return role === 'home' && hasHomeTenant(bridge.tenants) ? 'home tenant exists' : null;
}

export type AskResult =
	| { readonly kind: 'asked'; readonly connection: ConnectionRow; readonly url: string }
	| { readonly kind: 'not found' }
	| { readonly kind: 'not running'; readonly bridge: BridgeRow }
	| { readonly kind: 'home tenant exists' };

// Gives a URL for a tenant to connect to the bridge in its role: its token goes to the platform
// admin in the answer, and nowhere else.
export async function askConnection(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	role: ConnectionRole
): Promise<AskResult> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
	if (!isConnectable(bridge)) return { kind: 'not running', bridge };
	const refusal = findRoleRefusal(bridge, role);
	if (refusal !== null) return { kind: refusal };
	const token = makeRandomToken();
	const connection = await saveConnection(deps.database, {
		bridgeId: bridge.id,
		role,
		token,
		expiresAt: new Date(Date.now() + CONNECTION_LIFETIME_MS)
	});
	deps.logger.info(
		{ bridge: bridge.id, organization: bridge.organizationId, connection: connection.id, role },
		'connection url asked'
	);
	return { kind: 'asked', connection, url: makeConnectionUrl(deps.config.publicUrl, token) };
}
