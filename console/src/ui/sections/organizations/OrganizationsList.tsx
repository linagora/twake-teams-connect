import type { ReactElement } from 'react';

import { Alert, AlertTitle, Button, CircularProgress, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { ConsoleApiError } from '@/application/ports/console-api';
import { sortByTrouble, type Organization } from '@/domain/organization';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { OrganizationsTable } from '@/ui/sections/organizations/OrganizationsTable';

export interface OrganizationsListProps {
	// The organizations as the platform lists them, which the table shows once there are some.
	readonly organizations: readonly Organization[] | undefined;
	// What the platform answered to the list, when it did not.
	readonly error: Error | null;
	readonly onRetry: (input: InputKind) => void;
	readonly onCreate: (organization: Organization, input: InputKind) => void;
	readonly registerRow: (organizationId: string, row: HTMLTableRowElement | null) => void;
}

// The list as far as it is known: while it loads, why it could not be read, that it is empty, or
// the organizations, those in trouble first.
export function OrganizationsList({
	organizations,
	error,
	onRetry,
	onCreate,
	registerRow
}: OrganizationsListProps): ReactElement {
	const { t } = useMessages();
	if (error !== null) {
		return (
			<Alert
				severity="error"
				data-testid="organizations-error"
				action={
					<Button
						color="inherit"
						size="small"
						onClick={(event) => {
							onRetry(readInputKind(event));
						}}
					>
						{t('common.retry')}
					</Button>
				}
			>
				{error instanceof ConsoleApiError && error.isControlPlaneUnavailable() ? (
					<>
						<AlertTitle>{t('organizations.unavailableTitle')}</AlertTitle>
						{t('organizations.unavailableMessage')}
					</>
				) : (
					t('organizations.platformMessage')
				)}
			</Alert>
		);
	}
	if (organizations === undefined) {
		return (
			<div className="u-flex u-flex-items-center" role="status" data-testid="organizations-loading">
				<CircularProgress size={20} className="u-mr-1" />
				<Typography>{t('organizations.loading')}</Typography>
			</div>
		);
	}
	if (organizations.length === 0) {
		return <Typography data-testid="organizations-empty">{t('organizations.empty')}</Typography>;
	}
	return (
		<OrganizationsTable
			organizations={sortByTrouble(organizations)}
			onCreate={onCreate}
			registerRow={registerRow}
		/>
	);
}
