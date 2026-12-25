import { Browser } from './browser.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './connections.js';
import type { FakeMicrosoft } from './fake-microsoft.js';
import type { RunningPlatform } from './platform.js';
import { waitUntil } from './wait.js';

// What a tenant admin asks the platform for: the connection URL of a partner tenant, or the update
// URL of a tenant that a session set up.
export type SessionAsk = { readonly role: 'partner' } | { readonly tenantId: string };

// A session of a tenant admin on the platform, as the admin goes through it: the URL they ask for, the
// onboarding app's page where they sign in and accept, and the page that follows the setup until it
// ends. Every token that Microsoft issued, and the URL's own, join the canaries.
export async function runTenantSession(
	platform: RunningPlatform,
	microsoft: FakeMicrosoft,
	bridgeId: string,
	admin: string,
	ask: SessionAsk
): Promise<void> {
	const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, ask);
	if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
	const { url } = asked.body as { url: string };
	platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
	const owner = new Browser();
	const started = await owner.visit(`${url}/setup`);
	if (started.location === null) throw new Error(`No redirect, but ${String(started.status)}`);
	const callback = await answerOnboardingApp(started.location, admin, 'accept', owner);
	const answered = await followToPlatform(callback, {}, owner);
	for (const token of await microsoft.control.listIssuedTokens()) {
		platform.logGuard.addCanary(token);
	}
	if (answered.status !== 303) {
		const said = answered.html
			.replaceAll(/<[^>]+>/g, ' ')
			.replaceAll(/\s+/g, ' ')
			.trim();
		throw new Error(`The session did not start: ${String(answered.status)} ${said.slice(0, 300)}`);
	}
	await followSetupPage(answered, owner);
}

// The starts that the platform made of a bridge because a session made an account ready (#386).
export function countReadinessRestarts(platform: RunningPlatform): number {
	return platform
		.findLogLines('bridge restarted with its new settings')
		.filter((line) => line['change'] === 'readiness').length;
}

// The sessions whose end decided about the bridge: one restart, or none needed. The decision comes
// after the page that says the setup ended, which `runTenantSession` waits for.
export function countSessionDecisions(platform: RunningPlatform): number {
	return (
		countReadinessRestarts(platform) +
		platform.findLogLines('bridge kept as it is after the session: no account made ready').length
	);
}

export function waitForReadinessRestarts(platform: RunningPlatform, count: number): Promise<void> {
	return waitUntil(
		async () => countReadinessRestarts(platform) === count,
		`the platform to have started the bridge again ${String(count)} times for readiness`
	);
}

export function waitForSessionDecisions(platform: RunningPlatform, count: number): Promise<void> {
	return waitUntil(
		async () => countSessionDecisions(platform) >= count,
		'the platform to decide about the bridge'
	);
}
