import type { AuthSession } from '@/application/ports/auth-session';

// Tells when the person's session ends in another tab of the console, which stops listening with
// the function it gives.
export function watchSessionEnd(session: AuthSession, callback: () => void): () => void {
	return session.onEndedElsewhere(callback);
}
