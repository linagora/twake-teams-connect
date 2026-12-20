import { Company } from '@linagora/twake-icons';

import { OrganizationScreen } from '@/ui/sections/organization/OrganizationScreen';
import type { Section } from '@/ui/sections/section';

// The organization's own screen, the first of its sections: both roles open it, a platform admin
// for any organization and an organization admin for theirs.
export const organizationSection: Section = {
	id: 'organization',
	scope: 'organization',
	path: '',
	labelKey: 'organization.navigation',
	icon: Company,
	roles: ['platform-admin', 'organization-admin'],
	Screen: OrganizationScreen
};
