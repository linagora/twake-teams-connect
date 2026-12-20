import { z } from 'zod';

import {
	checkDistinctTenants,
	tenantsSchema,
	type HeldTenants,
	type Tenant
} from '../../config.js';

// The tenants of a bridge that has no home tenant yet: the partner tenants it has so far, none for
// a bridge created without tenants.
export interface WaitingTenants {
	readonly partners: readonly Tenant[];
}

// Tenants without a home tenant, which `home` may say with null. A key it does not know is refused,
// so that a mistyped `home` does not end every link of the bridge.
export const waitingTenantsSchema = z
	.strictObject({ home: z.null().optional(), partners: tenantsSchema.shape.partners })
	.superRefine(checkDistinctTenants)
	.transform(({ partners }): WaitingTenants => ({ partners }));

export function makeWaitingTenants(): WaitingTenants {
	return { partners: [] };
}

// Whether tenants name a home tenant, as a bridge's row holds them or an admin sends them.
export function hasHomeTenant(tenants: unknown): boolean {
	return (
		typeof tenants === 'object' &&
		tenants !== null &&
		'home' in tenants &&
		tenants.home !== null &&
		tenants.home !== undefined
	);
}

// The tenants a bridge's row holds, which the platform checked before it saved them.
export function normalizeTenants(value: unknown): HeldTenants {
	return hasHomeTenant(value) ? tenantsSchema.parse(value) : waitingTenantsSchema.parse(value);
}
