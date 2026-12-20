import type { ReactElement } from 'react';
import { useMatch } from 'react-router';

import { List } from '@linagora/twake-mui';

import { findNavigatedOrganization, type Person } from '@/domain/person';
import { OrganizationSections } from '@/ui/layout/OrganizationSections';
import { SectionLink } from '@/ui/layout/SectionLink';
import { ORGANIZATION_PATH } from '@/ui/organization/paths';
import type { Section } from '@/ui/sections/section';

export interface SectionNavigationProps {
	readonly person: Person;
	readonly sections: readonly Section[];
}

// `end: false` takes the address of any of the organization's sections as well.
function useAddressedOrganizationId(): string | null {
	return useMatch({ path: `/${ORGANIZATION_PATH}`, end: false })?.params.organizationId ?? null;
}

// The sections a person may open: links, the current one marked with aria-current. The console's
// come first. Under them, while the person is in an organization they may open, come the
// organization's own, whose addresses hold its id.
export function SectionNavigation({ person, sections }: SectionNavigationProps): ReactElement {
	const organization = findNavigatedOrganization(person, useAddressedOrganizationId());
	const consoleSections = sections.filter((section) => section.scope === 'console');
	const organizationSections = sections.filter((section) => section.scope === 'organization');
	return (
		<>
			{consoleSections.length === 0 ? null : (
				<List>
					{consoleSections.map((section) => (
						<SectionLink key={section.id} section={section} to={`/${section.path}`} />
					))}
				</List>
			)}
			{organization === null || organizationSections.length === 0 ? null : (
				<OrganizationSections
					organizationId={organization.id}
					knownName={organization.name}
					sections={organizationSections}
				/>
			)}
		</>
	);
}
