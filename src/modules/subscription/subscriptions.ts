import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { makeRandomToken, type Sealed, type SecretBox } from '../../infra/crypto.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import { getLinkCredentials } from '../link/refresh-token.js';
import type { links } from '../link/schema.js';
import type { EndedSubscription } from './calls.js';
import { subscriptions } from './schema.js';

// A subscription's clientState as the table keeps it: none until Graph creates the subscription.
export interface StoredClientState {
	readonly linkId: string;
	readonly clientState: string | null;
	readonly keyId: string | null;
}

// A new subscription's clientState, and its sealed form for the table.
export interface ClientState {
	readonly value: string;
	readonly sealed: Sealed;
}

// Adds the link's subscription, pending until the subscription manager creates it at Graph: in
// the transaction that makes the link.
export async function addSubscription(tx: DatabaseTransaction, linkId: string): Promise<void> {
	await tx.insert(subscriptions).values({ linkId });
}

// Makes the relinked link's subscription pending again, in the transaction that relinks it: the
// subscription manager creates a new one at once, which asks the link's catch-up for the messages
// since its cursor. Graph may still hold the one before, made under the grant Microsoft refused,
// which the manager deletes with the new access, and whose notifications the webhook drops
// meanwhile, from a subscription it no longer knows. The row holds one replaced subscription: a
// link relinked again before the manager deleted it keeps the first when the manager never made
// one since, else the one it made, and the other expires on its own.
export async function restartSubscription(tx: DatabaseTransaction, linkId: string): Promise<void> {
	await tx
		.update(subscriptions)
		.set({
			state: 'pending',
			replacedSubscriptionId: sql`coalesce(${subscriptions.subscriptionId}, ${subscriptions.replacedSubscriptionId})`,
			subscriptionId: null,
			clientState: null,
			keyId: null,
			expiresAt: null,
			attempts: 0,
			nextAttemptAt: new Date(),
			teamsFailedAt: null
		})
		.where(eq(subscriptions.linkId, linkId));
}

// The subscriptions Graph holds for links that end, with each link's credentials: in the
// transaction that ends the links, after it locked their rows.
export async function fetchEndedSubscriptions(
	tx: DatabaseTransaction,
	ended: ReadonlyArray<typeof links.$inferSelect>
): Promise<EndedSubscription[]> {
	if (ended.length === 0) return [];
	const created = await tx
		.select({ linkId: subscriptions.linkId, subscriptionId: subscriptions.subscriptionId })
		.from(subscriptions)
		.where(
			and(
				inArray(
					subscriptions.linkId,
					ended.map((link) => link.id)
				),
				isNotNull(subscriptions.subscriptionId)
			)
		);
	return created.flatMap(({ linkId, subscriptionId }) => {
		const link = ended.find((candidate) => candidate.id === linkId);
		if (link === undefined || subscriptionId === null) return [];
		return [{ linkId, subscriptionId, credentials: getLinkCredentials(link) }];
	});
}

export function makeClientState(secretBox: SecretBox, linkId: string): ClientState {
	const value = makeRandomToken();
	return { value, sealed: secretBox.seal(value, makeClientStateContext(linkId)) };
}

// Compares digests, so that the time taken tells nothing of the clientState.
export function isExpectedClientState(
	secretBox: SecretBox,
	stored: StoredClientState,
	received: string | undefined
): boolean {
	if (stored.clientState === null || stored.keyId === null || received === undefined) return false;
	const expected = secretBox.open(
		{ ciphertext: stored.clientState, keyId: stored.keyId },
		makeClientStateContext(stored.linkId)
	);
	if (expected === null) return false;
	return timingSafeEqual(digest(expected), digest(received));
}

// A clientState opens only for the link it was sealed for.
function makeClientStateContext(linkId: string): string {
	return `client-state:${linkId}`;
}

function digest(text: string): Buffer {
	return createHash('sha256').update(text, 'utf8').digest();
}
