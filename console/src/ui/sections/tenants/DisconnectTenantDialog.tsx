import { useId, type MouseEvent, type ReactElement } from 'react';

import { Alert, Button, CircularProgress, StandardDialog, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { Tenant } from '@/domain/organization';
import type { ConnectionRole, DisconnectedTenant } from '@/domain/tenants';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationId } from '@/ui/organization/queries';
import { useDisconnectTenant } from '@/ui/sections/tenants/queries';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface DisconnectTenantDialogProps {
	readonly tenant: Tenant;
	// What the tenant is in the bridge, which the warning depends on: a partner tenant's links end,
	// and every link ends with the home tenant, whose bridge then waits.
	readonly tenantRole: ConnectionRole;
	// Called as the person leaves the dialog: with what the bridge does next, and what stays in the tenant,
	// once the platform saved the change, or with null when they leave without one.
	readonly onClose: (disconnected: DisconnectedTenant | null) => void;
}

// What the platform answered to a disconnection that it did not save, in codes.
type Refusal =
	| { readonly kind: 'refused'; readonly reason: 'not found' | 'not running' }
	| { readonly kind: 'failed'; readonly step: string };

// The warning that comes before a disconnection, which ends links and cannot be undone, and the
// means to confirm it or to leave.
export function DisconnectTenantDialog({
	tenant,
	tenantRole,
	onClose
}: DisconnectTenantDialogProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const analytics = useAnalytics();
	const organizationId = useOrganizationId();
	const disconnect = useDisconnectTenant(organizationId);
	const introId = useId();
	const isPending = disconnect.isPending;
	const answered = disconnect.data;
	const unsaved: Refusal | null =
		answered === undefined || answered.kind === 'saved' || answered.kind === 'invalid'
			? null
			: answered;

	const leave = (input: InputKind): void => {
		// The platform's answer to a disconnection under way is what the person is here to read.
		if (isPending) return;
		analytics.track({ name: 'tenant_disconnection_cancelled', input });
		onClose(null);
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleCancel = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};
	const handleConfirm = (event: MouseEvent<HTMLButtonElement>): void => {
		disconnect.mutate(
			{ organizationId, tenantId: tenant.id, role: tenantRole, input: readInputKind(event) },
			{
				onSuccess: (change) => {
					if (change.kind === 'saved') {
						onClose({ progress: change.progress, staysInTenant: change.staysInTenant });
					}
				}
			}
		);
	};

	return (
		<StandardDialog
			open
			size="medium"
			aria-describedby={introId}
			onClose={handleDismiss}
			title={t(
				tenantRole === 'home' ? 'tenants.disconnect.titleHome' : 'tenants.disconnect.titlePartner'
			)}
			content={
				<>
					<div id={introId}>
						<Typography variant="subtitle2" data-testid="disconnect-tenant-tenant">
							{tenant.name}
						</Typography>
						<Typography data-testid="disconnect-tenant-warning">
							{t(
								tenantRole === 'home'
									? 'tenants.disconnect.warningHome'
									: 'tenants.disconnect.warningPartner'
							)}
						</Typography>
					</div>
					<div role="status" data-testid="disconnect-tenant-progress">
						{isPending ? (
							<div className="u-flex u-flex-items-center u-mt-1">
								<CircularProgress size={20} className="u-mr-1" />
								<Typography>
									{t(
										tenantRole === 'home'
											? 'tenants.disconnect.progressHome'
											: 'tenants.disconnect.progress'
									)}
								</Typography>
							</div>
						) : null}
					</div>
					{unsaved === null ? null : (
						<Alert severity="warning" className="u-mt-1" data-testid="disconnect-tenant-refused">
							{unsaved.kind === 'failed'
								? t('tenants.disconnect.failed', { step: labels.step(unsaved.step) })
								: t(
										unsaved.reason === 'not found'
											? 'tenants.disconnect.refused.notFound'
											: 'tenants.disconnect.refused.notRunning'
									)}
						</Alert>
					)}
					{disconnect.isError ? (
						<Alert severity="error" className="u-mt-1" data-testid="disconnect-tenant-failed">
							{t('tenants.platformChange')}
						</Alert>
					) : null}
				</>
			}
			actions={
				<>
					<Button
						variant="outlined"
						data-testid="disconnect-tenant-cancel"
						disabled={isPending}
						onClick={handleCancel}
					>
						{t('tenants.disconnect.cancel')}
					</Button>
					<Button
						variant="contained"
						color="error"
						data-testid="disconnect-tenant-confirm"
						disabled={isPending}
						onClick={handleConfirm}
					>
						{t('tenants.disconnect.confirm')}
					</Button>
				</>
			}
		/>
	);
}
