import type { ReactElement } from 'react';

import { List, ListItem, Typography } from '@linagora/twake-mui';

import type { TraceTarget } from '@/domain/trace';
import { useMessages } from '@/ui/i18n/use-messages';
import { TraceIdentifier } from '@/ui/sections/trace/TraceIdentifier';
import { useTraceLabels } from '@/ui/sections/trace/use-labels';

export interface TraceTargetsCellProps {
	readonly targets: readonly TraceTarget[];
}

// What a change touched, each target with what the change did to it and its id beneath.
export function TraceTargetsCell({ targets }: TraceTargetsCellProps): ReactElement {
	const { t } = useMessages();
	const labels = useTraceLabels();
	if (targets.length === 0) {
		return (
			<Typography variant="body3" color="textSecondary">
				{t('trace.none')}
			</Typography>
		);
	}
	return (
		<List disablePadding>
			{targets.map((target) => (
				<ListItem key={`${target.kind}:${target.id}`} disableGutters disablePadding>
					<div>
						<Typography component="div" variant="body3">
							{labels.target(target)}
						</Typography>
						<TraceIdentifier>{target.id}</TraceIdentifier>
					</div>
				</ListItem>
			))}
		</List>
	);
}
