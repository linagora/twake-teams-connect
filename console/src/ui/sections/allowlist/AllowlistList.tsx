import type { MouseEvent, ReactElement } from 'react';

import { Alert, Button, CircularProgress, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { Allowlist, AllowlistEntry } from '@/domain/allowlist';
import { useMessages } from '@/ui/i18n/use-messages';
import { AllowlistTable } from '@/ui/sections/allowlist/AllowlistTable';

export interface AllowlistListProps {
	// What the platform told of the allowlist, once it did.
	readonly allowlist: Allowlist | undefined;
	// The platform did not answer, or answered what the console cannot read.
	readonly isError: boolean;
	// Whether the bridge takes a change of the allowlist: the actions are offered while it does.
	readonly canChange: boolean;
	readonly onRetry: (event: MouseEvent<HTMLButtonElement>) => void;
	readonly onEdit: (entry: AllowlistEntry, input: InputKind) => void;
	readonly onRemove: (entry: AllowlistEntry, input: InputKind) => void;
}

// The people on the allowlist, or why the screen has none to show: the platform does not answer,
// its answer is under way, or no one is on the allowlist yet.
export function AllowlistList({
	allowlist,
	isError,
	canChange,
	onRetry,
	onEdit,
	onRemove
}: AllowlistListProps): ReactElement | null {
	const { t } = useMessages();
	if (isError) {
		return (
			<Alert
				severity="error"
				data-testid="allowlist-error"
				action={
					<Button color="inherit" size="small" onClick={onRetry}>
						{t('common.retry')}
					</Button>
				}
			>
				{t('allowlist.platformMessage')}
			</Alert>
		);
	}
	if (allowlist === undefined) {
		return (
			<div className="u-flex u-flex-items-center" role="status">
				<CircularProgress size={20} className="u-mr-1" aria-hidden="true" />
				<Typography>{t('allowlist.loading')}</Typography>
			</div>
		);
	}
	if (allowlist.entries.length === 0) {
		return canChange ? (
			<Typography data-testid="allowlist-empty">{t('allowlist.empty')}</Typography>
		) : null;
	}
	return (
		<AllowlistTable
			entries={allowlist.entries}
			canChange={canChange}
			onEdit={onEdit}
			onRemove={onRemove}
		/>
	);
}
