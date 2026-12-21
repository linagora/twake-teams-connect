import { Link } from '@linagora/twake-icons';

import type { Section } from '@/ui/sections/section';
import { TenantsScreen } from '@/ui/sections/tenants/TenantsScreen';

// The organization's Microsoft tenants, which an organization admin connects and disconnects, and a
// platform admin for them as their stand-in.
export const tenantsSection: Section = {
	id: 'tenants',
	scope: 'organization',
	path: 'tenants',
	labelKey: 'tenants.navigation',
	icon: Link,
	roles: ['platform-admin', 'organization-admin'],
	Screen: TenantsScreen
};
