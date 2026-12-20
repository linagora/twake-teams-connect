import type { ReactElement } from 'react';

import type { InputKind } from '@/application/analytics/events';
import { useMessages } from '@/ui/i18n/use-messages';
import { NoticeScreen } from '@/ui/screens/NoticeScreen';

export interface SignInFailedScreenProps {
	readonly onRetry: (input: InputKind) => void;
}

// The SSO refused the sign-in, or did not answer: the person can start again.
export function SignInFailedScreen({ onRetry }: SignInFailedScreenProps): ReactElement {
	const { t } = useMessages();
	return (
		<NoticeScreen
			view="sign_in_failed"
			windowTitle={t('signIn.failedPage')}
			title={t('signIn.failedTitle')}
			message={t('signIn.failedMessage')}
			actionLabel={t('common.retry')}
			onAction={onRetry}
			titleTestId="sign-in-failed-title"
			actionTestId="retry-sign-in"
		/>
	);
}
