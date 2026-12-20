import type { ReactElement } from 'react';

import { List, Typography } from '@linagora/twake-mui';

import type { TenantsOverview } from '@/domain/tenants';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { Panel } from '@/ds/Panel/Panel';
import { useMessages } from '@/ui/i18n/use-messages';
import { TenantRow, type TenantRowProps } from '@/ui/sections/tenants/TenantRow';

export interface ConnectedTenantsProps {
	readonly overview: TenantsOverview;
	// Whether the platform takes a change of the tenants now.
	readonly canChange: boolean;
	readonly onCorrect: TenantRowProps['onCorrect'];
	readonly onDisconnect: TenantRowProps['onDisconnect'];
}

// The Microsoft tenants the organization's bridge holds, which a person corrects by hand or
// disconnects, each with what is left to do in it.
export function ConnectedTenants({
	overview,
	canChange,
	onCorrect,
	onDisconnect
}: ConnectedTenantsProps): ReactElement {
	const { t } = useMessages();
	const { tenants, appId } = overview;
	return (
		<Panel
			title={t('tenants.connected.title')}
			headingId="connected-tenants-title"
			description={t('tenants.connected.description')}
			data-testid="connected-tenants"
		>
			{canChange ? null : (
				<Typography
					variant="body2"
					color="text.secondary"
					className="u-p-1-half"
					data-testid="connected-tenants-locked"
				>
					{t('tenants.connected.locked')}
				</Typography>
			)}
			<List disablePadding aria-labelledby="connected-tenants-title">
				{tenants.home === null ? (
					<DetailRow
						title={t('organization.tenants.noHome')}
						details={t('organization.tenants.noHomeHint')}
						data-testid="connected-tenants-no-home"
					/>
				) : (
					<TenantRow
						tenant={tenants.home}
						tenantRole="home"
						appId={appId}
						canChange={canChange}
						onCorrect={onCorrect}
						onDisconnect={onDisconnect}
					/>
				)}
				{tenants.partners.map((partner) => (
					<TenantRow
						key={partner.id}
						tenant={partner}
						tenantRole="partner"
						appId={appId}
						canChange={canChange}
						onCorrect={onCorrect}
						onDisconnect={onDisconnect}
					/>
				))}
				{tenants.partners.length === 0 ? (
					<DetailRow
						title={t('organization.tenants.noPartners')}
						data-testid="connected-tenants-no-partners"
					/>
				) : null}
			</List>
		</Panel>
	);
}
