import type { ConsoleApi } from '@/application/ports/console-api';
import type { TenantsOverview } from '@/domain/tenants';

export function fetchOrganizationTenants(
	api: ConsoleApi,
	organizationId: string
): Promise<TenantsOverview> {
	return api.fetchOrganizationTenants(organizationId);
}
