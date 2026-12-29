import { eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import type { DatabaseHandle, DatabaseTransaction } from '../../../infra/db.js';
import type { HomeTenant } from '../../config.js';
import { tenants } from './schema.js';

// The home tenants that the service serves, as it reads them (ADR 0014).
export interface TenantRegistry {
	findTenant(tenantId: string): Promise<HomeTenant | null>;
	// Whether the registry holds the home tenant, which then stays until the transaction ends: what
	// the transaction stores for it is there for its removal to erase.
	holdTenant(tx: DatabaseTransaction, tenantId: string): Promise<boolean>;
	// The home tenant of a stored row, from its column: a row stored before the service had a tenant
	// registry names none, and belongs to the home tenant that the settings name; null without one.
	computeTenantId(column: PgColumn): SQL<string | null>;
}

export function toHomeTenant(held: typeof tenants.$inferSelect): HomeTenant {
	return {
		id: held.id,
		homeserver: { url: held.homeserverUrl, name: held.serverName },
		catalogAppId: held.teamsAppCatalogId
	};
}

// The registry of the one home tenant that the settings name, which reads nothing from the
// database, or else the database's, which the bridge admin's commands change while the service runs.
export function makeTenantRegistry(
	database: DatabaseHandle,
	homeTenant: HomeTenant | null
): TenantRegistry {
	const computeTenantId = (column: PgColumn): SQL<string | null> =>
		sql<string | null>`coalesce(${column}, ${homeTenant?.id ?? null}::uuid)`;
	if (homeTenant !== null) {
		return {
			findTenant: (tenantId) => Promise.resolve(tenantId === homeTenant.id ? homeTenant : null),
			holdTenant: (_tx, tenantId) => Promise.resolve(tenantId === homeTenant.id),
			computeTenantId
		};
	}
	return {
		findTenant: async (tenantId) => {
			const [held] = await database.db.select().from(tenants).where(eq(tenants.id, tenantId));
			return held === undefined ? null : toHomeTenant(held);
		},
		holdTenant: async (tx, tenantId) => {
			const held = await tx
				.select({ id: tenants.id })
				.from(tenants)
				.where(eq(tenants.id, tenantId))
				.for('key share');
			return held.length > 0;
		},
		computeTenantId
	};
}
