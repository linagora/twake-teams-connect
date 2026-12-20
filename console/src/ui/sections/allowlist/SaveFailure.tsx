import type { ReactElement } from 'react';

import { Alert, AlertTitle, Typography } from '@linagora/twake-mui';

import { isChangeDone, type AllowlistChange } from '@/domain/allowlist';
import { useFocusOnMount } from '@/ui/hooks/use-focus-on-mount';
import { useMessages } from '@/ui/i18n/use-messages';
import { useAllowlistLabels } from '@/ui/sections/allowlist/use-labels';

export interface SaveFailureProps {
	// What the platform answered to the change, when it did.
	readonly change: AllowlistChange | null;
	// The platform did not answer, or answered what the console cannot read.
	readonly isError: boolean;
}

// Why a change of an entry did not end in the bridge running with it, above the form that is to be
// corrected or the question that is to be asked again: each reason in the language of the person, the
// bridge's refusal included, and none in the platform's English. It takes the focus as it appears:
// the button that asked is disabled while the platform works, and the focus it had goes with it.
export function SaveFailure({ change, isError }: SaveFailureProps): ReactElement | null {
	const { t } = useMessages();
	const labels = useAllowlistLabels();
	const focusOnMount = useFocusOnMount();
	if (isError) {
		return (
			<Alert
				ref={focusOnMount}
				tabIndex={-1}
				severity="error"
				className="u-mt-1"
				data-testid="allowlist-failure"
			>
				{t('allowlist.failure.platform')}
			</Alert>
		);
	}
	if (change === null || isChangeDone(change)) return null;
	const { title, reasons } = labels.failure(change);
	return (
		<Alert
			ref={focusOnMount}
			tabIndex={-1}
			severity={change.kind === 'failed' ? 'warning' : 'error'}
			className="u-mt-1"
			data-testid="allowlist-failure"
		>
			{title === null ? null : <AlertTitle>{title}</AlertTitle>}
			{reasons.map((reason) => (
				<Typography key={reason}>{reason}</Typography>
			))}
		</Alert>
	);
}
