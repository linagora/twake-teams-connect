import {
	queryOptions,
	useQuery,
	type UseQueryOptions,
	type UseQueryResult
} from '@tanstack/react-query';

import type { UseCases } from '@/application/use-cases/use-cases';
import type { Credential } from '@/domain/credentials';
import { useUseCases } from '@/ui/use-cases-context';

// A certificate changes with a deployment of the platform alone: a page left open reads the state of
// its last day all the same.
const STALE_MS = 60 * 60_000;

export const credentialsKeys = {
	all: ['credentials'] as const
};

export function credentialsQueryOptions(
	useCases: UseCases
): UseQueryOptions<
	readonly Credential[],
	Error,
	readonly Credential[],
	typeof credentialsKeys.all
> {
	return queryOptions({
		queryKey: credentialsKeys.all,
		queryFn: () => useCases.fetchCredentials(),
		staleTime: STALE_MS
	});
}

export function useCredentials(): UseQueryResult<readonly Credential[]> {
	return useQuery(credentialsQueryOptions(useUseCases()));
}
