import type { ConsoleApi } from '@/application/ports/console-api';
import type { Allowlist } from '@/domain/allowlist';

export function fetchAllowlist(api: ConsoleApi, organizationId: string): Promise<Allowlist> {
	return api.fetchAllowlist(organizationId);
}
