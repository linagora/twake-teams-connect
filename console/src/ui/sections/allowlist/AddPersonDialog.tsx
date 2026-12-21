import { useState, type MouseEvent, type ReactElement } from 'react';

import { Button, StandardDialog, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import {
	computeDefaultValues,
	listConnectedTenants,
	type DirectoryPerson
} from '@/domain/allowlist';
import type { OrganizationTenants } from '@/domain/organization';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import { useFocusOnMount } from '@/ui/hooks/use-focus-on-mount';
import { useIsNarrow } from '@/ui/hooks/use-is-narrow';
import { useMessages } from '@/ui/i18n/use-messages';
import { EntryFormFields } from '@/ui/sections/allowlist/EntryFormFields';
import { makeOutcome, type ChangeOutcome } from '@/ui/sections/allowlist/outcome';
import { PersonSearch } from '@/ui/sections/allowlist/PersonSearch';
import { SaveFailure } from '@/ui/sections/allowlist/SaveFailure';
import { SavingStatus } from '@/ui/sections/allowlist/SavingStatus';
import { useEntryForm } from '@/ui/sections/allowlist/use-entry-form';

export interface AddPersonDialogProps {
	readonly organizationId: string;
	// The tenants the bridge holds, which the new entry names unless the person unticks some.
	readonly tenants: OrganizationTenants;
	// Called as the person leaves without adding anyone.
	readonly onClose: () => void;
	// Called once the platform answered that the bridge runs with the new entry.
	readonly onAdded: (outcome: ChangeOutcome) => void;
}

// The two steps of an addition: the search of the organization's directory, where a person is
// picked, and the form of their entry, which holds their directory address and every tenant unless
// it is changed.
export function AddPersonDialog({
	organizationId,
	tenants,
	onClose,
	onAdded
}: AddPersonDialogProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const focusOnMount = useFocusOnMount();
	const isNarrow = useIsNarrow();
	const connected = listConnectedTenants(tenants);
	const [picked, setPicked] = useState<DirectoryPerson | null>(null);
	const form = useEntryForm({
		organizationId,
		matrixUserId: picked?.matrixUserId ?? '',
		mode: 'add',
		tenants: connected,
		initial: { email: '', tenantIds: [] },
		onDone: (change) => {
			if (picked !== null) onAdded(makeOutcome('added', picked.displayName, change));
		}
	});

	const leave = (input: InputKind): void => {
		// The platform's answer to a change under way is what the person is here to read.
		if (form.isPending) return;
		analytics.track({ name: 'allowlist_add_cancelled', input });
		onClose();
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleCancel = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};
	const handlePick = (person: DirectoryPerson, input: InputKind): void => {
		analytics.track({ name: 'allowlist_person_picked', input });
		form.setValues(computeDefaultValues(person, tenants));
		setPicked(person);
	};
	const handleBack = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'allowlist_person_search_reopened', input: readInputKind(event) });
		setPicked(null);
	};

	return (
		<StandardDialog
			open
			size="medium"
			// The field stays where it is as the results come and go while the person types.
			align="top"
			actionsLayout={isNarrow && picked !== null ? 'column' : 'row'}
			onClose={handleDismiss}
			title={
				picked === null
					? t('allowlist.search.title')
					: t('allowlist.form.addTitle', { name: picked.displayName })
			}
			content={
				picked === null ? (
					<PersonSearch
						organizationId={organizationId}
						inputRef={focusOnMount}
						onPick={handlePick}
					/>
				) : (
					<>
						<Typography variant="body2" color="text.secondary" data-testid="entry-person">
							{picked.mail ?? ''}
							<span className="u-db">
								{t('allowlist.person.account', { account: picked.matrixUserId })}
							</span>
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
				)
			}
			actions={
				picked === null ? (
					<Button variant="outlined" data-testid="add-cancel" onClick={handleCancel}>
						{t('allowlist.search.cancel')}
					</Button>
				) : (
					<>
						<Button
							variant="text"
							disabled={form.isPending}
							data-testid="add-back"
							onClick={handleBack}
						>
							{t('allowlist.form.back')}
						</Button>
						<Button
							variant="outlined"
							disabled={form.isPending}
							data-testid="add-cancel"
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
							{t('allowlist.form.submitAdd')}
						</Button>
					</>
				)
			}
		/>
	);
}
