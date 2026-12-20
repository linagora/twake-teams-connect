import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import type { Organization } from '@/domain/organization';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useMessages } from '@/ui/i18n/use-messages';
import { useStepLabels } from '@/ui/i18n/use-step-labels';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';

export interface BridgeCellProps {
	readonly organization: Organization;
}

// Where the organization's bridge stands: its state, and the step it failed at.
export function BridgeCell({ organization }: BridgeCellProps): ReactElement {
	const { t } = useMessages();
	const labels = useOrganizationLabels();
	const steps = useStepLabels();
	const { bridge } = organization;
	if (bridge === null) {
		return (
			<Typography variant="body3" color="textSecondary">
				{t('organizations.bridge.none')}
			</Typography>
		);
	}
	const label = labels.bridge(bridge);
	return (
		<>
			<StatusChip label={label.text} tone={label.tone} />
			{bridge.failedStep === null ? null : (
				<Typography variant="body3" color="error">
					{steps.failedAt(bridge.failedStep)}
				</Typography>
			)}
		</>
	);
}
