import type { MouseEvent, ReactElement } from 'react';

import { Alert, Button, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useNumberFormat } from '@/ui/i18n/use-number-format';

// Where the older records stand: the platform has some, they are on their way, or the last ask for
// them did not end.
export interface OlderRecordsState {
	readonly isAvailable: boolean;
	readonly isLoading: boolean;
	readonly hasFailed: boolean;
}

export interface OlderRecordsProps {
	// How many records the table shows.
	readonly shown: number;
	readonly older: OlderRecordsState;
	readonly onAsk: (input: InputKind) => void;
}

// Under the table: how many records it shows, and the way to the older ones, or that there are
// none. The count is a status, which a screen reader reads again as the older records come.
export function OlderRecords({ shown, older, onAsk }: OlderRecordsProps): ReactElement {
	const { t } = useMessages();
	const formatNumber = useNumberFormat();
	const handleAsk = (event: MouseEvent<HTMLButtonElement>): void => {
		onAsk(readInputKind(event));
	};
	return (
		<div className="u-mt-1">
			<Typography variant="body3" color="textSecondary" role="status" data-testid="trace-shown">
				{t('trace.older.shown', { count: formatNumber(shown) })}
			</Typography>
			{older.hasFailed ? (
				<Alert severity="error" className="u-mt-1" data-testid="trace-older-failed">
					{t('trace.older.failed')}
				</Alert>
			) : null}
			{older.isAvailable ? (
				<Button
					variant="outlined"
					className="u-mt-1"
					disabled={older.isLoading}
					data-testid="trace-older"
					onClick={handleAsk}
				>
					{t(older.isLoading ? 'trace.older.loading' : 'trace.older.button')}
				</Button>
			) : (
				<Typography className="u-mt-1" data-testid="trace-end">
					{t('trace.older.end')}
				</Typography>
			)}
		</div>
	);
}
