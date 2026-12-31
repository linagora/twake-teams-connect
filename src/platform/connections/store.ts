import { and, asc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';

import { hashToken, type Sealed } from '../../infra/crypto.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { makeLiveBridgeCondition } from '../bridges/store.js';
import {
	connectionAttempts,
	connections,
	type ConnectionFailure,
	type ConnectionRole,
	type ConnectionStep,
	type ExpectedPerson
} from '../schema.js';
import { makeAuthorColumns, type TraceAuthor } from '../trace/store.js';

export type ConnectionRow = typeof connections.$inferSelect;
export type AttemptRow = typeof connectionAttempts.$inferSelect;

// A connection that was just revoked, with the time it was.
export type RevokedConnectionRow = ConnectionRow & { readonly revokedAt: Date };

// The people of a URL as they are saved: none where the deletion of the bridge has started, which erases
// those of its URLs.
function makePeopleValue(bridgeId: string, people: readonly ExpectedPerson[]): SQL {
	return sql`case when ${makeLiveBridgeCondition(bridgeId)} then ${JSON.stringify(people)}::jsonb else '[]'::jsonb end`;
}

export async function saveConnection(
	database: DatabaseHandle,
	values: {
		readonly bridgeId: string;
		readonly role: ConnectionRole;
		readonly token: string;
		readonly expiresAt: Date;
		// The connected tenant that an update URL is for, none for a connection URL.
		readonly forTenantId?: string;
		// The people chosen with a connection URL, none for an update URL.
		readonly people?: readonly ExpectedPerson[];
		// Who asked for the URL, whose use is recorded under them.
		readonly author: TraceAuthor;
	}
): Promise<ConnectionRow> {
	const { token, author, people = [], ...rest } = values;
	const [saved] = await database.db
		.insert(connections)
		.values({
			...rest,
			...makeAuthorColumns(author),
			tokenHash: hashToken(token),
			...(people.length === 0 ? {} : { people: makePeopleValue(rest.bridgeId, people) })
		})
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

// A connection is pending while it is neither used, nor revoked, nor past its time: the one place
// that says so, which a claim and a revocation rely on to exclude each other in one statement.
function isPending(now: Date): SQL | undefined {
	return and(
		isNull(connections.usedAt),
		isNull(connections.revokedAt),
		gt(connections.expiresAt, now)
	);
}

// A connection of the bridge, by its id: one of another bridge is not found.
export async function findBridgeConnection(
	database: DatabaseHandle,
	bridgeId: string,
	id: string
): Promise<ConnectionRow | null> {
	const [found] = await database.db
		.select()
		.from(connections)
		.where(and(eq(connections.id, id), eq(connections.bridgeId, bridgeId)));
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
		.where(and(eq(connections.bridgeId, bridgeId), isPending(new Date())))
		.orderBy(asc(connections.createdAt), asc(connections.id));
}

// How many connections of the bridge a tenant admin could still use.
export async function countPendingConnections(
	database: DatabaseHandle,
	bridgeId: string
): Promise<number> {
	const [pending] = await database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(connections)
		.where(and(eq(connections.bridgeId, bridgeId), isPending(new Date())));
	return pending?.count ?? 0;
}

// Revokes a connection of the bridge that is still pending, which then serves no more, and whose people
// are erased. Two requests do not both revoke it: the one that finds it used, expired or revoked already,
// or not the bridge's, gets null.
export async function saveConnectionRevoked(
	database: DatabaseHandle,
	bridgeId: string,
	id: string
): Promise<RevokedConnectionRow | null> {
	const now = new Date();
	const [revoked] = await database.db
		.update(connections)
		.set({ revokedAt: now, people: [] })
		.where(and(eq(connections.id, id), eq(connections.bridgeId, bridgeId), isPending(now)))
		.returning();
	return revoked === undefined ? null : { ...revoked, revokedAt: now };
}

// Erases the people of a connection as its tenant gives them access: the allowlist has them from then on.
export async function eraseExpectedPeople(tx: DatabaseTransaction, id: string): Promise<void> {
	await tx.update(connections).set({ people: [] }).where(eq(connections.id, id));
}

// Takes people off the bridge's connections, as its allowlist lets them go: a tenant that connects later
// through one of them gives them no access.
export async function removeExpectedPeople(
	tx: DatabaseTransaction,
	bridgeId: string,
	matrixUserIds: readonly string[]
): Promise<void> {
	if (matrixUserIds.length === 0) return;
	await tx
		.update(connections)
		.set({
			people: sql`(select coalesce(jsonb_agg(person order by place), '[]'::jsonb) from jsonb_array_elements(${connections.people}) with ordinality as chosen(person, place) where person ->> 'matrixUserId' not in ${matrixUserIds})`
		})
		.where(and(eq(connections.bridgeId, bridgeId), ne(connections.people, [])));
}

// Erases the people of the connections that connect nobody any more, and tells how many had some: those
// that expired, and those used before this time, whose tenant would have taken their people had it been
// saved. A connection used since is left alone, as its tenant may be about to take them.
export async function eraseSpentPeople(
	database: DatabaseHandle,
	usedBefore: Date
): Promise<number> {
	const erased = await database.db
		.update(connections)
		.set({ people: [] })
		.where(
			and(
				ne(connections.people, []),
				or(
					and(isNull(connections.usedAt), lt(connections.expiresAt, new Date())),
					lt(connections.usedAt, usedBefore)
				)
			)
		)
		.returning({ id: connections.id });
	return erased.length;
}

// Saves a leg of a connection that Microsoft will send the browser back from, once, under the hash
// of its state, and only to the browser that holds the key. The legs left unanswered past their
// time go.
export async function saveAttempt(
	database: DatabaseHandle,
	values: {
		readonly state: string;
		readonly browserKey: string;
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
			browserHash: hashToken(values.browserKey),
			connectionId: values.connectionId,
			step: values.step,
			tenantId: values.tenantId ?? null,
			codeVerifier: values.sealedCodeVerifier?.ciphertext ?? null,
			keyId: values.sealedCodeVerifier?.keyId ?? null,
			expiresAt: values.expiresAt
		});
	});
}

