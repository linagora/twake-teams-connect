import type { ReactElement } from 'react';

import { Grid, Typography } from '@linagora/twake-mui';

import { computeOrganizationTitle } from '@/domain/organization';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { useLoadedOrganization } from '@/ui/organization/queries';
import { AdminsPanel } from '@/ui/sections/organization/AdminsPanel';
import { BridgePanel } from '@/ui/sections/organization/BridgePanel';
import { TenantsPanel } from '@/ui/sections/organization/TenantsPanel';

// The organization, read-only: its bridge's state, its Microsoft tenants and its admins. The
// sections that change it join its sidebar group.
export function OrganizationScreen(): ReactElement {
	const { t } = useMessages();
	const organization = useLoadedOrganization();
	const title = computeOrganizationTitle(organization);
	useDocumentTitle(t('organization.page', { name: title }));
	usePageView('organization');
	return (
		<>
			<div className="u-mb-1-half">
				<Typography component="h1" variant="h4" data-testid="organization-title">
					{title}
				</Typography>
				{organization.domain === null || organization.domain === title ? null : (
					<Typography color="text.secondary" data-testid="organization-domain">
						{t('organization.domain', { domain: organization.domain })}
					</Typography>
				)}
				<Typography className="u-mt-1">{t('organization.intro')}</Typography>
			</div>
			<Grid container spacing={3}>
				<Grid size={{ xs: 12, lg: 6 }}>
					<BridgePanel bridge={organization.bridge} />
				</Grid>
				<Grid size={{ xs: 12, lg: 6 }}>
					<TenantsPanel tenants={organization.tenants} />
				</Grid>
				<Grid size={12}>
					<AdminsPanel admins={organization.admins} />
				</Grid>
			</Grid>
		</>
	);
}
