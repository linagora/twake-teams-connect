import {
	mutationOptions,
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
	type UseMutationOptions,
	type UseMutationResult,
	type UseQueryOptions,
	type UseQueryResult
} from '@tanstack/react-query';

import type { BridgeCreation } from '@/application/ports/console-api';
import type { CreateBridgeInput } from '@/application/use-cases/create-bridge';
import type { UseCases } from '@/application/use-cases/use-cases';
import type { Organization } from '@/domain/organization';
import { useUseCases } from '@/ui/use-cases-context';

// The organizations change as the control plane deploys and the bridges run: they are read again
// after this long, or when the window takes the focus.
const STALE_MS = 15_000;

export const organizationsKeys = {
	all: ['organizations'] as const
};

export function organizationsQueryOptions(
	useCases: UseCases
): UseQueryOptions<
	readonly Organization[],
	Error,
	readonly Organization[],
	typeof organizationsKeys.all
> {
	return queryOptions({
		queryKey: organizationsKeys.all,
		queryFn: () => useCases.listOrganizations(),
		staleTime: STALE_MS
	});
}

export function useOrganizations(): UseQueryResult<readonly Organization[]> {
	return useQuery(organizationsQueryOptions(useUseCases()));
}

// A creation changes what the list shows, whatever its outcome: the bridge it made, or the one it
// left to create again.
export function createBridgeMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<BridgeCreation, Error, CreateBridgeInput> {
	return mutationOptions({
		mutationFn: (input: CreateBridgeInput) => useCases.createBridge(input),
		onSettled
	});
}

export function useCreateBridge(): UseMutationResult<BridgeCreation, Error, CreateBridgeInput> {
	const queryClient = useQueryClient();
	return useMutation(
		createBridgeMutationOptions(useUseCases(), () =>
			queryClient.invalidateQueries({ queryKey: organizationsKeys.all })
		)
	);
}
