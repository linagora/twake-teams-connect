import type { ReactElement } from 'react';

import type { TraceRecord } from '@/domain/trace';
import { DataTable } from '@/ds/DataTable/DataTable';
import { useMessages } from '@/ui/i18n/use-messages';
import { TraceRow } from '@/ui/sections/trace/TraceRow';
import type { RegisterRow } from '@/ui/sections/trace/use-first-new-record-focus';

export interface TraceTableProps {
	readonly records: readonly TraceRecord[];
	readonly isFiltered: boolean;
	readonly registerRow: RegisterRow;
}

export function TraceTable({ records, isFiltered, registerRow }: TraceTableProps): ReactElement {
	const { t } = useMessages();
	return (
		<DataTable
			label={t('trace.tableLabel')}
			headings={[
				t('trace.columns.time'),
				t('trace.columns.author'),
				t('trace.columns.organization'),
				t('trace.columns.action'),
				t('trace.columns.targets'),
				t('trace.columns.outcome')
			]}
			data-testid="trace-table"
		>
			{records.map((record) => (
				<TraceRow
					key={record.id}
					record={record}
					isFiltered={isFiltered}
					registerRow={registerRow}
				/>
			))}
		</DataTable>
	);
}
