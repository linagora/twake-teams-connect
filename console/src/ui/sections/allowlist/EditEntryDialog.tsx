import type { MouseEvent, ReactElement } from 'react';

import { Button, StandardDialog, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import {
	computeEntryName,
	computeEntryValues,
	hasEntryName,
	listConnectedTenants,
	type AllowlistEntry
} from '@/domain/allowlist';
import type { OrganizationTenants } from '@/domain/organization';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { EntryFormFields } from '@/ui/sections/allowlist/EntryFormFields';
import { makeOutcome, type ChangeOutcome } from '@/ui/sections/allowlist/outcome';
import { SaveFailure } from '@/ui/sections/allowlist/SaveFailure';
import { SavingStatus } from '@/ui/sections/allowlist/SavingStatus';
import { useEntryForm } from '@/ui/sections/allowlist/use-entry-form';

export interface EditEntryDialogProps {
	readonly organizationId: string;
	readonly entry: AllowlistEntry;
	// The tenants the bridge holds, which the entry may name.
	readonly tenants: OrganizationTenants;
	// Called as the person leaves without changing the entry.
	readonly onClose: () => void;
	// Called once the platform answered that the bridge runs with the changed entry.
	readonly onChanged: (outcome: ChangeOutcome) => void;
}

// The form of an entry that is on the allowlist: its address and its tenants, which an organization
// admin changes to follow what the tenants' admins did.
export function EditEntryDialog({
	organizationId,
	entry,
	tenants,
	onClose,
	onChanged
}: EditEntryDialogProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const connected = listConnectedTenants(tenants);
	const name = computeEntryName(entry);
	const form = useEntryForm({
		organizationId,
		matrixUserId: entry.matrixUserId,
		mode: 'edit',
		tenants: connected,
		initial: computeEntryValues(entry),
		onDone: (change) => {
			onChanged(makeOutcome('changed', name, change));
		}
	});

	const leave = (input: InputKind): void => {
		// The platform's answer to a change under way is what the person is here to read.
		if (form.isPending) return;
		analytics.track({ name: 'allowlist_edit_cancelled', input });
		onClose();
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleCancel = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};

	return (
		<StandardDialog
			open
			size="medium"
			onClose={handleDismiss}
			title={
				hasEntryName(entry)
					? t('allowlist.form.editTitle', { name })
					: t('allowlist.form.editTitleUnnamed')
			}
			content={
				<>
					<Typography variant="body2" color="text.secondary" data-testid="entry-person">
						{t('allowlist.person.account', { account: entry.matrixUserId })}
					</Typography>
					<SavingStatus
						isPending={form.isPending}
						text={t('allowlist.form.progress')}
						testId="entry-progress"
					/>
					<SaveFailure change={form.change} isError={form.isError} />
					<EntryFormFields
						formId={form.formId}
						tenants={connected}
						values={form.values}
						problems={form.problems}
						disabled={form.isPending}
						addressRef={form.addressRef}
						firstTenantRef={form.firstTenantRef}
						onChange={form.setValues}
						onTenantToggled={form.handleTenantToggled}
						onSubmit={form.handleSubmit}
					/>
				</>
			}
			actions={
				<>
					<Button
						variant="outlined"
						disabled={form.isPending}
						data-testid="edit-cancel"
						onClick={handleCancel}
					>
						{t('allowlist.form.cancel')}
					</Button>
					<Button
						type="submit"
						form={form.formId}
						variant="contained"
						disabled={form.isPending}
						data-testid="entry-submit"
						onClick={form.handleSubmitClick}
					>
						{t('allowlist.form.submitEdit')}
					</Button>
				</>
			}
		/>
	);
}
