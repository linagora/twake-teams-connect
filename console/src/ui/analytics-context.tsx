import { createContext, useContext, type ReactElement, type ReactNode } from 'react';

import type { Analytics } from '@/application/analytics/ports';

const AnalyticsContext = createContext<Analytics | null>(null);

export interface AnalyticsProviderProps {
	readonly analytics: Analytics;
	readonly children: ReactNode;
}

export function AnalyticsProvider({ analytics, children }: AnalyticsProviderProps): ReactElement {
	return <AnalyticsContext.Provider value={analytics}>{children}</AnalyticsContext.Provider>;
}

export function useAnalytics(): Analytics {
	const analytics = useContext(AnalyticsContext);
	if (analytics === null) throw new Error('No analytics: render inside an AnalyticsProvider');
	return analytics;
}
