import type { Analytics } from '@/application/analytics/ports';

// What the console runs on while no PostHog key is set: it sends nothing, and keeps nothing.
export const silentAnalytics: Analytics = {
	track: () => undefined,
	page: () => undefined,
	identify: () => undefined,
	reset: () => undefined
};
