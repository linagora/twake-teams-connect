import {
	queryOptions,
	useQuery,
	type UseQueryOptions,
	type UseQueryResult
} from '@tanstack/react-query';

import type { UseCases } from '@/application/use-cases/use-cases';
import type { Person } from '@/domain/person';
import { useUseCases } from '@/ui/use-cases-context';

// What a person's roles change is read again after this long, or when the window takes the focus.
const STALE_MS = 30_000;

export const personKeys = {
	all: ['person'] as const
};

export function personQueryOptions(
	useCases: UseCases
): UseQueryOptions<Person, Error, Person, typeof personKeys.all> {
	return queryOptions({
		queryKey: personKeys.all,
		queryFn: () => useCases.fetchPerson(),
		staleTime: STALE_MS
	});
}

export function usePerson(): UseQueryResult<Person> {
	return useQuery(personQueryOptions(useUseCases()));
}

// The person a screen answers to, which the console's root route fetched before it rendered the
// screen.
export function useLoadedPerson(): Person {
	const { data } = usePerson();
	if (data === undefined) throw new Error('The person is not loaded');
	return data;
}
