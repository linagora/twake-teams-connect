import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import { useMessages } from '@/ui/i18n/use-messages';
import { TraceOrganizationLink } from '@/ui/sections/trace/TraceOrganizationLink';

export interface TraceOrganizationCellProps {
	readonly organizationId: string | null;
	// Whether the trace is narrowed to this organization already, whose rows need no link to it.
	readonly isFiltered: boolean;
}

// The organization a change is for: its id, which narrows the trace to it, or none when the
// change names none.
export function TraceOrganizationCell({
	organizationId,
	isFiltered
}: TraceOrganizationCellProps): ReactElement {
	const { t } = useMessages();
	if (organizationId === null) {
		return (
			<Typography variant="body3" color="textSecondary">
				{t('trace.none')}
			</Typography>
		);
	}
	return isFiltered ? (
		<>{organizationId}</>
	) : (
		<TraceOrganizationLink organizationId={organizationId} />
	);
}
