import { z } from 'zod';

import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import { computeExpectedPeople } from './people.js';
import {
	findBridgeConnection,
	listPendingConnections,
	saveConnectionRevoked,
	type ConnectionRow,
	type RevokedConnectionRow
} from './store.js';

// Why a connection can no longer connect a tenant, in the words of its page and of the admin API.
export type SpentReason = 'used' | 'revoked' | 'expired';

// Whether a connection can still connect a tenant: null while it can. A URL that connected a tenant
// stays used, whatever its expiry or a revocation attempt since.
export function findSpentReason(connection: ConnectionRow): SpentReason | null {
	if (connection.usedAt !== null) return 'used';
	if (connection.revokedAt !== null) return 'revoked';
	return connection.expiresAt.getTime() <= Date.now() ? 'expired' : null;
}

export type PendingResult =
	| { readonly kind: 'listed'; readonly connections: readonly ConnectionRow[] }
	| { readonly kind: 'not found' };

// The connection URLs of a bridge that its tenant admins could still use, the oldest first, with their
// people as the allowlist has them now. A bridge that is deleted has none that can be: it is not found, as
// for an ask.
export async function fetchPendingConnections(
	deps: Pick<BridgeRunnerDeps, 'database'>,
	bridgeId: string
): Promise<PendingResult> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
	const pending = await listPendingConnections(deps.database, bridge.id);
	return {
		kind: 'listed',
		connections: pending.map((connection) => ({
			...connection,
			people: computeExpectedPeople(bridge.allowlist, connection.people)
		}))
	};
}

export type RevocationResult =
	| {
			readonly kind: 'revoked';
			readonly bridge: BridgeRow;
			readonly connection: RevokedConnectionRow;
	  }
	| { readonly kind: 'not found' }
	| { readonly kind: 'spent'; readonly bridge: BridgeRow; readonly reason: SpentReason };

const connectionIdSchema = z.guid();

// Whether a request names a connection by an id, which is all the trace keeps of what it typed.
export function isConnectionId(text: string): boolean {
	return connectionIdSchema.safeParse(text).success;
}

// How many times a revocation meets a connection that a tenant admin claims and gives back, before
// it says the connection is in use.
const REVOCATION_ATTEMPTS = 3;

// Revokes a pending connection URL of the bridge, which serves no more. One that connected a
// tenant, expired or was revoked already is refused with the reason its page gives, and a
// connection the bridge does not have, one of another bridge's included, is not found.
export async function revokeConnection(
	deps: Pick<BridgeRunnerDeps, 'database' | 'logger'>,
	bridgeId: string,
	id: string
): Promise<RevocationResult> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted' || !isConnectionId(id)) {
		return { kind: 'not found' };
	}
	for (let attempt = 0; attempt < REVOCATION_ATTEMPTS; attempt += 1) {
		const revoked = await saveConnectionRevoked(deps.database, bridge.id, id);
		if (revoked !== null) {
			deps.logger.info(
				{ bridge: bridge.id, organization: bridge.organizationId, connection: id },
				'connection url revoked'
			);
			return { kind: 'revoked', bridge, connection: revoked };
		}
		// Not revoked here: what the bridge has of it says why.
		const found = await findBridgeConnection(deps.database, bridge.id, id);
		if (found === null) return { kind: 'not found' };
		const reason = findSpentReason(found);
		if (reason !== null) return { kind: 'spent', bridge, reason };
		// Pending again: a tenant admin claimed it as the revocation came, and the connection went back
		// to its URL, as it does when the bridge refuses the tenant. The revocation takes it now.
	}
	return { kind: 'spent', bridge, reason: 'used' };
}