// What a state's answer finds: the leg, taken, or a leg that its browser did not answer, which
// stays for that browser, or no leg that can still be taken.
export type TakenAttempt =
	| { readonly kind: 'taken'; readonly attempt: AttemptRow; readonly browserKey: string }
	| {
			readonly kind: 'other browser';
			readonly connectionId: string;
			readonly step: ConnectionStep;
			readonly tenantId: string | null;
	  }
	| { readonly kind: 'none' };

// Takes a leg back for the browser that gives its key: the leg is deleted as it is read, so that a
// state serves once, and a leg past its time is not given. The callback of the sign-in takes the
// leg of either of its two ways. A leg whose browser gives another key, or none, stays as it is,
// and so does one saved with no key by a platform from before the cookie, which is refused.
export async function takeAttempt(
	database: DatabaseHandle,
	state: string,
	step: ConnectionStep | readonly ConnectionStep[],
	browserKey: string | null
): Promise<TakenAttempt> {
	const steps = typeof step === 'string' ? [step] : [...step];
	const isLeg = and(
		eq(connectionAttempts.stateHash, hashToken(state)),
		inArray(connectionAttempts.step, steps)
	);
	if (browserKey !== null) {
		const [taken] = await database.db
			.delete(connectionAttempts)
			.where(and(isLeg, eq(connectionAttempts.browserHash, hashToken(browserKey))))
			.returning();
		if (taken !== undefined) {
			return taken.expiresAt.getTime() < Date.now()
				? { kind: 'none' }
				: { kind: 'taken', attempt: taken, browserKey };
		}
	}
	const [held] = await database.db.select().from(connectionAttempts).where(isLeg);
	if (held === undefined || held.browserHash === null || held.expiresAt.getTime() < Date.now()) {
		return { kind: 'none' };
	}
	return {
		kind: 'other browser',
		connectionId: held.connectionId,
		step: held.step,
		tenantId: held.tenantId
	};
}

// The connection is used by the tenant it connects, unless another request used it first, or it
// expired or was revoked: only one request gets it.
export async function claimConnection(
	database: DatabaseHandle,
	id: string,
	tenantId: string
): Promise<boolean> {
	const claimed = await database.db
		.update(connections)
		.set({ usedAt: new Date(), tenantId })
		.where(and(eq(connections.id, id), isPending(new Date())))
		.returning({ id: connections.id });
	return claimed.length > 0;
}

// Keeps why the last attempt through the URL failed, and when, for whoever gave it to see why a
// tenant did not connect: a later failure takes its place.
export async function saveConnectionFailure(
	database: DatabaseHandle,
	id: string,
	failure: ConnectionFailure
): Promise<void> {
	await database.db
		.update(connections)
		.set({ failure, failedAt: new Date() })
		.where(eq(connections.id, id));
}

// Gives the connection back to its URL, as when the tenant it claimed was not connected after all.
export async function releaseConnection(database: DatabaseHandle, id: string): Promise<void> {
	await database.db
		.update(connections)
		.set({ usedAt: null, tenantId: null })
		.where(eq(connections.id, id));
}
