import { makeSubmissionUrl, readForm, visit, type Page } from './browser.js';

// A tenant admin's browser, which follows a connection URL by hand through the platform and
// Microsoft's pages, so that each step's answer can be checked.

// The page Microsoft's admin consent shows, once the button of the connection URL's page sent the
// browser there: the platform's answer, which redirects to it.
export async function startConsent(connectionUrl: string): Promise<Page> {
	return visit(`${connectionUrl}/consent`);
}

// Answers the admin consent page, as the account asks: the page sends the browser back to the
// platform, with Microsoft's answer in the address.
export async function answerConsent(
	consentStart: Page,
	account: string,
	decision: 'accept' | 'decline' = 'accept'
): Promise<Page> {
	if (consentStart.location === null) {
		throw new Error(`No admin consent page, but ${consentStart.status}: ${consentStart.html}`);
	}
	const form = readForm((await visit(consentStart.location)).html, consentStart.location);
	return visit(makeSubmissionUrl(form, { login: account, decision }));
}

// Takes the browser where Microsoft's page sent it, to the platform: its answer is the next
// redirect, or a page.
export async function followToPlatform(
	microsoftAnswer: Page,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	if (microsoftAnswer.location === null) {
		throw new Error(
			`Microsoft sent the browser nowhere, but ${microsoftAnswer.status}: ${microsoftAnswer.html}`
		);
	}
	return visit(microsoftAnswer.location, headers);
}

// Signs in on Microsoft's page the platform redirected to, as the account, optionally at another
// tenant's page than the platform's address names: the page sends the browser back to the platform.
export async function signInAs(
	signInRedirect: Page,
	account: string,
	atTenantId: string | null = null
): Promise<Page> {
	if (signInRedirect.location === null) {
		throw new Error(`No sign-in page, but ${signInRedirect.status}: ${signInRedirect.html}`);
	}
	const authorize = new URL(signInRedirect.location);
	if (atTenantId !== null) {
		authorize.pathname = authorize.pathname.replace(/^\/[^/]+\//, `/${atTenantId}/`);
	}
	const form = readForm((await visit(authorize)).html, authorize);
	return visit(makeSubmissionUrl(form, { login: account }));
}

// The onboarding app's page, which is its consent page too: the tenant admin signs in and accepts
// it for their own account alone, or declines it. The page sends the browser back to the platform,
// with Microsoft's answer in the address.
export async function answerOnboardingApp(
	authorizeUrl: string | URL,
	account: string,
	decision: 'accept' | 'decline' = 'accept'
): Promise<Page> {
	const authorize = new URL(authorizeUrl);
	const form = readForm((await visit(authorize)).html, authorize);
	return visit(makeSubmissionUrl(form, { login: account, decision }));
}

// The whole way, from the connection URL to the page that ends it, for a tenant admin who consents
// and signs in as the account, with the browser's headers.
export async function connectAs(
	connectionUrl: string,
	account: string,
	headers: Readonly<Record<string, string>> = {}
): Promise<Page> {
	const consented = await answerConsent(await startConsent(connectionUrl), account);
	const signIn = await followToPlatform(consented, headers);
	return followToPlatform(await signInAs(signIn, account), headers);
}
