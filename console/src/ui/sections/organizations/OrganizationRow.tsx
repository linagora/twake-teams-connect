import type { ReactElement } from 'react';

import { Icon, Plus } from '@linagora/twake-icons';
import { Button, TableCell, TableRow, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import {
	computeOrganizationName,
	isBridgeCreatable,
	isCreationResumed,
	type Organization
} from '@/domain/organization';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useNumberFormat } from '@/ui/i18n/use-number-format';
import { BridgeCell } from '@/ui/sections/organizations/BridgeCell';
import { DeploymentCell } from '@/ui/sections/organizations/DeploymentCell';

export interface OrganizationRowProps {
	readonly organization: Organization;
	readonly onCreate: (organization: Organization, input: InputKind) => void;
	// Hands the row's element to the screen, which takes the focus there once an action of the row
	// has gone.
	readonly registerRow: (organizationId: string, row: HTMLTableRowElement | null) => void;
}

// One organization of the list: its domain, its deployment, its bridge with its exits in a row and
// its links, and the action its bridge asks for, if any.
export function OrganizationRow({
	organization,
	onCreate,
	registerRow
}: OrganizationRowProps): ReactElement {
	const { t } = useMessages();
	const formatNumber = useNumberFormat();
	const name = computeOrganizationName(organization);
	const isResumed = isCreationResumed(organization);
	const { bridge } = organization;
	return (
		<TableRow
			hover
			tabIndex={-1}
			data-testid={`organization-${organization.id}`}
			ref={(row: HTMLTableRowElement | null) => {
				registerRow(organization.id, row);
				return () => {
					registerRow(organization.id, null);
				};
			}}
		>
			<TableCell component="th" scope="row">
				<Typography component="div" variant="subtitle2">
					{name}
				</Typography>
				<Typography component="div" variant="body3" color="textSecondary">
					{organization.id}
				</Typography>
			</TableCell>
			<TableCell data-testid={`organization-${organization.id}-deployment`}>
				<DeploymentCell organization={organization} />
			</TableCell>
			<TableCell data-testid={`organization-${organization.id}-bridge`}>
				<BridgeCell organization={organization} />
			</TableCell>
			<TableCell data-testid={`organization-${organization.id}-exits`}>
				{bridge === null ? null : formatNumber(bridge.exitsInRow)}
			</TableCell>
			<TableCell data-testid={`organization-${organization.id}-links`}>
				{bridge === null
					? null
					: bridge.links === null
						? t('organizations.unknown')
						: formatNumber(bridge.links)}
			</TableCell>
			<TableCell>
				{isBridgeCreatable(organization) ? (
					<Button
						size="small"
						variant="outlined"
						startIcon={<Icon icon={Plus} aria-hidden="true" />}
						aria-label={t(
							isResumed ? 'organizations.create.buttonAgainFor' : 'organizations.create.buttonFor',
							{ domain: name }
						)}
						data-testid={`create-bridge-${organization.id}`}
						onClick={(event) => {
							onCreate(organization, readInputKind(event));
						}}
					>
						{t(isResumed ? 'organizations.create.buttonAgain' : 'organizations.create.button')}
					</Button>
				) : null}
			</TableCell>
		</TableRow>
	);
}
