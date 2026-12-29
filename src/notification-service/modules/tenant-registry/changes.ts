import { eq } from 'drizzle-orm';

import type { DatabaseHandle } from '../../../infra/db.js';
import type { HomeTenant } from '../../config.js';
import { activityNotifications } from '../activity-notifications/schema.js';
import { pairings } from '../pairing/schema.js';
import { toHomeTenant } from './registry.js';
import { tenants } from './schema.js';

export interface RegisteredTenant extends HomeTenant {
	readonly addedAt: Date;
}

// What the removal of a home tenant erased: its pairings, and its activity notifications that were
// still to send.
export interface ErasedWithTenant {
	readonly pairings: number;
	readonly waitingActivityNotifications: number;
}

export async function listTenants(database: DatabaseHandle): Promise<RegisteredTenant[]> {
	const rows = await database.db.select().from(tenants).orderBy(tenants.addedAt, tenants.id);
	return rows.map((held) => ({ ...toHomeTenant(held), addedAt: held.addedAt }));
}

// Whether it added the home tenant: the registry keeps one it holds already as it is.
export async function addTenant(
	database: DatabaseHandle,
	{ id, homeserver, catalogAppId }: HomeTenant
): Promise<boolean> {
	const added = await database.db
		.insert(tenants)
		.values({
			id,
			serverName: homeserver.name,
			homeserverUrl: homeserver.url,
			teamsAppCatalogId: catalogAppId
		})
		.onConflictDoNothing()
		.returning({ id: tenants.id });
	return added.length > 0;
}

// Removes a home tenant and all that the service keeps of it, in one commit; null when the registry
// does not hold it. Its row goes first, which a request that stores something for the tenant holds
// until it commits (registry.ts): what came before goes with the tenant, and what comes after finds
// none. Its sign-in codes go with the row. Its pairings go before its activity notifications, as
// whoever ends pairings does (../pairing/end.ts).
export async function removeTenant(
	database: DatabaseHandle,
	tenantId: string
): Promise<ErasedWithTenant | null> {
	return database.db.transaction(async (tx) => {
		const removed = await tx
			.delete(tenants)
			.where(eq(tenants.id, tenantId))
			.returning({ id: tenants.id });
		if (removed.length === 0) return null;
		const erasedPairings = await tx
			.delete(pairings)
			.where(eq(pairings.tenantId, tenantId))
			.returning({ id: pairings.id });
		const erasedNotifications = await tx
			.delete(activityNotifications)
			.where(eq(activityNotifications.tenantId, tenantId))
			.returning({ outcome: activityNotifications.outcome });
		return {
			pairings: erasedPairings.length,
			waitingActivityNotifications: erasedNotifications.filter(({ outcome }) => outcome === null)
				.length
		};
	});
}
