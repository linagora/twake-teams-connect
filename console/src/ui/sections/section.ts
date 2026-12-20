import type { ComponentType } from 'react';

import type { IconProps } from '@linagora/twake-icons';

import type { ViewName } from '@/application/analytics/events';
import type { Person, Role } from '@/domain/person';
import type { MessageKey } from '@/ui/i18n/messages';

// What a section is about: the console as a whole, or one organization, whose id is in the address
// (`/console/organizations/{id}/...`).
export type SectionScope = 'console' | 'organization';

// One section of the console, which its sidebar lists and its router serves, for the people who
// have one of its roles. A section lives in a folder of its own, `sections/<name>/`, with its
// screen and its queries, and joins the console in `sections/registry.ts` (console/README.md).
export interface Section {
	// The view that analytics names, and the section's name in `data-testid`s.
	readonly id: ViewName;
	readonly scope: SectionScope;
	// Under /console/ for a console section, and under /console/organizations/{id}/ for an
	// organization section: empty for the first of each, which opens by itself.
	readonly path: string;
	readonly labelKey: MessageKey;
	readonly icon: IconProps['icon'];
	readonly roles: readonly Role[];
	// Whether the sidebar lists the section for a person who has one of its roles, which every
	// section does unless it says otherwise.
	readonly appliesTo?: (person: Person) => boolean;
	readonly Screen: ComponentType;
}
