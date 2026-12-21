import { randomBytes, randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';

import type { Stack } from './stack';

// A Microsoft 365 tenant that a journey made in the Teams simulator, with an administrator, whom a
// tenant admin signs in as when they connect it: journeys run at once, and each connects tenants of
// its own.
export interface MicrosoftTenant {
	readonly id: string;
	readonly name: string;
	// The verified domains Microsoft gives for the tenant, which the platform keeps as its email domains.
	readonly domains: readonly [string, string];
	readonly adminEmail: string;
}

export async function seedMicrosoftTenant(
	request: APIRequestContext,
	stack: Stack,
	name: string
): Promise<MicrosoftTenant> {
	const slug = randomBytes(3).toString('hex');
	const tenant: MicrosoftTenant = {
		id: randomUUID(),
		name,
		domains: [`${slug}.contoso-tenant.test`, `${slug}.onmicrosoft.test`],
		adminEmail: `admin@${slug}.contoso-tenant.test`
	};
	const made = await request.post(`${stack.microsoftUrl}/_control/tenants`, {
		data: { id: tenant.id, name: tenant.name, verifiedDomains: tenant.domains }
	});
	if (made.status() !== 201) {
		throw new Error(`The simulator did not make the tenant: ${String(made.status())}`);
	}
	const admin = await request.post(`${stack.microsoftUrl}/_control/tenants/${tenant.id}/users`, {
		data: { email: tenant.adminEmail, type: 'Member', lacks: [], isAdmin: true }
	});
	if (admin.status() !== 201) {
		throw new Error(`The simulator did not make the administrator: ${String(admin.status())}`);
	}
	return tenant;
}
