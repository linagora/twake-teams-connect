import { History } from '@linagora/twake-icons';

import type { Section } from '@/ui/sections/section';
import { TraceScreen } from '@/ui/sections/trace/TraceScreen';

export const traceSection: Section = {
	id: 'trace',
	path: 'trace',
	labelKey: 'trace.navigation',
	icon: History,
	scope: 'console',
	roles: ['platform-admin'],
	Screen: TraceScreen
};
