import { useEffect } from 'react';

import type { ViewName } from '@/application/analytics/events';
import { useAnalytics } from '@/ui/analytics-context';

// Reports a view as it opens, by the name of its route and never by its address.
export function usePageView(view: ViewName): void {
	const analytics = useAnalytics();
	useEffect(() => {
		analytics.page(view);
	}, [analytics, view]);
}
