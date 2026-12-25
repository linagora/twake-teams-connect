import { Browser, makeSubmissionUrl, readForm, type Page } from './browser.js';
import { waitForValue } from './wait.js';

// A tenant admin's browser, which follows a connection URL by hand through the platform and
// Microsoft's pages, so that each step's answer can be checked.

// The browser that the suites share. It keeps the cookie that the platform sets for each leg, so
// that Microsoft's answer goes back to the browser that started the leg. A test of an answer that
// reaches another browser makes its own, and gives it to the steps below.
export const tenantAdminBrowser = new Browser();

// A visit by the shared browser, for a test that follows a page by hand.
export function visitAsTenantAdmin(
	url: string | URL,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	return tenantAdminBrowser.visit(url, headers);
}

// How long a setup of the platform may take, from the page that follows a session to the page that
// says it ended.
const SETUP_TIMEOUT_MS = 180_000;

// The page that follows a session: the platform answers the sign-in with a redirect to it, and the
// page refreshes itself while the setup runs. This reads it as a browser does, again and again, until
// it says that the setup ended. An answer that is no redirect, as the way by hand's, is the page.
export async function followSetupPage(
	answer: Page,
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	const address = answer.location;
	if (answer.status !== 303 || address === null) return answer;
	return waitForValue(
		async () => {
			const page = await browser.visit(address);
			return page.html.includes('http-equiv="refresh"') ? null : page;
		},
		'the setup to end',
		{ timeoutMs: SETUP_TIMEOUT_MS }
	);
}

// The page Microsoft's admin consent shows, once the button of the connection URL's page sent the
// browser there: the platform's answer, which redirects to it.
export async function startConsent(
	connectionUrl: string,
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	return browser.visit(`${connectionUrl}/consent`);
}

// Answers the admin consent page, as the account asks: the page sends the browser back to the
// platform, with Microsoft's answer in the address.
export async function answerConsent(
	consentStart: Page,
	account: string,
	decision: 'accept' | 'decline' = 'accept',
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	if (consentStart.location === null) {
		throw new Error(`No admin consent page, but ${consentStart.status}: ${consentStart.html}`);
	}
	const form = readForm((await browser.visit(consentStart.location)).html, consentStart.location);
	return browser.visit(makeSubmissionUrl(form, { login: account, decision }));
}

// Takes the browser where Microsoft's page sent it, to the platform: its answer is the next
// redirect, or a page.
export async function followToPlatform(
	microsoftAnswer: Page,
	headers: Readonly<Record<string, string>> = {},
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	if (microsoftAnswer.location === null) {
		throw new Error(
			`Microsoft sent the browser nowhere, but ${microsoftAnswer.status}: ${microsoftAnswer.html}`
		);
	}
	return browser.visit(microsoftAnswer.location, headers);
}

// Signs in on Microsoft's page the platform redirected to, as the account, optionally at another
// tenant's page than the platform's address names: the page sends the browser back to the platform.
export async function signInAs(
	signInRedirect: Page,
	account: string,
	atTenantId: string | null = null,
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	if (signInRedirect.location === null) {
		throw new Error(`No sign-in page, but ${signInRedirect.status}: ${signInRedirect.html}`);
	}
	const authorize = new URL(signInRedirect.location);
	if (atTenantId !== null) {
		authorize.pathname = authorize.pathname.replace(/^\/[^/]+\//, `/${atTenantId}/`);
	}
	const form = readForm((await browser.visit(authorize)).html, authorize);
	return browser.visit(makeSubmissionUrl(form, { login: account }));
}

// The onboarding app's page, which is its consent page too: the tenant admin signs in and accepts
// it for their own account alone, or declines it. The page sends the browser back to the platform,
// with Microsoft's answer in the address.
export async function answerOnboardingApp(
	authorizeUrl: string | URL,
	account: string,
	decision: 'accept' | 'decline' = 'accept',
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	const authorize = new URL(authorizeUrl);
	const form = readForm((await browser.visit(authorize)).html, authorize);
	return browser.visit(makeSubmissionUrl(form, { login: account, decision }));
}

// The whole way, from the connection URL to the page that ends it, for a tenant admin who consents
// and signs in as the account, with the browser's headers.
export async function connectAs(
	connectionUrl: string,
	account: string,
	headers: Readonly<Record<string, string>> = {},
	browser: Browser = tenantAdminBrowser
): Promise<Page> {
	const consented = await answerConsent(
		await startConsent(connectionUrl, browser),
		account,
		'accept',
		browser
	);
	const signIn = await followToPlatform(consented, headers, browser);
	return followToPlatform(await signInAs(signIn, account, null, browser), headers, browser);
}
