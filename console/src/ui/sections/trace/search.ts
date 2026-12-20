import { isOrganizationId } from '@/domain/organization';

// The parameter of the address that narrows the trace to an organization, which makes the filter a
// link a person copies, bookmarks and goes back to.
const ORGANIZATION_PARAM = 'organization';

// What an address says of the organization the trace is narrowed to.
export interface OrganizationFilter {
	// The organization it narrows the trace to, or null for every one.
	readonly organizationId: string | null;
	// What it holds when that is no organization's id: it narrows nothing, since the platform would
	// refuse it, and the form shows it as refused, as it does for a value typed.
	readonly refused: string | null;
}

export function getOrganizationFilter(params: URLSearchParams): OrganizationFilter {
	const value = params.get(ORGANIZATION_PARAM)?.trim() ?? '';
	if (value === '') return { organizationId: null, refused: null };
	return isOrganizationId(value)
		? { organizationId: value, refused: null }
		: { organizationId: null, refused: value };
}

export function makeOrganizationParams(organizationId: string | null): URLSearchParams {
	return new URLSearchParams(
		organizationId === null ? {} : { [ORGANIZATION_PARAM]: organizationId }
	);
}
