import { and, eq, gt, lt, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { consoleRevocations, type ConsoleRevocationKind } from '../schema.js';

// Longer than any access token of a session that ended can live: the SSO's tokens last an hour.
const SESSION_REVOCATION_LIFETIME_MS = 24 * 60 * 60 * 1000;

// What the console refuses whatever Twake's SSO still says of it, in the platform's database, so
// that a platform that starts again keeps it.
export interface Revocations {
	// A session of the SSO that ended, which its back-channel logout names: every access token of it
	// is refused for a day, though the SSO still takes them for active.
	revokeSession(sessionId: string): Promise<void>;
	isSessionRevoked(sessionId: string): Promise<boolean>;
	// The access token of a person who signed out of the console, by its hash, until it ends. The
	// session stays the SSO's: a person who signs in again gets another token.
	revokeToken(tokenHash: string, until: Date): Promise<void>;
	isTokenRevoked(tokenHash: string): Promise<boolean>;
}

export function makeRevocations(database: DatabaseHandle): Revocations {
	const revoke = async (kind: ConsoleRevocationKind, key: string, until: Date): Promise<void> => {
		await database.db.transaction(async (transaction) => {
			await transaction
				.delete(consoleRevocations)
				.where(lt(consoleRevocations.expiresAt, sql`now()`));
			await transaction
				.insert(consoleRevocations)
				.values({ kind, key, expiresAt: until })
				.onConflictDoUpdate({
					target: [consoleRevocations.kind, consoleRevocations.key],
					set: { expiresAt: until }
				});
		});
	};
	const isRevoked = async (kind: ConsoleRevocationKind, key: string): Promise<boolean> => {
		const rows = await database.db
			.select({ key: consoleRevocations.key })
			.from(consoleRevocations)
			.where(
				and(
					eq(consoleRevocations.kind, kind),
					eq(consoleRevocations.key, key),
					gt(consoleRevocations.expiresAt, sql`now()`)
				)
			)
			.limit(1);
		return rows.length > 0;
	};
	return {
		revokeSession: (sessionId) =>
			revoke('session', sessionId, new Date(Date.now() + SESSION_REVOCATION_LIFETIME_MS)),
		isSessionRevoked: (sessionId) => isRevoked('session', sessionId),
		revokeToken: (tokenHash, until) => revoke('token', tokenHash, until),
		isTokenRevoked: (tokenHash) => isRevoked('token', tokenHash)
	};
}
