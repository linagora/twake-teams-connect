import { Company } from '@linagora/twake-icons';

import { OrganizationsScreen } from '@/ui/sections/organizations/OrganizationsScreen';
import type { Section } from '@/ui/sections/section';

export const organizationsSection: Section = {
	id: 'organizations',
	path: 'organizations',
	labelKey: 'organizations.navigation',
	icon: Company,
	roles: ['platform-admin'],
	Screen: OrganizationsScreen
};
