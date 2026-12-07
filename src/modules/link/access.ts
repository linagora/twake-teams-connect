import { eq } from 'drizzle-orm';

import { withAdvisoryLock, type DatabaseHandle } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Metrics } from '../../infra/metrics.js';
import type { AdapterFailure, LinkAccess } from '../../product/port.js';
import {
	fetchFreshAccess,
	getLinkCredentials,
	sealRefreshToken,
	type AccessRefreshDeps
} from './refresh-token.js';
import { links } from './schema.js';

export interface LinkAccessDeps extends AccessRefreshDeps {
	readonly database: DatabaseHandle;
	readonly metrics: Metrics;
}

// ended: the link was gone before the refresh, or went while it ran; in the latter case, the
// access token it gave still serves, to delete what the link left at Graph. failed: with the wait
// the token endpoint asked for, when it named one.
export type FreshAccess =
	| { readonly kind: 'fresh'; readonly access: LinkAccess }
	| { readonly kind: 'ended'; readonly access: LinkAccess | null }
	| { readonly kind: 'failed'; readonly failure: AdapterFailure; readonly retryAfterMs?: number };

// The access of each link, refreshed once per pass of a worker.
export type AccessCache = Map<string, FreshAccess>;

export async function fetchCachedAccess(
	deps: LinkAccessDeps,
	linkId: string,
	accesses: AccessCache,
	ids: LogIds
): Promise<FreshAccess> {
	const cached = accesses.get(linkId);
	if (cached !== undefined) return cached;
	const fresh = await refreshLinkAccess(deps, linkId, ids);
	accesses.set(linkId, fresh);
	return fresh;
}

// A new access token for the link. Entra replaces the refresh token on every use, so the refreshes
// of one link take turns under its advisory lock, across the bridge's processes: each reads the
// refresh token the one before stored, and stores the new one before the access token serves.
export async function refreshLinkAccess(
	deps: LinkAccessDeps,
	linkId: string,
	ids: LogIds
): Promise<FreshAccess> {
	return withAdvisoryLock<FreshAccess>(
		deps.database.sql,
		`twake-teams-connect:link:${linkId}`,
		async () => {
			const [link] = await deps.database.db.select().from(links).where(eq(links.id, linkId));
			if (link === undefined) return { kind: 'ended', access: null };
			const refreshed = await fetchFreshAccess(deps, getLinkCredentials(link), ids);
			if (!refreshed.ok) {
				const { failure, retryAfterMs } = refreshed;
				// Counted here, where the token endpoint answered, however many messages wait on it.
				if (failure === 'RATE_LIMITED') {
					deps.metrics.teamsRateLimited.inc({ operation: 'refreshAccess' });
				}
				return { kind: 'failed', failure, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) };
			}
			const { access, refreshToken } = refreshed.value;
			return (await saveRefreshToken(deps, link, refreshToken))
				? { kind: 'fresh', access }
				: { kind: 'ended', access };
		}
	);
}

// Tells whether the link still lasts. Unlink deletes the link's row under its row lock, which this
// update waits for.
async function saveRefreshToken(
	deps: LinkAccessDeps,
	link: typeof links.$inferSelect,
	refreshToken: string
): Promise<boolean> {
	const sealed = sealRefreshToken(deps.secretBox, link, refreshToken);
	const updated = await deps.database.db
		.update(links)
		.set({ refreshToken: sealed.ciphertext, keyId: sealed.keyId })
		.where(eq(links.id, link.id))
		.returning({ id: links.id });
	return updated.length > 0;
}
