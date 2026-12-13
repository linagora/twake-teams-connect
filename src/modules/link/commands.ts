import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';

import type { AfterCommit } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import type { EndedSubscription } from '../subscription/calls.js';
import { subscriptions } from '../subscription/schema.js';
import { fetchEndedSubscriptions } from '../subscription/subscriptions.js';
import { findTenantByName, type Allowlist } from './allowlist.js';
import { links } from './schema.js';
import { saveSignInUrl } from './sign-in-urls.js';

export interface LinkCommandsDeps {
	readonly allowlist: Allowlist;
	// Where browsers reach the bridge.
	readonly publicUrl: string;
	readonly deleteEndedSubscriptions: (ended: readonly EndedSubscription[]) => Promise<void>;
}

interface EndedLinks {
	readonly tenantIds: readonly string[];
	readonly subscriptions: readonly EndedSubscription[];
}

// The bridge bot's commands about links. Each runs in the transaction that applies the message,
// and returns the notice that answers it.
export interface LinkCommands {
	// Stores a sign-in URL for each tenant of the user's entry without a link, or whose link broke.
	issueSignInUrls(tx: DatabaseTransaction, userId: string, roomId: string): Promise<Notice>;
	fetchStatus(tx: DatabaseTransaction, userId: string): Promise<Notice>;
	// Ends the link with the named tenant, or every link when no tenant is named. The sealed
	// refresh token goes with the link's row; once that commits, the link's subscription is deleted
	// at Graph with the token, which only memory keeps meanwhile.
	unlink(
		tx: DatabaseTransaction,
		userId: string,
		tenantName: string | null,
		afterCommit: AfterCommit
	): Promise<Notice>;
}

export function makeLinkCommands(deps: LinkCommandsDeps): LinkCommands {
	return {
		fetchStatus: async (tx, userId) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const rows = await tx
				.select({
					tenantId: links.tenantId,
					kind: links.kind,
					brokenAt: links.brokenAt,
					subscriptionState: subscriptions.state
				})
				.from(links)
				.leftJoin(subscriptions, eq(subscriptions.linkId, links.id))
				.where(eq(links.matrixUserId, userId));
			const found = new Map(rows.map((row) => [row.tenantId, row]));
			return {
				kind: 'linkStatus',
				tenants: user.tenants.map((tenant) => {
					const link = found.get(tenant.id);
					return {
						tenant: tenant.name,
						linkKind: link?.kind ?? null,
						broken: (link?.brokenAt ?? null) !== null,
						receivesEvents: link?.subscriptionState !== 'unsupported'
					};
				})
			};
		},
		unlink: async (tx, userId, tenantName, afterCommit) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const tenant = tenantName === null ? null : findTenantByName(user, tenantName);
			if (tenantName !== null && tenant === null) {
				return { kind: 'unknownTenant', tenants: user.tenants.map(({ name }) => name) };
			}
			const ended = await endLinks(
				tx,
				tenant === null
					? eq(links.matrixUserId, userId)
					: and(eq(links.matrixUserId, userId), eq(links.tenantId, tenant.id))
			);
			if (ended.tenantIds.length === 0) return { kind: 'noLink', tenant: tenant?.name ?? null };
			if (ended.subscriptions.length > 0) {
				afterCommit(() => deps.deleteEndedSubscriptions(ended.subscriptions));
			}
			return {
				kind: 'unlinked',
				tenants: ended.tenantIds.map(
					(tenantId) => deps.allowlist.findTenant(tenantId)?.name ?? tenantId
				)
			};
		},
		issueSignInUrls: async (tx, userId, roomId) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const linked = await fetchActiveLinkTenantIds(tx, userId);
			const tenantsToLink = user.tenants.filter((tenant) => !linked.has(tenant.id));
			if (tenantsToLink.length === 0) return { kind: 'allLinked' };
			const urls = [];
			for (const tenant of tenantsToLink) {
				const owner = { matrixUserId: userId, tenantId: tenant.id, roomId };
				urls.push({ tenant: tenant.name, url: await saveSignInUrl(tx, deps.publicUrl, owner) });
			}
			return { kind: 'signInUrls', urls };
		}
	};
}

// Locks the links first, as the subscription manager does before it stores a link's new refresh
// token or subscription: the ended subscriptions then come with the latest of both. A broken link's
// refresh token no longer serves to delete its subscription, which expires at Graph.
async function endLinks(tx: DatabaseTransaction, condition: SQL | undefined): Promise<EndedLinks> {
	const ended = await tx.select().from(links).where(condition).for('update');
	if (ended.length === 0) return { tenantIds: [], subscriptions: [] };
	const endedSubscriptions = await fetchEndedSubscriptions(
		tx,
		ended.filter((link) => link.brokenAt === null)
	);
	await tx.delete(links).where(
		inArray(
			links.id,
			ended.map((link) => link.id)
		)
	);
	return { tenantIds: ended.map((link) => link.tenantId), subscriptions: endedSubscriptions };
}

// A broken link counts as none: its user signs in again through a new sign-in URL.
async function fetchActiveLinkTenantIds(
	tx: DatabaseTransaction,
	userId: string
): Promise<Set<string>> {
	const rows = await tx
		.select({ tenantId: links.tenantId })
		.from(links)
		.where(and(eq(links.matrixUserId, userId), isNull(links.brokenAt)));
	return new Set(rows.map((row) => row.tenantId));
}
