import { useRef, useState, type MouseEvent, type ReactElement } from 'react';

import { Cross, Icon } from '@linagora/twake-icons';
import { Alert, Button, TableCell, TableRow, Typography } from '@linagora/twake-mui';

import type { ConnectionRevocation } from '@/application/ports/console-api';
import type { PendingConnection } from '@/domain/tenants';
import { DataTable } from '@/ds/DataTable/DataTable';
import { Panel } from '@/ds/Panel/Panel';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDateTimeFormat } from '@/ui/i18n/use-date-time-format';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationId } from '@/ui/organization/queries';
import { useRevokeConnection } from '@/ui/sections/tenants/queries';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface PendingConnectionsProps {
	readonly connections: readonly PendingConnection[];
}

// What a revocation came to, which the person is told next to the list.
type Revocation = Extract<ConnectionRevocation, { kind: 'revoked' | 'refused' }> | 'unanswered';

// The connection URLs that no tenant admin used yet, each with why the last attempt through it
// failed, if one did, and the means to revoke it, as one given to the wrong person must be.
export function PendingConnections({ connections }: PendingConnectionsProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const formatDate = useDateTimeFormat({ timeZone: 'UTC' });
	const organizationId = useOrganizationId();
	const revoke = useRevokeConnection(organizationId);
	const [revocation, setRevocation] = useState<Revocation | null>(null);
	const statusElement = useRef<HTMLDivElement>(null);

	// The row of a revoked URL goes from the list, with the button that was pressed: the focus goes to
	// what the revocation did.
	const handleRevoke =
		(connection: PendingConnection) =>
		(event: MouseEvent<HTMLButtonElement>): void => {
			setRevocation(null);
			revoke.mutate(
				{ organizationId, connectionId: connection.id, input: readInputKind(event) },
				{
					onSuccess: (revoked) => {
						setRevocation(revoked);
						statusElement.current?.focus();
					},
					onError: () => {
						setRevocation('unanswered');
						statusElement.current?.focus();
					}
				}
			);
		};
	return (
		<Panel
			title={t('tenants.pending.title')}
			headingId="pending-connections-title"
			description={t('tenants.pending.description')}
			data-testid="pending-connections"
		>
			<div
				ref={statusElement}
				role="status"
				tabIndex={-1}
				aria-label={t('tenants.pending.statusLabel')}
				data-testid="pending-revocation"
			>
				{revocation === null ? null : (
					<Alert
						severity={
							revocation === 'unanswered' || revocation.kind === 'refused' ? 'warning' : 'success'
						}
						role="presentation"
						className="u-m-1"
					>
						{revocation === 'unanswered'
							? t('tenants.platformChange')
							: revocation.kind === 'revoked'
								? t('tenants.pending.revoked')
								: labels.revocationRefusal(revocation.reason)}
					</Alert>
				)}
			</div>
			{connections.length === 0 ? (
				<Typography className="u-p-1-half" data-testid="pending-connections-empty">
					{t('tenants.pending.empty')}
				</Typography>
			) : (
				<DataTable
					label={t('tenants.pending.tableLabel')}
					headings={[
						t('tenants.pending.columns.role'),
						t('tenants.pending.columns.asked'),
						t('tenants.pending.columns.expires'),
						t('tenants.pending.columns.attempt'),
						t('tenants.pending.columns.action')
					]}
					hasActionsColumn
					data-testid="pending-connections-table"
				>
					{connections.map((connection) => (
						<TableRow key={connection.id} data-testid={`pending-${connection.id}`}>
							<TableCell component="th" scope="row">
								{labels.role(connection.role)}
							</TableCell>
							<TableCell data-testid={`pending-${connection.id}-asked`}>
								{formatDate(connection.createdAt)}
							</TableCell>
							<TableCell data-testid={`pending-${connection.id}-expires`}>
								{formatDate(connection.expiresAt)}
							</TableCell>
							<TableCell data-testid={`pending-${connection.id}-attempt`}>
								{connection.failure === null ? (
									<Typography variant="body3" color="textSecondary">
										{t('tenants.pending.noAttempt')}
									</Typography>
								) : (
									<>
										<Typography
											variant="body3"
											component="div"
											data-testid={`pending-${connection.id}-failure`}
										>
											{labels.failure(connection.failure)}
										</Typography>
										<Typography variant="body3" component="div" color="textSecondary">
											{formatDate(connection.failure.at)}
										</Typography>
									</>
								)}
							</TableCell>
							<TableCell>
								<Button
									size="small"
									variant="outlined"
									startIcon={<Icon icon={Cross} aria-hidden="true" />}
									aria-label={t('tenants.pending.revokeFor', {
										role: labels.role(connection.role),
										date: formatDate(connection.createdAt)
									})}
									disabled={revoke.isPending}
									data-testid={`pending-${connection.id}-revoke`}
									onClick={handleRevoke(connection)}
								>
									{t('tenants.pending.revoke')}
								</Button>
							</TableCell>
						</TableRow>
					))}
				</DataTable>
			)}
		</Panel>
	);
}
