import { Home } from '@linagora/twake-icons';

import { HomeScreen } from '@/ui/sections/home/HomeScreen';
import type { Section } from '@/ui/sections/section';

export const homeSection: Section = {
	id: 'home',
	path: '',
	labelKey: 'home.navigation',
	icon: Home,
	roles: ['platform-admin'],
	Screen: HomeScreen
};
