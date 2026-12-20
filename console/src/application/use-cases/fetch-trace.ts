import type { ConsoleApi } from '@/application/ports/console-api';
import type { TracePage, TraceQuery } from '@/domain/trace';

export function fetchTrace(api: ConsoleApi, query: TraceQuery): Promise<TracePage> {
	return api.fetchTrace(query);
}
