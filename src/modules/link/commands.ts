import { and, eq } from 'drizzle-orm';

import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import { makeUrlUnder } from '../../infra/url.js';
import type { Notice } from '../../notices.js';
import { findTenantByName, type Allowlist } from './allowlist.js';
import { links, signInUrls } from './schema.js';

export interface LinkCommandsDeps {
	readonly allowlist: Allowlist;
	// Where browsers reach the bridge.
	readonly publicUrl: string;
}

// The bridge bot's commands about links. Each runs in the transaction that applies the message,
// and returns the notice that answers it.
export interface LinkCommands {
	// Stores a sign-in URL for each tenant of the user's entry without a link.
	issueSignInUrls(tx: DatabaseTransaction, userId: string, roomId: string): Promise<Notice>;
	fetchStatus(tx: DatabaseTransaction, userId: string): Promise<Notice>;
	// Ends the link with the named tenant, or every link when no tenant is named. The sealed
	// refresh token goes with the link's row.
	unlink(tx: DatabaseTransaction, userId: string, tenantName: string | null): Promise<Notice>;
}

export function makeLinkCommands(deps: LinkCommandsDeps): LinkCommands {
	return {
		fetchStatus: async (tx, userId) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const rows = await tx
				.select({ tenantId: links.tenantId, kind: links.kind })
				.from(links)
				.where(eq(links.matrixUserId, userId));
			const kinds = new Map(rows.map((row) => [row.tenantId, row.kind]));
			return {
				kind: 'linkStatus',
				tenants: user.tenants.map((tenant) => ({
					tenant: tenant.name,
					linkKind: kinds.get(tenant.id) ?? null
				}))
			};
		},
		unlink: async (tx, userId, tenantName) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			if (tenantName === null) {
				const ended = await tx
					.delete(links)
					.where(eq(links.matrixUserId, userId))
					.returning({ tenantId: links.tenantId });
				if (ended.length === 0) return { kind: 'noLink', tenant: null };
				return {
					kind: 'unlinked',
					tenants: ended.map(
						({ tenantId }) => deps.allowlist.findTenant(tenantId)?.name ?? tenantId
					)
				};
			}
			const tenant = findTenantByName(user, tenantName);
			if (tenant === null) {
				return { kind: 'unknownTenant', tenants: user.tenants.map(({ name }) => name) };
			}
			const ended = await tx
				.delete(links)
				.where(and(eq(links.matrixUserId, userId), eq(links.tenantId, tenant.id)))
				.returning({ tenantId: links.tenantId });
			if (ended.length === 0) return { kind: 'noLink', tenant: tenant.name };
			return { kind: 'unlinked', tenants: [tenant.name] };
		},
		issueSignInUrls: async (tx, userId, roomId) => {
			const user = deps.allowlist.findUser(userId);
			if (user === null) return { kind: 'notOnAllowlist' };
			const linked = await fetchLinkedTenantIds(tx, userId);
			const unlinked = user.tenants.filter((tenant) => !linked.has(tenant.id));
			if (unlinked.length === 0) return { kind: 'allLinked' };
			const urls = [];
			for (const tenant of unlinked) {
				const token = makeRandomToken();
				await tx.insert(signInUrls).values({
					tokenHash: hashToken(token),
					matrixUserId: userId,
					tenantId: tenant.id,
					roomId
				});
				urls.push({ tenant: tenant.name, url: makeSignInUrl(deps.publicUrl, token) });
			}
			return { kind: 'signInUrls', urls };
		}
	};
}

async function fetchLinkedTenantIds(tx: DatabaseTransaction, userId: string): Promise<Set<string>> {
	const rows = await tx
		.select({ tenantId: links.tenantId })
		.from(links)
		.where(eq(links.matrixUserId, userId));
	return new Set(rows.map((row) => row.tenantId));
}

function makeSignInUrl(publicUrl: string, token: string): string {
	return makeUrlUnder(publicUrl, `signin/${token}`).toString();
}
