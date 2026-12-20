import type { AnalyticsEvent, ViewName } from './events';

// Product analytics. Tracking never blocks, delays or breaks an action: an adapter that fails keeps
// it to itself.
export interface Analytics {
	track(event: AnalyticsEvent): void;
	page(view: ViewName): void;
	// With an id that is no name and no address. The SSO's subject is the person's address here, so
	// that an adapter that sends one makes an id of it first, and nothing calls this until one does.
	identify(userId: string): void;
	reset(): void;
}
