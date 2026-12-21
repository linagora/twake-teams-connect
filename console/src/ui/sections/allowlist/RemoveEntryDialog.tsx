import type { MouseEvent, ReactElement } from 'react';

import { Alert, Button, ConfirmDialog, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import {
	computeEntryName,
	hasEntryName,
	isChangeDone,
	isFlagged,
	type AllowlistEntry
} from '@/domain/allowlist';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { makeOutcome, type ChangeOutcome } from '@/ui/sections/allowlist/outcome';
import { useRemoveEntry } from '@/ui/sections/allowlist/queries';
import { SaveFailure } from '@/ui/sections/allowlist/SaveFailure';
import { SavingStatus } from '@/ui/sections/allowlist/SavingStatus';

export interface RemoveEntryDialogProps {
	readonly organizationId: string;
	readonly entry: AllowlistEntry;
	// Called as the person leaves without removing the entry.
	readonly onClose: () => void;
	// Called once the platform answered that the bridge runs without the entry.
	readonly onRemoved: (outcome: ChangeOutcome) => void;
}

// The question an organization admin is asked before a person leaves the allowlist: it ends their
// links, which no sign-in brings back until they are added again.
export function RemoveEntryDialog({
	organizationId,
	entry,
	onClose,
	onRemoved
}: RemoveEntryDialogProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const remove = useRemoveEntry(organizationId);
	const name = computeEntryName(entry);

	const leave = (input: InputKind): void => {
		// The platform's answer to a removal under way is what the person is here to read.
		if (remove.isPending) return;
		analytics.track({ name: 'allowlist_removal_cancelled', input });
		onClose();
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleCancel = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};
	const handleRemove = (event: MouseEvent<HTMLButtonElement>): void => {
		remove.mutate(
			{ organizationId, matrixUserId: entry.matrixUserId, input: readInputKind(event) },
			{
				onSuccess: (change) => {
					if (isChangeDone(change)) onRemoved(makeOutcome('removed', name, change));
				}
			}
		);
	};

	return (
		<ConfirmDialog
			open
			onClose={handleDismiss}
			title={
				hasEntryName(entry)
					? t('allowlist.remove.title', { name })
					: t('allowlist.remove.titleUnnamed')
			}
			content={
				<>
					<Typography variant="body2" color="text.secondary">
						{t('allowlist.person.account', { account: entry.matrixUserId })}
					</Typography>
					<Typography className="u-mt-1">{t('allowlist.remove.warning')}</Typography>
					{isFlagged(entry) ? (
						<Alert severity="warning" className="u-mt-1" data-testid="remove-left">
							{t('allowlist.remove.left')}
						</Alert>
					) : null}
					<SavingStatus
						isPending={remove.isPending}
						text={t('allowlist.remove.progress')}
						testId="remove-progress"
					/>
					<SaveFailure change={remove.data ?? null} isError={remove.isError} />
				</>
			}
			actions={
				<>
					<Button
						variant="outlined"
						disabled={remove.isPending}
						data-testid="remove-cancel"
						onClick={handleCancel}
					>
						{t('allowlist.remove.cancel')}
					</Button>
					<Button
						variant="contained"
						color="error"
						disabled={remove.isPending}
						data-testid="remove-confirm"
						onClick={handleRemove}
					>
						{t('allowlist.remove.submit')}
					</Button>
				</>
			}
		/>
	);
}
