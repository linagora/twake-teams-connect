import { useRef, useState, type MouseEvent, type ReactElement } from 'react';

import { Icon, Plus } from '@linagora/twake-icons';
import { Alert, Button, CircularProgress, Typography } from '@linagora/twake-mui';

import type { ConnectionAsk } from '@/application/ports/console-api';
import {
	canAskConnection,
	canAskHomeConnection,
	computeBridgeStatus,
	type ConnectionRole,
	type GivenConnection,
	type TenantsOverview
} from '@/domain/tenants';
import { Panel } from '@/ds/Panel/Panel';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationId } from '@/ui/organization/queries';
import { GivenConnectionBox } from '@/ui/sections/tenants/GivenConnectionBox';
import { useAskConnection } from '@/ui/sections/tenants/queries';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface ConnectPanelProps {
	readonly overview: TenantsOverview;
}

// Where an organization admin asks for a connection URL, for the home tenant while the bridge has
// none and for a partner tenant, and gets it to send to the tenant admin.
export function ConnectPanel({ overview }: ConnectPanelProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const organizationId = useOrganizationId();
	const ask = useAskConnection(organizationId);
	// The URL last given: the platform gives each once, so that it stays here until it is hidden.
	const [given, setGiven] = useState<GivenConnection | null>(null);
	const [refusal, setRefusal] = useState<Extract<ConnectionAsk, { kind: 'refused' }> | null>(null);
	const canAsk = canAskConnection(computeBridgeStatus(overview));
	const canAskHome = canAskHomeConnection(overview);
	const homeButton = useRef<HTMLButtonElement>(null);
	const partnerButton = useRef<HTMLButtonElement>(null);

	const handleAsk =
		(role: ConnectionRole) =>
		(event: MouseEvent<HTMLButtonElement>): void => {
			setRefusal(null);
			ask.mutate(
				{ organizationId, role, input: readInputKind(event) },
				{
					onSuccess: (asked) => {
						if (asked.kind === 'asked') setGiven(asked.connection);
						else setRefusal(asked);
					}
				}
			);
		};
	// The box goes with the button that hides it: the focus goes back to the button that asked for the
	// URL, or to the one that is left when the home tenant's is gone.
	const handleHide = (): void => {
		const button = given?.role === 'home' ? homeButton.current : partnerButton.current;
		(button ?? partnerButton.current)?.focus();
		setGiven(null);
	};
	return (
		<Panel
			title={t('tenants.connect.title')}
			headingId="connect-tenant-title"
			description={t('tenants.connect.description')}
			data-testid="connect-tenant"
		>
			<div className="u-p-1-half">
				<div className="u-flex u-flex-wrap">
					{canAskHome ? (
						<Button
							ref={homeButton}
							variant="contained"
							className="u-mr-1 u-mb-half"
							startIcon={<Icon icon={Plus} aria-hidden="true" />}
							disabled={ask.isPending}
							data-testid="ask-connection-home"
							onClick={handleAsk('home')}
						>
							{t('tenants.connect.askHome')}
						</Button>
					) : null}
					<Button
						ref={partnerButton}
						variant={canAskHome ? 'outlined' : 'contained'}
						className="u-mr-1 u-mb-half"
						startIcon={<Icon icon={Plus} aria-hidden="true" />}
						disabled={ask.isPending || !canAsk}
						data-testid="ask-connection-partner"
						onClick={handleAsk('partner')}
					>
						{t('tenants.connect.askPartner')}
					</Button>
				</div>
				{overview.tenants.home !== null ? (
					<Typography variant="body2" color="text.secondary" data-testid="connect-home-connected">
						{t('tenants.connect.homeConnected')}
					</Typography>
				) : null}
				{canAsk ? null : (
					<Typography variant="body2" color="text.secondary" data-testid="connect-unavailable">
						{t('tenants.connect.unavailable')}
					</Typography>
				)}
				<div role="status" data-testid="connect-progress">
					{ask.isPending ? (
						<div className="u-flex u-flex-items-center u-mt-1">
							<CircularProgress size={20} className="u-mr-1" />
							<Typography>{t('tenants.connect.progress')}</Typography>
						</div>
					) : null}
				</div>
				{refusal === null ? null : (
					<Alert severity="warning" className="u-mt-1" data-testid="connect-refused">
						{labels.askRefusal(refusal.reason)}
					</Alert>
				)}
				{ask.isError ? (
					<Alert severity="error" className="u-mt-1" data-testid="connect-failed">
						{t('tenants.platformChange')}
					</Alert>
				) : null}
				{given === null ? null : (
					<GivenConnectionBox key={given.id} connection={given} onHide={handleHide} />
				)}
			</div>
		</Panel>
	);
}
