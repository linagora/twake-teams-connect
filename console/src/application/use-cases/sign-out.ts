import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { AuthSession } from '@/application/ports/auth-session';
import type { ConsoleApi } from '@/application/ports/console-api';

export interface SignOutDeps {
	readonly api: ConsoleApi;
	readonly session: AuthSession;
	readonly analytics: Analytics;
}

// Ends the access token at the platform first, so that it ends whatever the SSO does of the session
// next, then the session at the SSO, which sends the browser back to the console. A platform or an
// SSO that cannot be reached does not keep the person from signing out of the other, and this never
// fails: the person is signed out here, in every tab, whatever the answers.
export async function signOut(
	{ api, session, analytics }: SignOutDeps,
	input: InputKind
): Promise<void> {
	analytics.track({ name: 'sign_out_clicked', input });
	try {
		await api.endSession();
	} catch {
		analytics.track({ name: 'sign_out_failed', code: 'platform' });
	}
	analytics.reset();
	try {
		await session.signOut();
	} catch {
		analytics.track({ name: 'sign_out_failed', code: 'sso' });
	}
}
