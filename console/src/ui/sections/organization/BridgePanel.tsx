import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import { findBridgeState, type Bridge } from '@/domain/organization';
import { Panel } from '@/ds/Panel/Panel';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useMessages } from '@/ui/i18n/use-messages';
import { BRIDGE_STATE_DESCRIPTIONS } from '@/ui/sections/organization/bridge-state';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';

export interface BridgePanelProps {
	// Null for an organization without a bridge.
	readonly bridge: Pick<Bridge, 'state'> | null;
}

function BridgeState({ bridge }: { readonly bridge: Pick<Bridge, 'state'> }): ReactElement {
	const { t } = useMessages();
	const labels = useOrganizationLabels();
	const label = labels.bridge(bridge);
	const state = findBridgeState(bridge);
	const description = state === null ? undefined : BRIDGE_STATE_DESCRIPTIONS[state];
	return (
		<>
			<Typography variant="caption" color="text.secondary" component="p">
				{t('organization.bridge.stateLabel')}
			</Typography>
			<StatusChip label={label.text} tone={label.tone} data-testid="bridge-state" />
			{description === undefined ? null : (
				<Typography className="u-mt-1">{t(description)}</Typography>
			)}
		</>
	);
}

// The state of the organization's bridge between Twake Chat and Microsoft Teams.
export function BridgePanel({ bridge }: BridgePanelProps): ReactElement {
	const { t } = useMessages();
	return (
		<Panel
			title={t('organization.bridge.title')}
			headingId="organization-bridge-title"
			description={t('organization.bridge.description')}
			data-testid="organization-bridge"
		>
			<div className="u-p-1-half">
				{bridge === null ? (
					<Typography data-testid="bridge-none">{t('organization.bridge.none')}</Typography>
				) : (
					<BridgeState bridge={bridge} />
				)}
			</div>
		</Panel>
	);
}
