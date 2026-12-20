import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';

import { Icon, PersonAdd, Refresh } from '@linagora/twake-icons';
import { Button, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { canAddToAllowlist, canChangeAllowlist, type AllowlistEntry } from '@/domain/allowlist';
import { computeOrganizationTitle } from '@/domain/organization';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { useLoadedOrganization } from '@/ui/organization/queries';
import { AddPersonDialog } from '@/ui/sections/allowlist/AddPersonDialog';
import { AllowlistList } from '@/ui/sections/allowlist/AllowlistList';
import { AllowlistNotices } from '@/ui/sections/allowlist/AllowlistNotices';
import { EditEntryDialog } from '@/ui/sections/allowlist/EditEntryDialog';
import { OutcomeNotice } from '@/ui/sections/allowlist/OutcomeNotice';
import type { ChangeOutcome } from '@/ui/sections/allowlist/outcome';
import { useAllowlist } from '@/ui/sections/allowlist/queries';
import { RemoveEntryDialog } from '@/ui/sections/allowlist/RemoveEntryDialog';

// The dialog that is open, and for which entry.
type DialogState =
	| { readonly kind: 'add' }
	| { readonly kind: 'edit'; readonly entry: AllowlistEntry }
	| { readonly kind: 'remove'; readonly entry: AllowlistEntry }
	| null;

// The people who may link their Teams accounts, kept by the organization's admin: who is on the
// allowlist, the state of each person's link in each tenant, who the directory no longer lists, and
// the addition, the change and the removal of an entry.
export function AllowlistScreen(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const organization = useLoadedOrganization();
	const query = useAllowlist(organization.id);
	const [dialog, setDialog] = useState<DialogState>(null);
	const [outcome, setOutcome] = useState<ChangeOutcome | null>(null);
	const addButton = useRef<HTMLButtonElement>(null);
	// Whether the focus is to go to the addition's button once the dialog is gone: an entry that
	// went with its removal leaves nothing for the focus to return to.
	const focusAddOnClose = useRef(false);
	useDocumentTitle(t('allowlist.page', { name: computeOrganizationTitle(organization) }));
	usePageView('allowlist');

	useEffect(() => {
		if (dialog !== null || !focusAddOnClose.current) return;
		focusAddOnClose.current = false;
		addButton.current?.focus();
	}, [dialog]);

	const allowlist = query.data;
	const canChange = allowlist !== undefined && canChangeAllowlist(allowlist);
	const canAdd = allowlist !== undefined && canAddToAllowlist(allowlist);

	const handleRefresh = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'allowlist_refreshed', input: readInputKind(event) });
		void query.refetch();
	};
	const handleRetry = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'platform_retried', input: readInputKind(event) });
		void query.refetch();
	};
	const handleAdd = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'allowlist_add_opened', input: readInputKind(event) });
		setDialog({ kind: 'add' });
	};
	const handleEdit = (entry: AllowlistEntry, input: InputKind): void => {
		analytics.track({ name: 'allowlist_edit_opened', input });
		setDialog({ kind: 'edit', entry });
	};
	const handleRemove = (entry: AllowlistEntry, input: InputKind): void => {
		analytics.track({ name: 'allowlist_removal_opened', input });
		setDialog({ kind: 'remove', entry });
	};
	const handleCloseDialog = (): void => {
		setDialog(null);
	};
	const handleChanged = (change: ChangeOutcome): void => {
		focusAddOnClose.current = change.kind === 'added' || change.kind === 'removed';
		setOutcome(change);
		setDialog(null);
	};
	const handleCloseOutcome = (input: InputKind): void => {
		analytics.track({ name: 'allowlist_outcome_closed', input });
		setOutcome(null);
	};

	return (
		<>
			<div className="u-flex u-flex-items-center u-flex-justify-between u-flex-wrap u-mb-1">
				<Typography component="h1" variant="h4" data-testid="allowlist-title">
					{t('allowlist.title')}
				</Typography>
				<div>
					<Button
						variant="outlined"
						className="u-mr-1"
						startIcon={<Icon icon={Refresh} aria-hidden="true" />}
						data-testid="allowlist-refresh"
						onClick={handleRefresh}
					>
						{t('allowlist.refresh')}
					</Button>
					<Button
						ref={addButton}
						variant="contained"
						startIcon={<Icon icon={PersonAdd} aria-hidden="true" />}
						disabled={!canAdd}
						data-testid="allowlist-add"
						onClick={handleAdd}
					>
						{t('allowlist.add')}
					</Button>
				</div>
			</div>
			<Typography className="u-mb-1">{t('allowlist.intro')}</Typography>
			{outcome === null ? null : <OutcomeNotice outcome={outcome} onClose={handleCloseOutcome} />}
			{allowlist === undefined ? null : <AllowlistNotices allowlist={allowlist} />}
			<AllowlistList
				allowlist={allowlist}
				isError={query.isError}
				canChange={canChange}
				onRetry={handleRetry}
				onEdit={handleEdit}
				onRemove={handleRemove}
			/>
			{dialog?.kind === 'add' && allowlist !== undefined ? (
				<AddPersonDialog
					organizationId={organization.id}
					tenants={allowlist.tenants}
					onClose={handleCloseDialog}
					onAdded={handleChanged}
				/>
			) : null}
			{dialog?.kind === 'edit' && allowlist !== undefined ? (
				<EditEntryDialog
					key={dialog.entry.matrixUserId}
					organizationId={organization.id}
					entry={dialog.entry}
					tenants={allowlist.tenants}
					onClose={handleCloseDialog}
					onChanged={handleChanged}
				/>
			) : null}
			{dialog?.kind === 'remove' ? (
				<RemoveEntryDialog
					key={dialog.entry.matrixUserId}
					organizationId={organization.id}
					entry={dialog.entry}
					onClose={handleCloseDialog}
					onRemoved={handleChanged}
				/>
			) : null}
		</>
	);
}
