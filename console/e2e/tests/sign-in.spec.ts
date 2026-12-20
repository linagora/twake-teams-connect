import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findHomeRole,
	findHomeTitle,
	findNavigationLink,
	findNoRoleMessage,
	findNoRoleTitle,
	findNotFoundTitle,
	findPersonName,
	findRetryPersonButton,
	findRetrySignInButton,
	findSessionEndedTitle,
	findSignInAgainButton,
	findSignInFailedTitle,
	findSignOutButton,
	findSkipLink,
	findUnavailableTitle
} from '../pages/console';
import {
	endSsoSession,
	findLoginPage,
	findPersonButton,
	refuseNextSignIn,
	sendBackChannelLogout,
	signInAs
} from '../pages/sso';

for (const locale of LOCALES) {
	const texts = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		test.use({ locale: texts.tag });

		test('a platform admin signs in, sees their name and role, and signs out', async ({
			page,
			request,
			stack
		}) => {
			const { platformAdmin } = stack.persons;
			const meRequest = page.waitForRequest((sent) => sent.url().endsWith('/console/api/me'));

			await page.goto(stack.consoleUrl);
			await expect(findLoginPage(page)).toBeVisible();
			await signInAs(page, platformAdmin);

			await expect(page).toHaveURL(stack.consoleUrl);
			await expect(findHomeTitle(page)).toHaveText(texts.homeTitle(platformAdmin.name));
			await expect(findHomeRole(page)).toHaveText(texts.homeRole);
			await expect(findPersonName(page)).toContainText(platformAdmin.name);
			await expect(page.locator('html')).toHaveAttribute('lang', locale);
			await expect(page).toHaveTitle(texts.homeWindowTitle);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			const accessToken = await (await meRequest).headerValue('authorization');
			expect(accessToken).not.toBeNull();
			await findSignOutButton(page).click();

			await expect(findLoginPage(page)).toBeVisible();
			// The SSO still takes the access token for active, as LemonLDAP does: the platform has
			// ended it.
			const afterwards = await request.get(`${stack.platformUrl}/console/api/me`, {
				headers: { authorization: accessToken ?? '' }
			});
			expect(afterwards.status()).toBe(401);
		});

		test('a person without a role is turned away, and signs out', async ({ page, stack }) => {
			const { outsider } = stack.persons;

			await page.goto(stack.consoleUrl);
			await signInAs(page, outsider);

			await expect(findNoRoleTitle(page)).toHaveText(texts.noRoleTitle);
			await expect(findNoRoleMessage(page)).toHaveText(texts.noRoleMessage(outsider.email));
			await expect(page).toHaveTitle(texts.noRoleWindowTitle);
			await expect(findNavigationLink(page, 'home')).toHaveCount(0);
			await expect(findHomeTitle(page)).toHaveCount(0);
			await expectNoA11yViolations(page);

			await findSignOutButton(page).click();
			await expect(findLoginPage(page)).toBeVisible();
		});

		test('signing out of Twake in another application ends the console session', async ({
			page,
			request,
			stack
		}) => {
			const { platformAdmin } = stack.persons;
			const meRequest = page.waitForRequest((sent) => sent.url().endsWith('/console/api/me'));
			await page.goto(stack.consoleUrl);
			await signInAs(page, platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
			const accessToken = await (await meRequest).headerValue('authorization');

			const status = await endSsoSession(page, request, stack.ssoUrl);
			const afterwards = await request.get(`${stack.platformUrl}/console/api/me`, {
				headers: { authorization: accessToken ?? '' }
			});
			await page.reload();

			expect(status).toBe(200);
			expect(afterwards.status()).toBe(401);
			await expect(findLoginPage(page)).toBeVisible();
		});

		test('signing out in one tab signs out the others', async ({ page, stack }) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
			// A second tab of the same browser is signed in at once, by the SSO's session.
			const other = await page.context().newPage();
			await other.goto(stack.consoleUrl);
			await expect(findHomeTitle(other)).toBeVisible();

			await findSignOutButton(page).click();

			await expect(findLoginPage(page)).toBeVisible();
			await expect(findLoginPage(other)).toBeVisible();
		});

		test('the keyboard alone signs in, and reaches the content, the navigation and the sign-out', async ({
			page,
			stack
		}) => {
			const { platformAdmin } = stack.persons;
			await page.goto(stack.consoleUrl);
			await expect(findLoginPage(page)).toBeVisible();
			// The first person the page offers is the platform admin.
			await page.keyboard.press('Tab');
			await expect(findPersonButton(page, platformAdmin)).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(findHomeTitle(page)).toBeVisible();

			await page.keyboard.press('Tab');
			await expect(findSkipLink(page)).toBeFocused();
			await expect(findSkipLink(page)).toHaveText(texts.skipLink);
			await page.keyboard.press('Tab');
			await expect(findSignOutButton(page)).toBeFocused();
			await page.keyboard.press('Tab');
			await expect(findNavigationLink(page, 'home')).toBeFocused();
			await expect(findNavigationLink(page, 'home')).toHaveAttribute('aria-current', 'page');

			await page.keyboard.press('Shift+Tab');
			await expect(findSignOutButton(page)).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(findLoginPage(page)).toBeVisible();
		});

		test('the skip link takes the focus to the content', async ({ page, stack }) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();

			await page.keyboard.press('Tab');
			await expect(findSkipLink(page)).toBeFocused();
			await page.keyboard.press('Enter');

			await expect(page.locator('main')).toBeFocused();
		});

		test('an address the console has no page for says so, inside the console', async ({
			page,
			stack
		}) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();

			// A page opened by its address holds no tokens: the SSO, whose session lasts, sends the
			// person straight back.
			await page.goto(`${stack.consoleUrl}nowhere`);

			await expect(findNotFoundTitle(page)).toHaveText(texts.notFoundTitle);
			await expectNoA11yViolations(page);
		});

		test('a sign-in the SSO refuses ends on a page that offers to start again', async ({
			page,
			stack
		}) => {
			await refuseNextSignIn(page, stack.ssoUrl);

			await page.goto(stack.consoleUrl);

			await expect(findSignInFailedTitle(page)).toHaveText(texts.signInFailedTitle);
			await expect(page).toHaveTitle(texts.signInFailedWindowTitle);
			await expectNoA11yViolations(page);
			await findRetrySignInButton(page).click();
			await expect(findLoginPage(page)).toBeVisible();
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
		});

		test('a session the platform no longer takes ends on a page that offers to sign in again, once', async ({
			page,
			request,
			stack
		}) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
			const authorizations: string[] = [];
			page.on('request', (sent) => {
				if (sent.url().startsWith(`${stack.ssoUrl}/authorize`)) authorizations.push(sent.url());
			});

			// The platform learns that the session ended, which the SSO keeps: a reload signs in at once,
			// with a token of the session the platform refuses.
			expect(await sendBackChannelLogout(page, request, stack.ssoUrl)).toBe(200);
			await page.reload();

			await expect(findSessionEndedTitle(page)).toHaveText(texts.sessionEndedTitle);
			await expect(page).toHaveTitle(texts.sessionEndedWindowTitle);
			await expectNoA11yViolations(page);
			// The console went to the SSO once, and offers to go again instead of going round for ever.
			expect(authorizations).toHaveLength(1);
			await expect(findSignInAgainButton(page)).toBeVisible();
		});

		test('a platform that cannot tell who signs in says so, and offers to try again', async ({
			page,
			stack
		}) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.unreachable);

			await expect(findUnavailableTitle(page)).toHaveText(texts.unavailableTitle);
			await expect(page).toHaveTitle(texts.unavailableWindowTitle);
			await expectNoA11yViolations(page);
			await findRetryPersonButton(page).click();
			await expect(findUnavailableTitle(page)).toBeVisible();
		});
	});
}
