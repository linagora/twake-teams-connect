import type { ReactElement } from 'react';

import { Icon, Pen, Trash } from '@linagora/twake-icons';
import { Button, TableCell, TableRow, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import {
	computeEntryName,
	findEntryWarning,
	hasEntryName,
	type AllowlistEntry
} from '@/domain/allowlist';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useAllowlistLabels } from '@/ui/sections/allowlist/use-labels';

export interface EntryRowProps {
	readonly entry: AllowlistEntry;
	// Whether the bridge takes a change of the allowlist: the actions are offered while it does.
	readonly canChange: boolean;
	readonly onEdit: (entry: AllowlistEntry, input: InputKind) => void;
	readonly onRemove: (entry: AllowlistEntry, input: InputKind) => void;
}

// One entry of the allowlist: the person, the address their Teams accounts carry, the tenants they
// may link in with the state of each link, and the actions on it.
export function EntryRow({ entry, canChange, onEdit, onRemove }: EntryRowProps): ReactElement {
	const { t } = useMessages();
	const labels = useAllowlistLabels();
	const name = computeEntryName(entry);
	const warning = findEntryWarning(entry);
	return (
		<TableRow hover data-testid={`entry-${entry.matrixUserId}`}>
			<TableCell component="th" scope="row">
				<Typography
					component="div"
					variant="subtitle2"
					data-testid={`entry-${entry.matrixUserId}-name`}
				>
					{name}
				</Typography>
				{hasEntryName(entry) ? (
					<Typography component="div" variant="body3" color="textSecondary">
						{t('allowlist.person.account', { account: entry.matrixUserId })}
					</Typography>
				) : null}
				{warning === null ? null : (
					<div className="u-mt-half">
						<StatusChip
							tone="warning"
							label={t(warning === 'left' ? 'allowlist.person.left' : 'allowlist.person.disabled')}
							data-testid={`entry-${entry.matrixUserId}-${warning}`}
						/>
					</div>
				)}
			</TableCell>
			<TableCell data-testid={`entry-${entry.matrixUserId}-address`}>{entry.email}</TableCell>
			<TableCell>
				{entry.tenants.map((tenant) => {
					const link = labels.link(tenant.link);
					return (
						<div key={tenant.id} className="u-mb-half">
							<Typography component="span" variant="body3" className="u-fw-bold u-mr-half">
								{tenant.name}
							</Typography>
							<StatusChip
								tone={link.tone}
								label={link.text}
								data-testid={`entry-${entry.matrixUserId}-link-${tenant.id}`}
							/>
						</div>
					);
				})}
			</TableCell>
			<TableCell>
				{canChange ? (
					<>
						<Button
							size="small"
							variant="outlined"
							className="u-mr-half"
							startIcon={<Icon icon={Pen} aria-hidden="true" />}
							aria-label={t('allowlist.row.editFor', { name })}
							data-testid={`entry-${entry.matrixUserId}-edit`}
							onClick={(event) => {
								onEdit(entry, readInputKind(event));
							}}
						>
							{t('allowlist.row.edit')}
						</Button>
						<Button
							size="small"
							variant="outlined"
							startIcon={<Icon icon={Trash} aria-hidden="true" />}
							aria-label={t('allowlist.row.removeFor', { name })}
							data-testid={`entry-${entry.matrixUserId}-remove`}
							onClick={(event) => {
								onRemove(entry, readInputKind(event));
							}}
						>
							{t('allowlist.row.remove')}
						</Button>
					</>
				) : null}
			</TableCell>
		</TableRow>
	);
}
