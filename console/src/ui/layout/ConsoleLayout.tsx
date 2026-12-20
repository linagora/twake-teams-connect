import type { ReactElement, ReactNode } from 'react';
import { useLocation } from 'react-router';

import type { Person } from '@/domain/person';
import { AppShell } from '@/ds/AppShell/AppShell';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { ConsoleHeader } from '@/ui/layout/ConsoleHeader';
import { SectionNavigation } from '@/ui/layout/SectionNavigation';
import type { Section } from '@/ui/sections/section';

export interface ConsoleLayoutProps {
	readonly person: Person;
	// Empty for a person who has no section to open.
	readonly sections: readonly Section[];
	readonly children: ReactNode;
}

export function ConsoleLayout({ person, sections, children }: ConsoleLayoutProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const { pathname } = useLocation();
	return (
		<AppShell
			skipLinkLabel={t('common.skipToContent')}
			onSkipLinkClick={(event) => {
				analytics.track({ name: 'skip_link_used', input: readInputKind(event) });
			}}
			skipLinkTestId="skip-link"
			header={<ConsoleHeader person={person} />}
			navigation={
				sections.length === 0 ? null : <SectionNavigation person={person} sections={sections} />
			}
			navigationLabel={t('common.sections')}
			focusKey={pathname}
		>
			{children}
		</AppShell>
	);
}
