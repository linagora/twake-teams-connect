import type { ReactElement, SyntheticEvent } from 'react';

import { Alert } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { readDismissalKind } from '@/ui/hooks/input-kind';
import type { MessageKey } from '@/ui/i18n/messages';
import { useDateFormats } from '@/ui/i18n/use-date-format';
import { useMessages } from '@/ui/i18n/use-messages';
import type { ChangeOutcome } from '@/ui/sections/allowlist/outcome';

export interface OutcomeNoticeProps {
	readonly outcome: ChangeOutcome;
	// Called as the person closes the notice, with how they did.
	readonly onClose: (input: InputKind) => void;
}

const OUTCOME_KEYS: Readonly<Record<ChangeOutcome['kind'], MessageKey>> = {
	added: 'allowlist.outcome.added',
	changed: 'allowlist.outcome.changed',
	removed: 'allowlist.outcome.removed',
	unchanged: 'allowlist.outcome.unchanged'
};

// What the screen tells once the bridge runs with a change of the allowlist, and when it did: the
// platform answers only then, so that the time is when the bridge applied the change.
export function OutcomeNotice({ outcome, onClose }: OutcomeNoticeProps): ReactElement {
	const { t } = useMessages();
	const { formatTime } = useDateFormats();
	const handleClose = (event: SyntheticEvent): void => {
		onClose(readDismissalKind(event, undefined));
	};
	return (
		<Alert
			severity="success"
			role="status"
			className="u-mb-1"
			closeText={t('allowlist.outcome.close')}
			onClose={handleClose}
			data-testid="allowlist-outcome"
		>
			{t(OUTCOME_KEYS[outcome.kind], {
				name: outcome.name,
				time: outcome.appliedAt === null ? '' : formatTime(outcome.appliedAt)
			})}
		</Alert>
	);
}
