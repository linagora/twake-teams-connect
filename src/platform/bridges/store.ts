import { randomBytes } from 'node:crypto';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';

import type { Sealed } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { bridges, WAITING_FOR_HOME_TENANT, type BridgeState } from '../schema.js';

export type BridgeRow = typeof bridges.$inferSelect;

// What a platform admin asks of a bridge: the organization's Twake Chat, and its tenants in the
// bridge's format.
export interface BridgeRequest {
	readonly organizationId: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	readonly tenants: unknown;
}

// A bridge's id names its database, its role, its Secrets and its paths: 48 random bits in hex.
export function makeBridgeId(): string {
	return randomBytes(6).toString('hex');
}

export function isBridgeId(text: string): boolean {
	return /^[0-9a-f]{12}$/.test(text);
}

// Saves a new bridge, `creating`, or nothing when its organization has a bridge already.
export async function saveBridge(
	database: DatabaseHandle,
	id: string,
	request: BridgeRequest,
	sealedSecrets: Sealed
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.insert(bridges)
		.values({
			id,
			...request,
			allowlist: [],
			secrets: sealedSecrets.ciphertext,
			secretsKeyId: sealedSecrets.keyId
		})
		.onConflictDoNothing()
		.returning();
	return saved ?? null;
}

// A creation run again takes the request it is given, as one that mends a mistyped address, and is
// a new attempt: the step that the one before stopped at is told no more, so that a bridge that is
// `creating` with no failed step is one whose steps go on.
export async function saveBridgeRequest(
	database: DatabaseHandle,
	id: string,
	request: BridgeRequest
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({ ...request, failedStep: null, updatedAt: new Date() })
		.where(eq(bridges.id, id))
		.returning();
	return saved ?? null;
}

// The organization's bridge that is not deleted, if any.
export async function findOrganizationBridge(
	database: DatabaseHandle,
	organizationId: string
): Promise<BridgeRow | null> {
	const [found] = await database.db
		.select()
		.from(bridges)
		.where(and(eq(bridges.organizationId, organizationId), ne(bridges.state, 'deleted')));
	return found ?? null;
}

export async function findBridge(database: DatabaseHandle, id: string): Promise<BridgeRow | null> {
	const [found] = await database.db.select().from(bridges).where(eq(bridges.id, id));
	return found ?? null;
}

export async function listBridges(database: DatabaseHandle): Promise<BridgeRow[]> {
	return database.db.select().from(bridges).orderBy(asc(bridges.createdAt));
}

export async function listBridgesIn(
	database: DatabaseHandle,
	state: BridgeState
): Promise<BridgeRow[]> {
	return database.db.select().from(bridges).where(eq(bridges.state, state));
}

export async function saveBridgeState(
	database: DatabaseHandle,
	id: string,
	state: BridgeState,
	failedStep: string | null
): Promise<void> {
	await database.db
		.update(bridges)
		.set({ state, failedStep, updatedAt: new Date() })
		.where(eq(bridges.id, id));
}

// Marks the bridge `deleting`, with an empty allowlist, which its next start ends every link by.
export async function saveBridgeDeleting(
	database: DatabaseHandle,
	id: string
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({ state: 'deleting', allowlist: [], failedStep: null, updatedAt: new Date() })
		.where(eq(bridges.id, id))
		.returning();
	return saved ?? null;
}

// Marks the bridge `deleted`, at the deletion's time, and erases its secrets, tenants and
// allowlist: its row stays, for the statements.
export async function saveBridgeDeleted(
	database: DatabaseHandle,
	id: string,
	deletedAt: Date
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({
			state: 'deleted',
			secrets: '',
			secretsKeyId: '',
			tenants: {},
			allowlist: [],
			failedStep: null,
			updatedAt: deletedAt,
			deletedAt
		})
		.where(eq(bridges.id, id))
		.returning();
	return saved ?? null;
}

// A bridge's tenants and allowlist, in the bridge's formats.
export interface TenantsAndAllowlist {
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// Saves the tenants and allowlist of a bridge that waits for its home tenant, or that is to wait
// for it, and leaves it waiting, with no failed step: the steps that follow set it again if one
// fails. Nothing is saved for a bridge that is neither running nor waiting.
export async function saveBridgeWaiting(
	database: DatabaseHandle,
	id: string,
	{ tenants, allowlist }: TenantsAndAllowlist
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({
			state: WAITING_FOR_HOME_TENANT,
			tenants,
			allowlist,
			failedStep: null,
			updatedAt: new Date()
		})
		.where(and(eq(bridges.id, id), inArray(bridges.state, ['running', WAITING_FOR_HOME_TENANT])))
		.returning();
	return saved ?? null;
}

// Saves a running bridge's tenants and allowlist, in the bridge's formats, or nothing when it no
// longer runs.
export async function saveTenantsAndAllowlist(
	database: DatabaseHandle,
	id: string,
	{ tenants, allowlist }: TenantsAndAllowlist
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({ tenants, allowlist, updatedAt: new Date() })
		.where(and(eq(bridges.id, id), eq(bridges.state, 'running')))
		.returning();
	return saved ?? null;
}
