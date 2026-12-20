import {
	queryOptions,
	useQuery,
	type UseQueryOptions,
	type UseQueryResult
} from '@tanstack/react-query';
import { useParams } from 'react-router';

import type { UseCases } from '@/application/use-cases/use-cases';
import type { OrganizationOverview } from '@/domain/organization';
import { useUseCases } from '@/ui/use-cases-context';

// What an organization shows is read again after this long, or when the window takes the focus.
const STALE_MS = 30_000;

export const organizationKeys = {
	one: (organizationId: string) => ['organization', organizationId] as const
};

export function organizationQueryOptions(
	useCases: UseCases,
	organizationId: string
): UseQueryOptions<
	OrganizationOverview,
	Error,
	OrganizationOverview,
	ReturnType<typeof organizationKeys.one>
> {
	return queryOptions({
		queryKey: organizationKeys.one(organizationId),
		queryFn: () => useCases.fetchOrganizationOverview(organizationId),
		staleTime: STALE_MS
	});
}

export function useOrganization(organizationId: string): UseQueryResult<OrganizationOverview> {
	return useQuery(organizationQueryOptions(useUseCases(), organizationId));
}

// The organization as the console has read it, if it has: it reads nothing, so that the navigation
// names an organization that the gate of its sections reads.
export function useReadOrganization(organizationId: string): OrganizationOverview | null {
	const { data } = useQuery({
		...organizationQueryOptions(useUseCases(), organizationId),
		enabled: false
	});
	return data ?? null;
}

export function useOrganizationId(): string {
	const { organizationId } = useParams();
	if (organizationId === undefined) throw new Error('The screen is not under an organization');
	return organizationId;
}

// The organization a screen answers to, which the organization's gate loaded before it rendered
// the screen.
export function useLoadedOrganization(): OrganizationOverview {
	const { data } = useOrganization(useOrganizationId());
	if (data === undefined) throw new Error('The organization is not loaded');
	return data;
}
