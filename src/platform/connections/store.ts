import { and, asc, eq, gt, isNull, lt } from 'drizzle-orm';

import { hashToken, type Sealed } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import {
	connectionAttempts,
	connections,
	type ConnectionRole,
	type ConnectionStep
} from '../schema.js';

export type ConnectionRow = typeof connections.$inferSelect;
export type AttemptRow = typeof connectionAttempts.$inferSelect;

export async function saveConnection(
	database: DatabaseHandle,
	values: {
		readonly bridgeId: string;
		readonly role: ConnectionRole;
		readonly token: string;
		readonly expiresAt: Date;
	}
): Promise<ConnectionRow> {
	const { token, ...rest } = values;
	const [saved] = await database.db
		.insert(connections)
		.values({ ...rest, tokenHash: hashToken(token) })
		.returning();
	if (saved === undefined) throw new Error('The connection was not saved');
	return saved;
}

export async function findConnectionByToken(
	database: DatabaseHandle,
	token: string
): Promise<ConnectionRow | null> {
	const [found] = await database.db
		.select()
		.from(connections)
		.where(eq(connections.tokenHash, hashToken(token)));
	return found ?? null;
}

export async function findConnection(
	database: DatabaseHandle,
	id: string
): Promise<ConnectionRow | null> {
	const [found] = await database.db.select().from(connections).where(eq(connections.id, id));
	return found ?? null;
}

// The connections of a bridge that a tenant admin could still use, the oldest first.
export async function listPendingConnections(
	database: DatabaseHandle,
	bridgeId: string
): Promise<ConnectionRow[]> {
	return database.db
		.select()
		.from(connections)
		.where(
			and(
				eq(connections.bridgeId, bridgeId),
				isNull(connections.usedAt),
				gt(connections.expiresAt, new Date())
			)
		)
		.orderBy(asc(connections.createdAt), asc(connections.id));
}

// Saves a leg of a connection that Microsoft will send the browser back from, once, under the hash
// of its state. The legs left unanswered past their time go.
export async function saveAttempt(
	database: DatabaseHandle,
	values: {
		readonly state: string;
		readonly connectionId: string;
		readonly step: ConnectionStep;
		readonly tenantId?: string;
		readonly sealedCodeVerifier?: Sealed;
		readonly expiresAt: Date;
	}
): Promise<void> {
	await database.db.transaction(async (tx) => {
		await tx.delete(connectionAttempts).where(lt(connectionAttempts.expiresAt, new Date()));
		await tx.insert(connectionAttempts).values({
			stateHash: hashToken(values.state),
			connectionId: values.connectionId,
			step: values.step,
			tenantId: values.tenantId ?? null,
			codeVerifier: values.sealedCodeVerifier?.ciphertext ?? null,
			keyId: values.sealedCodeVerifier?.keyId ?? null,
			expiresAt: values.expiresAt
		});
	});
}

// Takes a leg back: it is deleted as it is read, so that a state serves once, and a leg past its
// time is not given.
export async function takeAttempt(
	database: DatabaseHandle,
	state: string,
	step: ConnectionStep
): Promise<AttemptRow | null> {
	const [taken] = await database.db
		.delete(connectionAttempts)
		.where(
			and(eq(connectionAttempts.stateHash, hashToken(state)), eq(connectionAttempts.step, step))
		)
		.returning();
	return taken === undefined || taken.expiresAt.getTime() < Date.now() ? null : taken;
}

// The connection is used by the tenant it connects, unless another request used it first or it
// expired: only one request gets it.
export async function claimConnection(
	database: DatabaseHandle,
	id: string,
	tenantId: string
): Promise<boolean> {
	const claimed = await database.db
		.update(connections)
		.set({ usedAt: new Date(), tenantId })
		.where(
			and(eq(connections.id, id), isNull(connections.usedAt), gt(connections.expiresAt, new Date()))
		)
		.returning({ id: connections.id });
	return claimed.length > 0;
}

// Gives the connection back to its URL, as when the tenant it claimed was not connected after all.
export async function releaseConnection(database: DatabaseHandle, id: string): Promise<void> {
	await database.db
		.update(connections)
		.set({ usedAt: null, tenantId: null })
		.where(eq(connections.id, id));
}
