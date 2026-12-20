import { CacheProvider } from '@emotion/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { Suspense, type ReactElement, type ReactNode } from 'react';

import { I18n } from 'twake-i18n';

import type { Analytics } from '@/application/analytics/ports';
import type { UseCases } from '@/application/use-cases/use-cases';
import { makeEmotionCache } from '@/app/emotion-cache';
import { ThemeProvider } from '@/ds/ThemeProvider/ThemeProvider';
import { AnalyticsProvider } from '@/ui/analytics-context';
import { DICTIONARIES, type Language } from '@/ui/i18n/messages';
import { SigningInScreen } from '@/ui/screens/SigningInScreen';
import { UseCasesProvider } from '@/ui/use-cases-context';

const emotionCache = makeEmotionCache();

export interface AppProvidersProps {
	readonly language: Language;
	readonly queryClient: QueryClient;
	readonly useCases: UseCases;
	readonly analytics: Analytics;
	readonly children: ReactNode;
}

// Everything the screens read from the page around them: the theme, the language, the server state,
// the use cases and the analytics. The sign-in suspends the console until it knows how it ended.
export function AppProviders({
	language,
	queryClient,
	useCases,
	analytics,
	children
}: AppProvidersProps): ReactElement {
	return (
		<CacheProvider value={emotionCache}>
			<ThemeProvider>
				<I18n
					lang={language}
					polyglot={undefined}
					context={undefined}
					defaultLang="en"
					dictRequire={(lang: Language) => DICTIONARIES[lang]}
				>
					<QueryClientProvider client={queryClient}>
						<AnalyticsProvider analytics={analytics}>
							<UseCasesProvider useCases={useCases}>
								<Suspense fallback={<SigningInScreen />}>{children}</Suspense>
							</UseCasesProvider>
						</AnalyticsProvider>
					</QueryClientProvider>
				</I18n>
			</ThemeProvider>
		</CacheProvider>
	);
}
