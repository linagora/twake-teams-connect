import type { MouseEvent, ReactElement } from 'react';
import { useHref, useLinkClickHandler, useMatch } from 'react-router';

import { Icon } from '@linagora/twake-icons';
import { List, ListItem } from '@linagora/twake-mui';

import { NavigationLink } from '@/ds/NavigationLink/NavigationLink';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import type { Section } from '@/ui/sections/section';

export interface SectionNavigationProps {
	readonly sections: readonly Section[];
}

// The sections a person may open: links, the current one marked with aria-current.
export function SectionNavigation({ sections }: SectionNavigationProps): ReactElement {
	return (
		<List>
			{sections.map((section) => (
				<ListItem key={section.id} disablePadding>
					<SectionLink section={section} />
				</ListItem>
			))}
		</List>
	);
}

function SectionLink({ section }: { readonly section: Section }): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const to = `/${section.path}`;
	const href = useHref(to);
	const navigate = useLinkClickHandler<HTMLAnchorElement>(to);
	const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
		analytics.track({ name: 'section_opened', section: section.id, input: readInputKind(event) });
		navigate(event);
	};
	return (
		<NavigationLink
			href={href}
			onClick={handleClick}
			selected={useMatch({ path: to, end: true }) !== null}
			label={t(section.labelKey)}
			icon={<Icon icon={section.icon} aria-hidden="true" />}
			data-testid={`nav-${section.id}`}
		/>
	);
}
