import type { ReactElement } from 'react';

import type { InputKind } from '@/application/analytics/events';
import { useMessages } from '@/ui/i18n/use-messages';
import { NoticeScreen } from '@/ui/screens/NoticeScreen';

export interface SessionEndedScreenProps {
	readonly onSignInAgain: (input: InputKind) => void;
}

// The platform does not take the person's access token: their session ended, as when they signed
// out of Twake elsewhere, or the platform refuses what the SSO gives. The console offers to sign in
// again rather than does so by itself, which would not end if the platform kept refusing.
export function SessionEndedScreen({ onSignInAgain }: SessionEndedScreenProps): ReactElement {
	const { t } = useMessages();
	return (
		<NoticeScreen
			view="session_ended"
			windowTitle={t('sessionEnded.page')}
			title={t('sessionEnded.title')}
			message={t('sessionEnded.message')}
			actionLabel={t('sessionEnded.signInAgain')}
			onAction={onSignInAgain}
			titleTestId="session-ended-title"
			actionTestId="sign-in-again"
		/>
	);
}
