import type { ReactElement } from 'react';

import type { InputKind } from '@/application/analytics/events';
import { useMessages } from '@/ui/i18n/use-messages';
import { NoticeScreen } from '@/ui/screens/NoticeScreen';

export interface PlatformUnavailableScreenProps {
	readonly onRetry: (input: InputKind) => void;
}

// The platform does not answer, or answers something the console does not understand.
export function PlatformUnavailableScreen({
	onRetry
}: PlatformUnavailableScreenProps): ReactElement {
	const { t } = useMessages();
	return (
		<NoticeScreen
			view="unavailable"
			windowTitle={t('unavailable.page')}
			title={t('unavailable.title')}
			message={t('unavailable.message')}
			actionLabel={t('common.retry')}
			onAction={onRetry}
			titleTestId="unavailable-title"
			actionTestId="retry-person"
		/>
	);
}
