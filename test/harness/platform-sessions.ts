import { Browser, makeBoxesSubmissionUrl, readBoxesForm, type Page } from './browser.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './connections.js';
import type { FakeMicrosoft } from './fake-microsoft.js';
import type { RunningPlatform } from './platform.js';
import { waitUntil } from './wait.js';

// The URL whose session a tenant admin goes through: the connection URL of a partner or of a home tenant,
// with the people it gives access to, if it names any, or the update URL of a tenant that a session set up;
// or the URL that they hold already, as the one that the page of an incomplete setup gave them.
export type SessionAsk =
	| {
			readonly role: 'partner' | 'home';
			readonly people?: readonly { readonly matrixUserId: string; readonly email?: string }[];
	  }
	| { readonly tenantId: string }
	| { readonly url: string };

// How the tenant admin starts the session from the page of its URL: through the link, which an update URL
// whose page has no box shows, or through the form of its boxes, with the boxes named ticked, as a browser
// sends it.
export interface SessionStart {
	readonly ticked?: readonly string[];
}

// What a session of a tenant admin holds up to the redirect that follows its sign-in: the page of its URL,
// what answered the start (the platform's redirect, or the page that holds it where a form started the
// session), the browser that holds the leg's cookie, and the platform's answer to Microsoft's callback.
export interface BegunSession {
	readonly before: Page;
	readonly started: Page;
	readonly owner: Browser;
	readonly answered: Page;
}

// The start of a session of a tenant admin, as far as the redirect to the page that follows it. Every
// token that Microsoft issued, and the URL's own, join the canaries.
export async function beginTenantSession(
	platform: RunningPlatform,
	microsoft: FakeMicrosoft,
	bridgeId: string,
	admin: string,
	ask: SessionAsk,
	start: SessionStart = {}
): Promise<BegunSession> {
	let url: string;
	if ('url' in ask) {
		url = ask.url;
	} else {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, ask);
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		url = (asked.body as { url: string }).url;
	}
	platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
	const owner = new Browser();
	const before = await owner.visit(url);
	const started =
		start.ticked === undefined
			? await owner.visit(`${url}/setup`)
			: await owner.submit(
					makeBoxesSubmissionUrl(readBoxesForm(before.html, new URL(url)), start.ticked)
				);
	if (started.location === null) {
		throw new Error(`No redirect, but ${String(started.status)}: ${started.html.slice(0, 300)}`);
	}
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
	return { before, started, owner, answered };
}

// A session of a tenant admin on the platform, as the admin goes through it: the URL they ask for, the
// onboarding app's page where they sign in and accept, and the page that follows the setup until it
// ends, which it gives with the page of the URL.
export async function walkTenantSession(
	platform: RunningPlatform,
	microsoft: FakeMicrosoft,
	bridgeId: string,
	admin: string,
	ask: SessionAsk,
	start: SessionStart = {}
): Promise<{ readonly before: Page; readonly page: Page }> {
	const { before, owner, answered } = await beginTenantSession(
		platform,
		microsoft,
		bridgeId,
		admin,
		ask,
		start
	);
	return { before, page: await followSetupPage(answered, owner) };
}

// The same session, for a test that reads neither page.
export async function runTenantSession(
	platform: RunningPlatform,
	microsoft: FakeMicrosoft,
	bridgeId: string,
	admin: string,
	ask: SessionAsk,
	start: SessionStart = {}
): Promise<void> {
	await walkTenantSession(platform, microsoft, bridgeId, admin, ask, start);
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
