import type { Person } from '@/domain/person';

// A call to the platform that did not give its answer: its HTTP status, or null when the platform
// could not be reached.
export class ConsoleApiError extends Error {
	readonly status: number | null;

	constructor(status: number | null, options?: ErrorOptions) {
		super(
			status === null ? 'The platform did not answer' : `The platform answered ${String(status)}`,
			options
		);
		this.name = 'ConsoleApiError';
		this.status = status;
	}

	// The platform does not take the person's access token: their session ended, or it was never
	// one the platform accepts.
	isRefusal(): boolean {
		return this.status === 401;
	}
}

// The platform's console API (src/platform/console/session-routes.ts), which the person's access
// token opens. Each call fails with a ConsoleApiError.
export interface ConsoleApi {
	fetchPerson(): Promise<Person>;
	// Ends the person's access token at the platform, whatever the SSO does of the session next.
	endSession(): Promise<void>;
}
