import type { ReactElement } from 'react';

import { CircularProgress, Typography } from '@linagora/twake-mui';

export interface SavingStatusProps {
	// The platform works on the change: it answers once the bridge runs with it.
	readonly isPending: boolean;
	// What the dialog says meanwhile.
	readonly text: string;
	readonly testId: string;
}

// What a dialog says while the platform applies a change, which takes the seconds that the bridge
// needs to start again. The region is in the page before it has anything to say, so that what comes
// into it is announced.
export function SavingStatus({ isPending, text, testId }: SavingStatusProps): ReactElement {
	return (
		<div role="status" data-testid={testId}>
			{isPending ? (
				<div className="u-flex u-flex-items-center u-mt-1">
					<CircularProgress size={20} className="u-mr-1" aria-hidden="true" />
					<Typography>{text}</Typography>
				</div>
			) : null}
		</div>
	);
}
