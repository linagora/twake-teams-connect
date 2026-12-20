import type { ReactElement } from 'react';

import { Paper, Typography } from '@linagora/twake-mui';

import { computeBridgeStatus, type TenantsOverview } from '@/domain/tenants';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useMessages } from '@/ui/i18n/use-messages';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface BridgeStatusNoticeProps {
	readonly overview: TenantsOverview;
}

// Where the organization's bridge stands, which the tenants decide: it waits for its home tenant,
// starts once it has one, and runs. The section reads it again by itself while it starts.
export function BridgeStatusNotice({ overview }: BridgeStatusNoticeProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const words = labels.status(computeBridgeStatus(overview), overview.bridge);
	return (
		<Paper variant="outlined" className="u-p-1-half u-mb-1-half" data-testid="tenants-status">
			<div className="u-flex u-flex-items-center u-flex-wrap">
				<Typography component="p" variant="subtitle2" className="u-mr-1">
					{t('tenants.status.label')}
				</Typography>
				<StatusChip
					label={words.chip.text}
					tone={words.chip.tone}
					data-testid="tenants-status-label"
				/>
			</div>
			<Typography className="u-mt-half" role="status" data-testid="tenants-status-description">
				{words.description}
			</Typography>
		</Paper>
	);
}
