import {
	useInfiniteQuery,
	type InfiniteData,
	type UseInfiniteQueryResult
} from '@tanstack/react-query';

import { TRACE_PAGE_SIZE, type TracePage } from '@/domain/trace';
import { useUseCases } from '@/ui/use-cases-context';

export const traceKeys = {
	all: ['trace'] as const,
	// The pages of the trace of one organization, or of every one when `organizationId` is null.
	organization: (organizationId: string | null) =>
		[...traceKeys.all, organizationId ?? 'every organization'] as const
};

// The newest page comes first, and each older one is asked for by the cursor the page before gives.
const NEWEST_PAGE: number | null = null;

// The trace is read again each time its screen opens, which the query's default stale time gives:
// a change made in another section, a creation, adds a record that a page kept here does not hold.
export function useTrace(
	organizationId: string | null
): UseInfiniteQueryResult<InfiniteData<TracePage, number | null>, Error> {
	const useCases = useUseCases();
	return useInfiniteQuery({
		queryKey: traceKeys.organization(organizationId),
		queryFn: ({ pageParam }) =>
			useCases.fetchTrace({ organizationId, before: pageParam, limit: TRACE_PAGE_SIZE }),
		initialPageParam: NEWEST_PAGE,
		getNextPageParam: (page: TracePage) => page.next
	});
}
