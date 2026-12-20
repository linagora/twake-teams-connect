import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import type { TraceRecord } from '@/domain/trace';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useStepLabels } from '@/ui/i18n/use-step-labels';
import { useTraceLabels } from '@/ui/sections/trace/use-labels';

export interface TraceOutcomeCellProps {
	readonly record: TraceRecord;
}

// How a change ended, in words with a color that backs them up, and for a failure the step it
// stopped at and why. The reason is the platform's own English, which a screen reader is told.
export function TraceOutcomeCell({ record }: TraceOutcomeCellProps): ReactElement {
	const labels = useTraceLabels();
	const steps = useStepLabels();
	const label = labels.outcome(record);
	return (
		<>
			<StatusChip label={label.text} tone={label.tone} />
			{record.step === null ? null : (
				<Typography variant="body3" color="error">
					{steps.failedAt(record.step)}
				</Typography>
			)}
			{record.reason === null ? null : (
				<Typography variant="body3" color="textSecondary" lang="en">
					{record.reason}
				</Typography>
			)}
		</>
	);
}
