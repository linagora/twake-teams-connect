import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { TraceRecord } from '@/domain/trace';
import { useMessages } from '@/ui/i18n/use-messages';
import { OlderRecords, type OlderRecordsState } from '@/ui/sections/trace/OlderRecords';
import { TraceTable } from '@/ui/sections/trace/TraceTable';
import type { RegisterRow } from '@/ui/sections/trace/use-first-new-record-focus';

export interface TraceRecordsProps {
	readonly records: readonly TraceRecord[];
	// The organization the trace is narrowed to, or null for every one.
	readonly organizationId: string | null;
	readonly older: OlderRecordsState;
	readonly onAskOlder: (input: InputKind) => void;
	readonly registerRow: RegisterRow;
}

// The records the platform gave, newest first, with the way to older ones, or that there is no
// record to show, which a screen reader reads as the filter gives it.
export function TraceRecords({
	records,
	organizationId,
	older,
	onAskOlder,
	registerRow
}: TraceRecordsProps): ReactElement {
	const { t } = useMessages();
	if (records.length === 0) {
		return (
			<Typography role="status" data-testid="trace-empty">
				{t(organizationId === null ? 'trace.empty' : 'trace.emptyFor')}
			</Typography>
		);
	}
	return (
		<>
			<TraceTable
				records={records}
				isFiltered={organizationId !== null}
				registerRow={registerRow}
			/>
			<OlderRecords shown={records.length} older={older} onAsk={onAskOlder} />
		</>
	);
}
