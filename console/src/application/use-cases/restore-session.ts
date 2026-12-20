import type { AuthSession, SessionRestoration } from '@/application/ports/auth-session';

export function restoreSession(session: AuthSession): Promise<SessionRestoration> {
	return session.restore();
}
