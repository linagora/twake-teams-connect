import { Home } from '@linagora/twake-icons';

import { findOnlyOrganization } from '@/domain/person';
import { HomeScreen } from '@/ui/sections/home/HomeScreen';
import type { Section } from '@/ui/sections/section';

export const homeSection: Section = {
	id: 'home',
	scope: 'console',
	path: '',
	labelKey: 'home.navigation',
	icon: Home,
	roles: ['platform-admin', 'organization-admin'],
	// An organization admin of one organization has it open, and no other home to go back to.
	appliesTo: (person) => findOnlyOrganization(person) === null,
	Screen: HomeScreen
};
