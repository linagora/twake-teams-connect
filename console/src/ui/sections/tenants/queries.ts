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

import type {
	ConnectionAsk,
	ConnectionRevocation,
	TenantChange
} from '@/application/ports/console-api';
import type { AskConnectionInput } from '@/application/use-cases/ask-connection';
import type { CorrectTenantInput } from '@/application/use-cases/correct-tenant';
import type { DisconnectTenantInput } from '@/application/use-cases/disconnect-tenant';
import type { RevokeConnectionInput } from '@/application/use-cases/revoke-connection';
import type { UseCases } from '@/application/use-cases/use-cases';
import { isFollowed, type TenantsOverview } from '@/domain/tenants';
import { organizationKeys } from '@/ui/organization/queries';
import { useUseCases } from '@/ui/use-cases-context';

// What the section shows is read again after this long, or when the window takes the focus, and
// every few seconds while a bridge starts or a tenant admin may use a connection URL.
const STALE_MS = 5_000;
const FOLLOW_MS = 5_000;

export const tenantsKeys = {
	one: (organizationId: string) => ['tenants', organizationId] as const
};

export function tenantsQueryOptions(
	useCases: UseCases,
	organizationId: string
): UseQueryOptions<TenantsOverview, Error, TenantsOverview, ReturnType<typeof tenantsKeys.one>> {
	return queryOptions({
		queryKey: tenantsKeys.one(organizationId),
		queryFn: () => useCases.fetchOrganizationTenants(organizationId),
		staleTime: STALE_MS,
		refetchInterval: (query) =>
			query.state.data !== undefined && isFollowed(query.state.data) ? FOLLOW_MS : false
	});
}

export function useTenants(organizationId: string): UseQueryResult<TenantsOverview> {
	return useQuery(tenantsQueryOptions(useUseCases(), organizationId));
}

// A change of the tenants changes what the section shows, and what the organization's screen tells
// of the same tenants, whatever its outcome: what it made, or what it left as it was.
function useInvalidateTenants(organizationId: string): () => Promise<void> {
	const queryClient = useQueryClient();
	return async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: tenantsKeys.one(organizationId) }),
			queryClient.invalidateQueries({ queryKey: organizationKeys.one(organizationId) })
		]);
	};
}

export function askConnectionMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<ConnectionAsk, Error, AskConnectionInput> {
	return mutationOptions({
		mutationFn: (input: AskConnectionInput) => useCases.askConnection(input),
		onSettled
	});
}

export function useAskConnection(
	organizationId: string
): UseMutationResult<ConnectionAsk, Error, AskConnectionInput> {
	return useMutation(
		askConnectionMutationOptions(useUseCases(), useInvalidateTenants(organizationId))
	);
}

export function revokeConnectionMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<ConnectionRevocation, Error, RevokeConnectionInput> {
	return mutationOptions({
		mutationFn: (input: RevokeConnectionInput) => useCases.revokeConnection(input),
		onSettled
	});
}

export function useRevokeConnection(
	organizationId: string
): UseMutationResult<ConnectionRevocation, Error, RevokeConnectionInput> {
	return useMutation(
		revokeConnectionMutationOptions(useUseCases(), useInvalidateTenants(organizationId))
	);
}

export function correctTenantMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<TenantChange, Error, CorrectTenantInput> {
	return mutationOptions({
		mutationFn: (input: CorrectTenantInput) => useCases.correctTenant(input),
		onSettled
	});
}

export function useCorrectTenant(
	organizationId: string
): UseMutationResult<TenantChange, Error, CorrectTenantInput> {
	return useMutation(
		correctTenantMutationOptions(useUseCases(), useInvalidateTenants(organizationId))
	);
}

export function disconnectTenantMutationOptions(
	useCases: UseCases,
	onSettled: () => Promise<void>
): UseMutationOptions<TenantChange, Error, DisconnectTenantInput> {
	return mutationOptions({
		mutationFn: (input: DisconnectTenantInput) => useCases.disconnectTenant(input),
		onSettled
	});
}

export function useDisconnectTenant(
	organizationId: string
): UseMutationResult<TenantChange, Error, DisconnectTenantInput> {
	return useMutation(
		disconnectTenantMutationOptions(useUseCases(), useInvalidateTenants(organizationId))
	);
}
