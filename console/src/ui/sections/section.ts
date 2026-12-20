import type { ComponentType } from 'react';

import type { IconProps } from '@linagora/twake-icons';

import type { ViewName } from '@/application/analytics/events';
import type { Role } from '@/domain/person';
import type { MessageKey } from '@/ui/i18n/messages';

// One section of the console, which its sidebar lists and its router serves, for the people who
// have one of its roles. A section lives in a folder of its own, `sections/<name>/`, with its
// screen and its queries, and joins the console in `sections/registry.ts` (console/README.md).
export interface Section {
	// The view that analytics names, and the section's name in `data-testid`s.
	readonly id: ViewName;
	// Under /console/: empty for the home.
	readonly path: string;
	readonly labelKey: MessageKey;
	readonly icon: IconProps['icon'];
	readonly roles: readonly Role[];
	readonly Screen: ComponentType;
}
