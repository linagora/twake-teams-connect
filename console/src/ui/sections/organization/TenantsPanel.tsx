import type { ReactElement } from 'react';

import { List } from '@linagora/twake-mui';

import type { OrganizationTenants, Tenant } from '@/domain/organization';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { Panel } from '@/ds/Panel/Panel';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useMessages } from '@/ui/i18n/use-messages';
import { DomainList } from '@/ui/sections/organization/DomainList';

export interface TenantsPanelProps {
	readonly tenants: OrganizationTenants;
}

interface TenantRowProps {
	readonly tenant: Tenant;
	readonly kind: 'home' | 'partner';
}

function TenantRow({ tenant, kind }: TenantRowProps): ReactElement {
	const { t } = useMessages();
	return (
		<DetailRow
			title={tenant.name}
			details={
				<>
					{t('organization.tenants.domains')} <DomainList domains={tenant.emailDomains} />
				</>
			}
			aside={
				<StatusChip
					tone="neutral"
					label={
						kind === 'home' ? t('organization.tenants.home') : t('organization.tenants.partner')
					}
				/>
			}
			data-testid={`tenant-${tenant.id}`}
		/>
	);
}

// The Microsoft tenants the organization's bridge holds: the home tenant, where its people have
// their accounts, and the partner tenants, where its partners have theirs.
export function TenantsPanel({ tenants }: TenantsPanelProps): ReactElement {
	const { t } = useMessages();
	return (
		<Panel
			title={t('organization.tenants.title')}
			headingId="organization-tenants-title"
			description={t('organization.tenants.description')}
			data-testid="organization-tenants"
		>
			<List disablePadding aria-labelledby="organization-tenants-title">
				{tenants.home === null ? (
					<DetailRow
						title={t('organization.tenants.noHome')}
						details={t('organization.tenants.noHomeHint')}
						data-testid="tenants-no-home"
					/>
				) : (
					<TenantRow tenant={tenants.home} kind="home" />
				)}
				{tenants.partners.map((partner) => (
					<TenantRow key={partner.id} tenant={partner} kind="partner" />
				))}
				{tenants.partners.length === 0 ? (
					<DetailRow
						title={t('organization.tenants.noPartners')}
						data-testid="tenants-no-partners"
					/>
				) : null}
			</List>
		</Panel>
	);
}
