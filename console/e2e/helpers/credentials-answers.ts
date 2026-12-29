import type { Page } from '@playwright/test';

// What a journey changes of the platform's answer to the read of the certificates, in the browser:
// the stack's app has a client secret, and no certificate to tell of. The platform's black-box test
// pins the answer itself (test/credential-ends.test.ts).

const CREDENTIALS_READ = /\/console\/api\/credentials$/;

export interface CredentialAnswer {
	readonly credential: 'bridge_certificate' | 'onboarding_certificate';
	readonly endsAt: string;
	readonly state: 'valid' | 'ending' | 'ended';
}

export async function answerCredentials(
	page: Page,
	credentials: readonly CredentialAnswer[]
): Promise<void> {
	await page.route(CREDENTIALS_READ, (route) => route.fulfill({ json: { credentials } }));
}

export async function failCredentials(page: Page): Promise<void> {
	await page.route(CREDENTIALS_READ, (route) => route.fulfill({ status: 500, json: {} }));
}
