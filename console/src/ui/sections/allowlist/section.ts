import { CheckList } from '@linagora/twake-icons';

import { AllowlistScreen } from '@/ui/sections/allowlist/AllowlistScreen';
import type { Section } from '@/ui/sections/section';

// The people who may link their Teams accounts, for the organization admin who keeps them and for a
// platform admin who stands in for them.
export const allowlistSection: Section = {
	id: 'allowlist',
	scope: 'organization',
	path: 'allowlist',
	labelKey: 'allowlist.navigation',
	icon: CheckList,
	roles: ['platform-admin', 'organization-admin'],
	Screen: AllowlistScreen
};
