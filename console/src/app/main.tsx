import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { silentAnalytics } from '@/adapters/analytics/silent-analytics';
import { makeConsoleApi } from '@/adapters/http/console-api';
import { makeTwakeOidcSession } from '@/adapters/oidc/twake-oidc-session';
import { AppProviders } from '@/app/providers';
import { makeQueryClient } from '@/app/query-client';
import { makeUseCases } from '@/app/use-cases';
import { Console } from '@/ui/Console';
import { detectLanguage } from '@/ui/i18n/messages';

import '@linagora/twake-css/dist/utils.css';
import '@/app/twake-icons.css';

// Where the platform serves the console, and its API beside it (src/platform/console/paths.ts).
const CONSOLE_PATH = '/console';
const API_URL = `${CONSOLE_PATH}/api`;

const language = detectLanguage(navigator.languages);
document.documentElement.lang = language;

const useCases = makeUseCases({
	session: makeTwakeOidcSession(window, API_URL, CONSOLE_PATH),
	api: makeConsoleApi(API_URL),
	analytics: silentAnalytics
});
// The sign-in starts before the first render, once: it spends the SSO's answer, which a second
// attempt, as StrictMode's, would find gone.
const restoration = useCases.restoreSession();

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no root element');
createRoot(root).render(
	<StrictMode>
		<AppProviders
			language={language}
			queryClient={makeQueryClient()}
			useCases={useCases}
			analytics={silentAnalytics}
		>
			<Console restoration={restoration} basename={CONSOLE_PATH} />
		</AppProviders>
	</StrictMode>
);
