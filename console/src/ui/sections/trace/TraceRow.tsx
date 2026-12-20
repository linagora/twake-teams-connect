import type { ReactElement } from 'react';

import { TableCell, TableRow } from '@linagora/twake-mui';

import type { TraceRecord } from '@/domain/trace';
import { useDateTimeFormat } from '@/ui/i18n/use-date-time-format';
import { TraceAuthorCell } from '@/ui/sections/trace/TraceAuthorCell';
import { TraceOrganizationCell } from '@/ui/sections/trace/TraceOrganizationCell';
import { TraceOutcomeCell } from '@/ui/sections/trace/TraceOutcomeCell';
import { TraceTargetsCell } from '@/ui/sections/trace/TraceTargetsCell';
import type { RegisterRow } from '@/ui/sections/trace/use-first-new-record-focus';
import { useTraceLabels } from '@/ui/sections/trace/use-labels';

export interface TraceRowProps {
	readonly record: TraceRecord;
	// Whether the trace is narrowed to one organization, whose rows then need no link to it.
	readonly isFiltered: boolean;
	// Hands the row's element to the screen, which takes the focus to the first row that an older
	// page adds.
	readonly registerRow: RegisterRow;
}

// One change of the platform: when it ended, who made it, for which organization, what it was, what
// it touched and how it ended.
export function TraceRow({ record, isFiltered, registerRow }: TraceRowProps): ReactElement {
	const formatDateTime = useDateTimeFormat();
	const labels = useTraceLabels();
	const testId = `trace-record-${String(record.id)}`;
	const handleRow = (row: HTMLTableRowElement | null): (() => void) => {
		registerRow(record.id, row);
		return () => {
			registerRow(record.id, null);
		};
	};
	return (
		<TableRow hover tabIndex={-1} data-testid={testId} ref={handleRow}>
			<TableCell component="th" scope="row" data-testid={`${testId}-time`}>
				<time dateTime={record.at}>{formatDateTime(record.at)}</time>
			</TableCell>
			<TableCell data-testid={`${testId}-author`}>
				<TraceAuthorCell author={record.author} />
			</TableCell>
			<TableCell data-testid={`${testId}-organization`}>
				<TraceOrganizationCell organizationId={record.organizationId} isFiltered={isFiltered} />
			</TableCell>
			<TableCell data-testid={`${testId}-action`}>{labels.action(record)}</TableCell>
			<TableCell data-testid={`${testId}-targets`}>
				<TraceTargetsCell targets={record.targets} />
			</TableCell>
			<TableCell data-testid={`${testId}-outcome`}>
				<TraceOutcomeCell record={record} />
			</TableCell>
		</TableRow>
	);
}
