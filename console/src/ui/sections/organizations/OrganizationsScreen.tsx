import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type MouseEvent,
	type ReactElement
} from 'react';

import { Icon, Refresh } from '@linagora/twake-icons';
import { Button, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { Organization } from '@/domain/organization';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { CreateBridgeDialog } from '@/ui/sections/organizations/CreateBridgeDialog';
import { OrganizationsList } from '@/ui/sections/organizations/OrganizationsList';
import { useOrganizations } from '@/ui/sections/organizations/queries';

// The organizations the chat control plane deploys, each with its bridge, and the creation of the
// bridge of one that has none.
export function OrganizationsScreen(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const query = useOrganizations();
	// The organization whose bridge the platform admin is creating: the dialog is open for it.
	const [creating, setCreating] = useState<Organization | null>(null);
	const rows = useRef(new Map<string, HTMLTableRowElement>());
	// The row to take the focus to once the dialog is gone, when the action that opened it went with
	// the creation.
	const rowToFocus = useRef<string | null>(null);
	useDocumentTitle(t('organizations.page'));
	usePageView('organizations');

	const registerRow = useCallback((organizationId: string, row: HTMLTableRowElement | null) => {
		if (row === null) rows.current.delete(organizationId);
		else rows.current.set(organizationId, row);
	}, []);

	useEffect(() => {
		if (creating !== null || rowToFocus.current === null) return;
		rows.current.get(rowToFocus.current)?.focus();
		rowToFocus.current = null;
	}, [creating]);

	const refresh = (input: InputKind): void => {
		analytics.track({ name: 'organizations_refreshed', input });
		void query.refetch();
	};
	const handleRefresh = (event: MouseEvent<HTMLButtonElement>): void => {
		refresh(readInputKind(event));
	};
	const handleCreate = (organization: Organization, input: InputKind): void => {
		analytics.track({ name: 'bridge_creation_opened', input });
		setCreating(organization);
	};
	const handleClose = (answered: boolean): void => {
		if (answered && creating !== null) rowToFocus.current = creating.id;
		setCreating(null);
	};

	return (
		<>
			<div className="u-flex u-flex-items-center u-flex-justify-between u-flex-wrap u-mb-1">
				<Typography component="h1" variant="h4" data-testid="organizations-title">
					{t('organizations.title')}
				</Typography>
				<Button
					variant="outlined"
					startIcon={<Icon icon={Refresh} aria-hidden="true" />}
					data-testid="organizations-refresh"
					onClick={handleRefresh}
				>
					{t('organizations.refresh')}
				</Button>
			</div>
			<Typography className="u-mb-1">{t('organizations.intro')}</Typography>
			<OrganizationsList
				organizations={query.data}
				error={query.error}
				onRetry={refresh}
				onCreate={handleCreate}
				registerRow={registerRow}
			/>
			{creating === null ? null : (
				<CreateBridgeDialog key={creating.id} organization={creating} onClose={handleClose} />
			)}
		</>
	);
}
