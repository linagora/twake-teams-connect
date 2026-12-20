import type { MouseEvent, ReactElement } from 'react';
import { useHref, useLinkClickHandler, useMatch } from 'react-router';

import { Icon } from '@linagora/twake-icons';
import { ListItem } from '@linagora/twake-mui';

import { NavigationLink } from '@/ds/NavigationLink/NavigationLink';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import type { Section } from '@/ui/sections/section';

export interface SectionLinkProps {
	readonly section: Section;
	// Where the link goes, under the console.
	readonly to: string;
}

// An item of the sidebar's list: the section's link, marked with aria-current while its address is
// the page's.
export function SectionLink({ section, to }: SectionLinkProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const href = useHref(to);
	const navigate = useLinkClickHandler<HTMLAnchorElement>(to);
	const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
		analytics.track({ name: 'section_opened', section: section.id, input: readInputKind(event) });
		navigate(event);
	};
	return (
		<ListItem disablePadding>
			<NavigationLink
				href={href}
				onClick={handleClick}
				selected={useMatch({ path: to, end: true }) !== null}
				label={t(section.labelKey)}
				icon={<Icon icon={section.icon} aria-hidden="true" />}
				data-testid={`nav-${section.id}`}
			/>
		</ListItem>
	);
}
