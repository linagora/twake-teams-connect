import type { MouseEvent, ReactElement } from 'react';

import { Alert, Button } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';

export interface TraceErrorProps {
	readonly onRetry: (input: InputKind) => void;
}

// The platform did not give the trace, or gave what the console cannot read.
export function TraceError({ onRetry }: TraceErrorProps): ReactElement {
	const { t } = useMessages();
	const handleRetry = (event: MouseEvent<HTMLButtonElement>): void => {
		onRetry(readInputKind(event));
	};
	return (
		<Alert
			severity="error"
			className="u-mb-1"
			data-testid="trace-error"
			action={
				<Button color="inherit" size="small" onClick={handleRetry}>
					{t('common.retry')}
				</Button>
			}
		>
			{t('trace.platformMessage')}
		</Alert>
	);
}
