import type { ConsoleApi } from '@/application/ports/console-api';
import type { Credential } from '@/domain/credentials';

export function fetchCredentials(api: ConsoleApi): Promise<readonly Credential[]> {
	return api.fetchCredentials();
}
