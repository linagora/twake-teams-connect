import { eq } from 'drizzle-orm';

import { withAdvisoryLock, type DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Metrics } from '../../infra/metrics.js';
import type { AdapterFailure, LinkAccess } from '../../product/port.js';
import { breakLink, type LinkBreakDeps } from './breaks.js';
import {
	ACCESS_REFRESHES,
	fetchFreshAccess,
	getLinkCredentials,
	sealRefreshToken,
	type AccessKind,
	type AccessRefreshDeps
} from './refresh-token.js';
import { links } from './schema.js';

export interface LinkAccessDeps extends AccessRefreshDeps, LinkBreakDeps {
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

// The accesses of each link, refreshed once per pass of a worker, by their kind and the link's id.
export type AccessCache = Map<`${AccessKind} ${string}`, FreshAccess>;

// A broken link's answer is read again each time, from its row, without a call: the inbox leaves
// its notifications pending, and those a relink frees during the pass would otherwise meet the
// cached answer again and again until the pass ends. A fresh access serves only while the link's
// row is not broken: a call whose access token Microsoft refused broke the link
// (breaking-adapter.ts), and the pass would otherwise send that token again, and break the link
// once more after a relink made meanwhile; the check costs a read of the row per use.
export async function fetchCachedAccess(
	deps: LinkAccessDeps,
	linkId: string,
	accesses: AccessCache,
	ids: LogIds,
	kind: AccessKind = 'chats'
): Promise<FreshAccess> {
	const key = `${kind} ${linkId}` as const;
	const cached = accesses.get(key);
	if (cached !== undefined && (cached.kind !== 'fresh' || !(await isLinkBroken(deps, linkId)))) {
		return cached;
	}
	const fresh = await refreshLinkAccess(deps, linkId, ids, kind);
	if (fresh.kind !== 'failed' || fresh.failure !== 'SIGN_IN_REQUIRED') accesses.set(key, fresh);
	else accesses.delete(key);
	return fresh;
}

// Whether the link's tenant consented to the bridge editing and deleting its account's messages, as
// a refresh for that access tells, which the pass keeps with the link's other accesses. Any failure
// of the refresh says no, one that may pass later included, and so does an error of the bridge's
// own, which is logged: what the answer feeds, a notice, must not promise what may fail, and holds
// nothing back (#404).
export async function isEditAccessGiven(
	deps: LinkAccessDeps,
	linkId: string,
	accesses: AccessCache,
	ids: LogIds
): Promise<boolean> {
	try {
		const fresh = await fetchCachedAccess(deps, linkId, accesses, ids, 'edits');
		return fresh.kind === 'fresh';
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'edit access not read');
		return false;
	}
}

// A link unlinked since is not broken: its row is gone, and the refresh tells so.
async function isLinkBroken(deps: LinkAccessDeps, linkId: string): Promise<boolean> {
	const [link] = await deps.database.db
		.select({ brokenAt: links.brokenAt })
		.from(links)
		.where(eq(links.id, linkId));
	return link !== undefined && link.brokenAt !== null;
}

// A new access token for the link. Entra replaces the refresh token on every use, so the refreshes
// of one link take turns under its advisory lock, across the bridge's processes: each reads the
// refresh token the one before stored, and stores the new one before the access token serves. A
// refresh Microsoft refused until its user signs in again breaks the link, and a broken link asks
// Microsoft nothing more.
export async function refreshLinkAccess(
	deps: LinkAccessDeps,
	linkId: string,
	ids: LogIds,
	kind: AccessKind = 'chats'
): Promise<FreshAccess> {
	return withAdvisoryLock<FreshAccess>(
		deps.database.sql,
		`twake-teams-connect:link:${linkId}`,
		async () => {
			const [link] = await deps.database.db.select().from(links).where(eq(links.id, linkId));
			if (link === undefined) return { kind: 'ended', access: null };
			if (link.brokenAt !== null) return { kind: 'failed', failure: 'SIGN_IN_REQUIRED' };
			const refreshed = await fetchFreshAccess(deps, getLinkCredentials(link), ids, kind);
			if (!refreshed.ok) {
				const { failure, retryAfterMs } = refreshed;
				// Counted here, where the token endpoint answered, however many messages wait on it.
				if (failure === 'RATE_LIMITED') {
					deps.metrics.teamsRateLimited.inc({ operation: ACCESS_REFRESHES[kind] });
				}
				if (failure === 'SIGN_IN_REQUIRED') await breakLink(deps, link, ids, failure);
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
