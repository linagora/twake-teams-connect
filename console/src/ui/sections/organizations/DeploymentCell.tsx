import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import type { Organization } from '@/domain/organization';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';

export interface DeploymentCellProps {
	readonly organization: Organization;
}

// What the control plane says of the organization's deployment, in words and in color, the step it
// is at while it is not deployed, and whether the organization is suspended.
export function DeploymentCell({ organization }: DeploymentCellProps): ReactElement {
	const { t } = useMessages();
	const labels = useOrganizationLabels();
	const { deployment } = organization;
	if (deployment === null) {
		return (
			<Typography variant="body3" color="textSecondary">
				{t('organizations.notDeployed')}
			</Typography>
		);
	}
	const label = labels.deployment(deployment);
	return (
		<>
			<div className="u-flex u-flex-wrap">
				<StatusChip label={label.text} tone={label.tone} className="u-mr-half u-mb-half" />
				{deployment.suspended ? (
					<StatusChip
						label={t('organizations.deployment.suspended')}
						tone="warning"
						className="u-mr-half u-mb-half"
					/>
				) : null}
			</div>
			{deployment.status !== 'succeeded' && deployment.step !== null ? (
				<Typography variant="body3" color="textSecondary">
					{t('organizations.deployment.step', { step: deployment.step })}
				</Typography>
			) : null}
		</>
	);
}
