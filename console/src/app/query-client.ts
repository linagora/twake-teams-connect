import { QueryClient } from '@tanstack/react-query';

import { ConsoleApiError } from '@/application/ports/console-api';

const RETRIES = 2;

// A call the platform refused is not tried again: only one it did not answer.
export function makeQueryClient(): QueryClient {
	return new QueryClient({
		defaultOptions: {
			queries: {
				retry: (failures, error) =>
					failures < RETRIES &&
					!(error instanceof ConsoleApiError && error.status !== null && error.status < 500)
			}
		}
	});
}
