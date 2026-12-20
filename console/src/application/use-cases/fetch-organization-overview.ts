import type { ConsoleApi } from '@/application/ports/console-api';
import type { OrganizationOverview } from '@/domain/organization';

export function fetchOrganizationOverview(
	api: ConsoleApi,
	organizationId: string
): Promise<OrganizationOverview> {
	return api.fetchOrganizationOverview(organizationId);
}
