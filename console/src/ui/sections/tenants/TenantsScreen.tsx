import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';

import { Icon, Refresh } from '@linagora/twake-icons';
import { Alert, Button, Grid, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { computeOrganizationTitle, type Tenant } from '@/domain/organization';
import {
	canChangeTenants,
	computeBridgeStatus,
	type ConnectionRole,
	type DisconnectedTenant
} from '@/domain/tenants';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { useLoadedOrganization, useOrganizationId } from '@/ui/organization/queries';
import { SectionLoading } from '@/ui/screens/SectionLoading';
import { BridgeStatusNotice } from '@/ui/sections/tenants/BridgeStatusNotice';
import { ConnectedTenants } from '@/ui/sections/tenants/ConnectedTenants';
import { ConnectPanel } from '@/ui/sections/tenants/ConnectPanel';
import {
	CorrectTenantDialog,
	type SavedCorrection
} from '@/ui/sections/tenants/CorrectTenantDialog';
import { DisconnectTenantDialog } from '@/ui/sections/tenants/DisconnectTenantDialog';
import { PendingConnections } from '@/ui/sections/tenants/PendingConnections';
import { useTenants } from '@/ui/sections/tenants/queries';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

interface Disconnection {
	readonly tenant: Tenant;
	readonly role: ConnectionRole;
}

// The Microsoft tenants of the organization's bridge: the ones connected, which a person corrects
// by hand or disconnects, and the connection URLs that connect others, which they ask for and
// revoke. The screen reads the platform again by itself while the bridge starts or a tenant admin may
// use a URL.
export function TenantsScreen(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const labels = useTenantsLabels();
	const organizationId = useOrganizationId();
	const organization = useLoadedOrganization();
	const query = useTenants(organizationId);
	const [correcting, setCorrecting] = useState<Tenant | null>(null);
	const [disconnecting, setDisconnecting] = useState<Disconnection | null>(null);
	const [feedback, setFeedback] = useState<string | null>(null);
	const feedbackElement = useRef<HTMLDivElement>(null);
	// A disconnection takes away the button that opened its dialog: the focus goes to what it did.
	const focusFeedback = useRef(false);
	const title = computeOrganizationTitle(organization);
	useDocumentTitle(t('tenants.page', { name: title }));
	usePageView('tenants');

	useEffect(() => {
		if (feedback !== null && focusFeedback.current) {
			focusFeedback.current = false;
			feedbackElement.current?.focus();
		}
	}, [feedback]);

	const handleRefresh = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'tenants_refreshed', input: readInputKind(event) });
		void query.refetch();
	};
	const handleCorrect = (tenant: Tenant, input: InputKind): void => {
		analytics.track({ name: 'tenant_correction_opened', input });
		setCorrecting(tenant);
	};
	const handleDisconnect = (tenant: Tenant, role: ConnectionRole, input: InputKind): void => {
		analytics.track({ name: 'tenant_disconnection_opened', role, input });
		setDisconnecting({ tenant, role });
	};
	const handleCorrectionClosed = (saved: SavedCorrection | null): void => {
		if (saved !== null) {
			setFeedback(
				t('tenants.correct.done', { name: saved.name, progress: labels.progress(saved.progress) })
			);
		}
		setCorrecting(null);
	};
	const handleDisconnectionClosed = (disconnected: DisconnectedTenant | null): void => {
		if (disconnecting !== null && disconnected !== null) {
			focusFeedback.current = true;
			setFeedback(
				t(
					disconnecting.role === 'home'
						? 'tenants.disconnect.doneHome'
						: 'tenants.disconnect.donePartner',
					{
						name: disconnecting.tenant.name,
						progress: labels.progress(disconnected.progress),
						stays: labels.staying(disconnected.staysInTenant)
					}
				).trim()
			);
		}
		setDisconnecting(null);
	};

	return (
		<>
			<div className="u-flex u-flex-items-center u-flex-justify-between u-flex-wrap u-mb-1">
				<Typography component="h1" variant="h4" data-testid="tenants-title">
					{t('tenants.title')}
				</Typography>
				<Button
					variant="outlined"
					startIcon={<Icon icon={Refresh} aria-hidden="true" />}
					data-testid="tenants-refresh"
					onClick={handleRefresh}
				>
					{t('tenants.refresh')}
				</Button>
			</div>
			<Typography className="u-mb-1">{t('tenants.intro')}</Typography>
			<div
				ref={feedbackElement}
				role="status"
				tabIndex={-1}
				aria-label={t('tenants.feedbackLabel')}
				data-testid="tenants-feedback"
			>
				{feedback === null ? null : (
					<Alert severity="success" role="presentation" className="u-mb-1">
						{feedback}
					</Alert>
				)}
			</div>
			{query.isPending ? <SectionLoading /> : null}
			{query.isError ? (
				<Alert
					severity="error"
					data-testid="tenants-error"
					action={
						<Button color="inherit" size="small" onClick={handleRefresh}>
							{t('common.retry')}
						</Button>
					}
				>
					{t('tenants.platform')}
				</Alert>
			) : null}
			{query.data === undefined ? null : (
				<>
					<BridgeStatusNotice overview={query.data} />
					<Grid container spacing={3}>
						<Grid size={12}>
							<ConnectedTenants
								overview={query.data}
								canChange={canChangeTenants(computeBridgeStatus(query.data))}
								onCorrect={handleCorrect}
								onDisconnect={handleDisconnect}
							/>
						</Grid>
						<Grid size={12}>
							<ConnectPanel overview={query.data} />
						</Grid>
						<Grid size={12}>
							<PendingConnections connections={query.data.connections} />
						</Grid>
					</Grid>
				</>
			)}
			{correcting === null ? null : (
				<CorrectTenantDialog
					key={correcting.id}
					tenant={correcting}
					onClose={handleCorrectionClosed}
				/>
			)}
			{disconnecting === null ? null : (
				<DisconnectTenantDialog
					key={disconnecting.tenant.id}
					tenant={disconnecting.tenant}
					tenantRole={disconnecting.role}
					onClose={handleDisconnectionClosed}
				/>
			)}
		</>
	);
}
