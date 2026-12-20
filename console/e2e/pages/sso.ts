import type { APIRequestContext, APIResponse, Locator, Page } from '@playwright/test';

import type { Person } from '../helpers/stack';

// The fake SSO's page, where Twake's sign-in would be (test/harness/fake-sso.ts).
export function findLoginPage(page: Page): Locator {
	return page.getByTestId('sso-login');
}

export function findPersonButton(page: Page, person: Person): Locator {
	return page.getByTestId(`person-${person.email}`);
}

// Signs in as a person the page offers.
export async function signInAs(page: Page, person: Person): Promise<void> {
	await findPersonButton(page, person).click();
}

// The id of the SSO's session that this browser holds, which its cookie names. The journeys run at
// once with the same people, so that each acts on its own browser's session alone.
async function fetchSsoSessionId(page: Page, ssoUrl: string): Promise<string> {
	const cookies = await page.context().cookies(ssoUrl);
	const session = cookies.find((cookie) => cookie.name === 'sso_session');
	if (session === undefined) throw new Error('The browser holds no session of the SSO');
	return session.value;
}

// The status of the console's answer to what the fake SSO posted it.
async function readStatus(answer: APIResponse): Promise<number> {
	const body: unknown = await answer.json();
	if (
		typeof body === 'object' &&
		body !== null &&
		'status' in body &&
		typeof body.status === 'number'
	) {
		return body.status;
	}
	throw new Error('The fake SSO told no status');
}

async function postControl(
	page: Page,
	request: APIRequestContext,
	ssoUrl: string,
	endpoint: 'end-session' | 'back-channel-logout'
): Promise<number> {
	const sessionId = await fetchSsoSessionId(page, ssoUrl);
	return readStatus(await request.post(`${ssoUrl}/control/${endpoint}`, { data: { sessionId } }));
}

// The session this browser holds ends at the SSO, as when the person signs out of Twake in another
// application, and the SSO's back-channel logout reaches the console: the console's answer's status.
export function endSsoSession(
	page: Page,
	request: APIRequestContext,
	ssoUrl: string
): Promise<number> {
	return postControl(page, request, ssoUrl, 'end-session');
}

// The SSO's back-channel logout for the session this browser holds reaches the console, while the
// session lasts at the SSO: the console's answer's status.
export function sendBackChannelLogout(
	page: Page,
	request: APIRequestContext,
	ssoUrl: string
): Promise<number> {
	return postControl(page, request, ssoUrl, 'back-channel-logout');
}

// The SSO refuses the next sign-in this browser makes, as when it does not know the person.
export async function refuseNextSignIn(page: Page, ssoUrl: string): Promise<void> {
	await page.context().addCookies([{ name: 'sso_refuse', value: '1', url: ssoUrl }]);
}
