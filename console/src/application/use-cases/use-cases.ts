import type { InputKind } from '@/application/analytics/events';
import type { SessionRestoration } from '@/application/ports/auth-session';
import type { Person } from '@/domain/person';

// What the screens ask of the console, once the composition root has bound each use case to its
// adapters.
export interface UseCases {
	restoreSession(): Promise<SessionRestoration>;
	fetchPerson(): Promise<Person>;
	signOut(input: InputKind): Promise<void>;
	retrySignIn(input: InputKind): Promise<SessionRestoration>;
	// Calls back when the session ends in another tab; the result stops it.
	watchSessionEnd(callback: () => void): () => void;
}
