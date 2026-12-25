import type { MouseEvent, ReactElement } from 'react';

import { Icon, Pen, Unlink } from '@linagora/twake-icons';
import { Button } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { Tenant } from '@/domain/organization';
import type { ConnectionRole } from '@/domain/tenants';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { DomainList } from '@/ui/sections/organization/DomainList';
import { TodoSteps } from '@/ui/sections/tenants/TodoSteps';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface TenantRowProps {
	readonly tenant: Tenant;
	// What the tenant is in the bridge.
	readonly tenantRole: ConnectionRole;
	readonly appId: string;
	// Whether the platform takes a change of the tenants now.
	readonly canChange: boolean;
	readonly onCorrect: (tenant: Tenant, input: InputKind) => void;
	readonly onDisconnect: (tenant: Tenant, role: ConnectionRole, input: InputKind) => void;
}

// A connected tenant, with the means to correct it and to disconnect it, and what is left to do in
// it.
export function TenantRow({
	tenant,
	tenantRole,
	appId,
	canChange,
	onCorrect,
	onDisconnect
}: TenantRowProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const handleCorrect = (event: MouseEvent<HTMLButtonElement>): void => {
		onCorrect(tenant, readInputKind(event));
	};
	const handleDisconnect = (event: MouseEvent<HTMLButtonElement>): void => {
		onDisconnect(tenant, tenantRole, readInputKind(event));
	};
	return (
		<DetailRow
			title={tenant.name}
			details={
				<>
					{t('organization.tenants.domains')} <DomainList domains={tenant.emailDomains} />
					{tenant.optionalConsents === undefined ? null : (
						<span className="u-db" data-testid={`connected-tenant-${tenant.id}-optional-consents`}>
							{labels.optionalConsents(tenant.optionalConsents)}
						</span>
					)}
				</>
			}
			aside={
				<>
					<StatusChip tone="neutral" label={labels.role(tenantRole)} />
					<Button
						size="small"
						variant="outlined"
						startIcon={<Icon icon={Pen} aria-hidden="true" />}
						aria-label={t('tenants.connected.correctFor', { name: tenant.name })}
						disabled={!canChange}
						data-testid={`connected-tenant-${tenant.id}-correct`}
						onClick={handleCorrect}
					>
						{t('tenants.connected.correct')}
					</Button>
					<Button
						size="small"
						variant="outlined"
						color="error"
						startIcon={<Icon icon={Unlink} aria-hidden="true" />}
						aria-label={t('tenants.connected.disconnectFor', { name: tenant.name })}
						disabled={!canChange}
						data-testid={`connected-tenant-${tenant.id}-disconnect`}
						onClick={handleDisconnect}
					>
						{t('tenants.connected.disconnect')}
					</Button>
				</>
			}
			footer={
				<TodoSteps
					tenantRole={tenantRole}
					appId={appId}
					data-testid={`connected-tenant-${tenant.id}-todo`}
				/>
			}
			data-testid={`connected-tenant-${tenant.id}`}
		/>
	);
}
