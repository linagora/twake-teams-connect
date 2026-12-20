import type { ReactElement } from 'react';

import type { InputKind } from '@/application/analytics/events';
import { sortEntries, type AllowlistEntry } from '@/domain/allowlist';
import { DataTable } from '@/ds/DataTable/DataTable';
import { useMessages } from '@/ui/i18n/use-messages';
import { EntryRow } from '@/ui/sections/allowlist/EntryRow';

export interface AllowlistTableProps {
	readonly entries: readonly AllowlistEntry[];
	readonly canChange: boolean;
	readonly onEdit: (entry: AllowlistEntry, input: InputKind) => void;
	readonly onRemove: (entry: AllowlistEntry, input: InputKind) => void;
}

// The people on the allowlist, those the directory no longer lists first, since an organization admin
// has them to take off, then by name.
export function AllowlistTable({
	entries,
	canChange,
	onEdit,
	onRemove
}: AllowlistTableProps): ReactElement {
	const { t, lang } = useMessages();
	const collator = new Intl.Collator(lang);
	return (
		<DataTable
			label={t('allowlist.tableLabel')}
			headings={[
				t('allowlist.columns.person'),
				t('allowlist.columns.address'),
				t('allowlist.columns.tenants'),
				t('allowlist.columns.actions')
			]}
			hasActionsColumn
			data-testid="allowlist-table"
		>
			{sortEntries(entries, collator.compare).map((entry) => (
				<EntryRow
					key={entry.matrixUserId}
					entry={entry}
					canChange={canChange}
					onEdit={onEdit}
					onRemove={onRemove}
				/>
			))}
		</DataTable>
	);
}
