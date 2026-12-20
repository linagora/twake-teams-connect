import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { AuthSession, SessionRestoration } from '@/application/ports/auth-session';

export interface RetrySignInDeps {
	readonly session: AuthSession;
	readonly analytics: Analytics;
}

// Starts a sign-in again after one that failed: the browser goes back to the SSO.
export function retrySignIn(
	{ session, analytics }: RetrySignInDeps,
	input: InputKind
): Promise<SessionRestoration> {
	analytics.track({ name: 'sign_in_retried', input });
	return session.restore();
}
