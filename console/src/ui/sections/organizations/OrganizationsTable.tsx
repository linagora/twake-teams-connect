import type { ReactElement } from 'react';

import type { InputKind } from '@/application/analytics/events';
import type { Organization } from '@/domain/organization';
import { DataTable } from '@/ds/DataTable/DataTable';
import { useMessages } from '@/ui/i18n/use-messages';
import { OrganizationRow } from '@/ui/sections/organizations/OrganizationRow';

export interface OrganizationsTableProps {
	readonly organizations: readonly Organization[];
	readonly onCreate: (organization: Organization, input: InputKind) => void;
	readonly registerRow: (organizationId: string, row: HTMLTableRowElement | null) => void;
}

export function OrganizationsTable({
	organizations,
	onCreate,
	registerRow
}: OrganizationsTableProps): ReactElement {
	const { t } = useMessages();
	return (
		<DataTable
			label={t('organizations.tableLabel')}
			headings={[
				t('organizations.columns.organization'),
				t('organizations.columns.deployment'),
				t('organizations.columns.bridge'),
				t('organizations.columns.exits'),
				t('organizations.columns.links'),
				t('organizations.columns.action')
			]}
			hasActionsColumn
			data-testid="organizations-table"
		>
			{organizations.map((organization) => (
				<OrganizationRow
					key={organization.id}
					organization={organization}
					onCreate={onCreate}
					registerRow={registerRow}
				/>
			))}
		</DataTable>
	);
}
