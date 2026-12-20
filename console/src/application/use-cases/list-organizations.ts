import type { ConsoleApi } from '@/application/ports/console-api';
import type { Organization } from '@/domain/organization';

export function listOrganizations(api: ConsoleApi): Promise<readonly Organization[]> {
	return api.listOrganizations();
}
