import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';

// The steps the platform names a failure by, which the console words as a person reads them.
const STEP_KEYS: Readonly<Record<string, MessageKey>> = {
	homeserver: 'steps.homeserver',
	'control plane': 'steps.controlPlane',
	database: 'steps.database',
	registrations: 'steps.registrations',
	start: 'steps.start',
	links: 'steps.links',
	restart: 'steps.restart'
};

export interface StepLabels {
	// Where a failure stopped, as a bridge's state, a creation's answer and a trace's record say it. A
	// step this build does not know is shown as the platform names it.
	readonly failedAt: (step: string) => string;
}

export function useStepLabels(): StepLabels {
	const { t } = useMessages();
	return {
		failedAt: (step) => {
			const key = STEP_KEYS[step];
			return t('steps.failedAt', { step: key === undefined ? step : t(key) });
		}
	};
}
