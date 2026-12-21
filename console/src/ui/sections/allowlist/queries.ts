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

import type { RemoveAllowlistEntryInput } from '@/application/use-cases/remove-allowlist-entry';
import type { SaveAllowlistEntryInput } from '@/application/use-cases/save-allowlist-entry';
import type { SearchDirectoryInput } from '@/application/use-cases/search-directory';
import type { UseCases } from '@/application/use-cases/use-cases';
import type { Allowlist, AllowlistChange, DirectoryPage } from '@/domain/allowlist';
import { organizationKeys } from '@/ui/organization/queries';
import { useUseCases } from '@/ui/use-cases-context';

// The links change as people sign in at Microsoft and as the bridge learns that Microsoft stopped
// letting it act, which the bridge's database tells the platform: the allowlist is read again after
// this long, or when the window takes the focus.
const STALE_MS = 15_000;

export const allowlistKeys = {
	one: (organizationId: string) => ['allowlist', organizationId] as const
};

export function allowlistQueryOptions(
	useCases: UseCases,
	organizationId: string
): UseQueryOptions<Allowlist, Error, Allowlist, ReturnType<typeof allowlistKeys.one>> {
	return queryOptions({
		queryKey: allowlistKeys.one(organizationId),
		queryFn: () => useCases.fetchAllowlist(organizationId),
		staleTime: STALE_MS
	});
}

export function useAllowlist(organizationId: string): UseQueryResult<Allowlist> {
	return useQuery(allowlistQueryOptions(useUseCases(), organizationId));
}

// A change of an entry changes what the allowlist shows, and the bridge's state with it, whatever
// the change's outcome: the bridge may have started again with it, or have stopped.
function useRefreshAfterChange(organizationId: string): () => Promise<void> {
	const queryClient = useQueryClient();
	return async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: allowlistKeys.one(organizationId) }),
			queryClient.invalidateQueries({ queryKey: organizationKeys.one(organizationId) })
		]);
	};
}

export function saveEntryMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<AllowlistChange, Error, SaveAllowlistEntryInput> {
	return mutationOptions({
		mutationFn: (input: SaveAllowlistEntryInput) => useCases.saveAllowlistEntry(input),
		onSettled
	});
}

export function useSaveEntry(
	organizationId: string
): UseMutationResult<AllowlistChange, Error, SaveAllowlistEntryInput> {
	return useMutation(
		saveEntryMutationOptions(useUseCases(), useRefreshAfterChange(organizationId))
	);
}

export function removeEntryMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<AllowlistChange, Error, RemoveAllowlistEntryInput> {
	return mutationOptions({
		mutationFn: (input: RemoveAllowlistEntryInput) => useCases.removeAllowlistEntry(input),
		onSettled
	});
}

export function useRemoveEntry(
	organizationId: string
): UseMutationResult<AllowlistChange, Error, RemoveAllowlistEntryInput> {
	return useMutation(
		removeEntryMutationOptions(useUseCases(), useRefreshAfterChange(organizationId))
	);
}

// A search is something the person does, once for each submit, each pause in the typing and each ask
// for more, and says what it was for: a mutation, whose use case reports the action, and the dialog
// keeps what it found.
export function searchDirectoryMutationOptions(
	useCases: UseCases
): UseMutationOptions<DirectoryPage, Error, SearchDirectoryInput> {
	return mutationOptions({
		mutationFn: (input: SearchDirectoryInput) => useCases.searchDirectory(input)
	});
}

export function useDirectorySearch(): UseMutationResult<
	DirectoryPage,
	Error,
	SearchDirectoryInput
> {
	return useMutation(searchDirectoryMutationOptions(useUseCases()));
}
