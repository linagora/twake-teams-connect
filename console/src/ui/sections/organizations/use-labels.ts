import {
	findBridgeState,
	findDeploymentStatus,
	type Bridge,
	type BridgeState,
	type Deployment,
	type DeploymentStatus
} from '@/domain/organization';
import type { StatusTone } from '@/ds/StatusChip/StatusChip';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';

// How a state is worded and what its chip's tone says: the tone only backs the words up, which
// carry the state alone for the people who do not see it.
export interface Label {
	readonly text: string;
	readonly tone: StatusTone;
}

const DEPLOYMENT_LABELS: Readonly<Record<DeploymentStatus, { key: MessageKey; tone: StatusTone }>> =
	{
		queued: { key: 'organizations.deployment.queued', tone: 'neutral' },
		provisioning: { key: 'organizations.deployment.provisioning', tone: 'warning' },
		deploying: { key: 'organizations.deployment.deploying', tone: 'warning' },
		verifying: { key: 'organizations.deployment.verifying', tone: 'warning' },
		succeeded: { key: 'organizations.deployment.succeeded', tone: 'success' },
		updating: { key: 'organizations.deployment.updating', tone: 'warning' },
		failed: { key: 'organizations.deployment.failed', tone: 'error' },
		deleting: { key: 'organizations.deployment.deleting', tone: 'neutral' },
		deleted: { key: 'organizations.deployment.deleted', tone: 'neutral' }
	};

const BRIDGE_LABELS: Readonly<Record<BridgeState, { key: MessageKey; tone: StatusTone }>> = {
	creating: { key: 'organizations.bridge.creating', tone: 'warning' },
	'waiting for its home tenant': { key: 'organizations.bridge.waiting', tone: 'warning' },
	running: { key: 'organizations.bridge.running', tone: 'success' },
	failing: { key: 'organizations.bridge.failing', tone: 'error' },
	deleting: { key: 'organizations.bridge.deleting', tone: 'neutral' },
	deleted: { key: 'organizations.bridge.deleted', tone: 'neutral' }
};

// The steps the platform names a failure by, which the console words as a person reads them.
const STEP_LABELS: Readonly<Record<string, MessageKey>> = {
	homeserver: 'organizations.steps.homeserver',
	'control plane': 'organizations.steps.controlPlane',
	database: 'organizations.steps.database',
	registrations: 'organizations.steps.registrations',
	start: 'organizations.steps.start',
	links: 'organizations.steps.links',
	restart: 'organizations.steps.restart'
};

export interface OrganizationLabels {
	readonly deployment: (deployment: Deployment) => Label;
	readonly bridge: (bridge: Pick<Bridge, 'state'>) => Label;
	// The step as a person reads it: a step this build does not know is shown as the platform names it.
	readonly step: (step: string) => string;
}

export function useOrganizationLabels(): OrganizationLabels {
	const { t } = useMessages();
	return {
		deployment: (deployment) => {
			const status = findDeploymentStatus(deployment);
			if (status === null) {
				return {
					text: t('organizations.deployment.other', { status: deployment.status ?? '' }),
					tone: 'neutral'
				};
			}
			const { key, tone } = DEPLOYMENT_LABELS[status];
			return { text: t(key), tone };
		},
		bridge: (bridge) => {
			const state = findBridgeState(bridge);
			if (state === null) {
				return { text: t('organizations.bridge.other', { state: bridge.state }), tone: 'neutral' };
			}
			const { key, tone } = BRIDGE_LABELS[state];
			return { text: t(key), tone };
		},
		step: (step) => {
			const key = STEP_LABELS[step];
			return key === undefined ? step : t(key);
		}
	};
}
