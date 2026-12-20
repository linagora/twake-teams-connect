import type { MouseEvent, ReactElement } from 'react';
import { useHref, useLinkClickHandler } from 'react-router';

import { Link } from '@linagora/twake-mui';

import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { makeOrganizationParams } from '@/ui/sections/trace/search';

export interface TraceOrganizationLinkProps {
	readonly organizationId: string;
}

// The link that narrows the trace to an organization: the address a copied or opened link holds is
// the one the filter's form makes.
export function TraceOrganizationLink({
	organizationId
}: TraceOrganizationLinkProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const to = { search: makeOrganizationParams(organizationId).toString() };
	const href = useHref(to);
	const navigate = useLinkClickHandler<HTMLAnchorElement>(to);
	const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
		analytics.track({ name: 'trace_filter_applied', input: readInputKind(event) });
		navigate(event);
	};
	return (
		<Link
			href={href}
			onClick={handleClick}
			aria-label={t('trace.filter.by', { organization: organizationId })}
		>
			{organizationId}
		</Link>
	);
}
