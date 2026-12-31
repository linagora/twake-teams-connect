import { and, eq } from 'drizzle-orm';

import type { AfterCommit } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Notice } from '../../notices.js';
import { enqueueReviewsOfEndedLinks } from '../room-reviews/queue.js';
import type { EndedSubscription } from '../subscription/calls.js';
import { subscriptions } from '../subscription/schema.js';
import {
	findTenantByName,
	isBeingPrepared,
	listPreparingTenants,
	type Allowlist
} from './allowlist.js';
import { findOtherAddress } from './addresses.js';
import { endLinks } from './ends.js';
import { links } from './schema.js';
import { saveSignInUrl } from './sign-in-urls.js';

export interface LinkCommandsDeps {
	readonly allowlist: Allowlist;
	// Where browsers reach the bridge.
	readonly publicUrl: string;
	readonly deleteEndedSubscriptions: (ended: readonly EndedSubscription[]) => Promise<void>;
}

// The bridge bot's commands about links. Each runs in the transaction that applies the message,
// and returns the notice that answers it.
export interface LinkCommands {
	// Stores a sign-in URL for each tenant of the user's entry without a link, or whose link broke, but
	// for those whose access is being prepared, which it says are.
	issueSignInUrls(tx: DatabaseTransaction, userId: string, roomId: string): Promise<Notice>;
	fetchStatus(tx: DatabaseTransaction, userId: string): Promise<Notice>;
	// Ends the link with the named tenant, or every link when no tenant is named. The sealed
	// refresh token goes with the link's row; once that commits, the link's subscription is deleted
	// at Graph with the token, which only memory keeps meanwhile. The same transaction queues the
	// review of the portal rooms the user may leave (#17).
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
					accountEmail: links.accountEmail,
					subscriptionState: subscriptions.state
				})
				.from(links)
				.leftJoin(subscriptions, eq(subscriptions.linkId, links.id))
				.where(eq(links.matrixUserId, userId));
			const found = new Map(rows.map((row) => [row.tenantId, row]));
			const linkedTenantIds = new Set(found.keys());
			return {
				kind: 'linkStatus',
				tenants: user.tenants.map((tenant) => {
					const link = found.get(tenant.id);
					return {
						tenant: tenant.name,
						linkKind: link?.kind ?? null,
						broken: (link?.brokenAt ?? null) !== null,
						beingPrepared: isBeingPrepared(user, tenant.id, linkedTenantIds),
						receivesEvents: link?.subscriptionState !== 'unsupported',
						otherAddress: findOtherAddress(link?.accountEmail ?? null, user.email)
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
			if (ended.links.length === 0) {
				return { kind: 'noLink', tenant: tenant?.name ?? null, preparing: [] };
			}
			await enqueueReviewsOfEndedLinks(tx, ended.links);
			if (ended.subscriptions.length > 0) {
				afterCommit(() => deps.deleteEndedSubscriptions(ended.subscriptions));
			}
			return {
				kind: 'unlinked',
				tenants: ended.links.map(
					({ tenantId }) => deps.allowlist.findTenant(tenantId)?.name ?? tenantId
				)
			};
		},
		issueSignInUrls: async (tx, userId, roomId) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const { active, all } = await fetchLinkedTenantIds(tx, userId);
			// No URL for a tenant whose access is being prepared, which Microsoft would refuse: the answer
			// says so instead. A tenant with a link, broken or not, is never among them.
			const preparing = listPreparingTenants(user, all);
			const tenantsToLink = user.tenants.filter(
				(tenant) => !active.has(tenant.id) && !preparing.includes(tenant)
			);
			if (tenantsToLink.length === 0 && preparing.length === 0) return { kind: 'allLinked' };
			const urls = [];
			for (const tenant of tenantsToLink) {
				const owner = { matrixUserId: userId, tenantId: tenant.id, roomId };
				urls.push({ tenant: tenant.name, url: await saveSignInUrl(tx, deps.publicUrl, owner) });
			}
			return { kind: 'signInUrls', urls, preparing: preparing.map(({ name }) => name) };
		}
	};
}

// The tenants where the user has a link, broken or not, and those where it is not broken: a broken
// link counts as none for a sign-in URL, since its user signs in again through a new one.
async function fetchLinkedTenantIds(
	tx: DatabaseTransaction,
	userId: string
): Promise<{ readonly active: ReadonlySet<string>; readonly all: ReadonlySet<string> }> {
	const rows = await tx
		.select({ tenantId: links.tenantId, brokenAt: links.brokenAt })
		.from(links)
		.where(eq(links.matrixUserId, userId));
	return {
		active: new Set(rows.filter(({ brokenAt }) => brokenAt === null).map((row) => row.tenantId)),
		all: new Set(rows.map((row) => row.tenantId))
	};
}
