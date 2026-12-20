import type { ReactElement } from 'react';

import { List, ListSubheader } from '@linagora/twake-mui';

import { computeOrganizationTitle } from '@/domain/organization';
import { SectionLink } from '@/ui/layout/SectionLink';
import { makeOrganizationPath } from '@/ui/organization/paths';
import { useReadOrganization } from '@/ui/organization/queries';
import type { Section } from '@/ui/sections/section';

export interface OrganizationSectionsProps {
	readonly organizationId: string;
	// The organization's name where the person's own list tells it.
	readonly knownName: string | null;
	readonly sections: readonly Section[];
}

// The organization's own sections, under its name, whose addresses hold its id.
export function OrganizationSections({
	organizationId,
	knownName,
	sections
}: OrganizationSectionsProps): ReactElement {
	const read = useReadOrganization(organizationId);
	const title = knownName ?? (read === null ? organizationId : computeOrganizationTitle(read));
	return (
		<List
			aria-labelledby="navigation-organization"
			subheader={
				<ListSubheader id="navigation-organization" data-testid="navigation-organization">
					{title}
				</ListSubheader>
			}
		>
			{sections.map((section) => (
				<SectionLink
					key={section.id}
					section={section}
					to={makeOrganizationPath(organizationId, section.path)}
				/>
			))}
		</List>
	);
}
