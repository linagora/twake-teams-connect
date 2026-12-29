import {
	answerCredentials,
	failCredentials,
	type CredentialAnswer
} from '../helpers/credentials-answers';
import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findCredential,
	findCredentials,
	findCredentialsUnavailable,
	findHomeTitle
} from '../pages/console';
import { signInAs } from '../pages/sso';

const ENDING: CredentialAnswer = {
	credential: 'bridge_certificate',
	endsAt: '2028-01-01T12:00:00.000Z',
	state: 'ending'
};
const VALID: CredentialAnswer = {
	credential: 'onboarding_certificate',
	endsAt: '2029-12-24T12:00:00.000Z',
	state: 'valid'
};

for (const locale of LOCALES) {
	const { tag, credentials: texts } = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		test.use({ locale: tag, timezoneId: 'Europe/Paris' });

		test("a platform admin sees when the certificates of LINAGORA's apps end, and which to renew", async ({
			page,
			stack
		}) => {
			await answerCredentials(page, [ENDING, VALID]);
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);

			await expect(findCredential(page, 'bridge_certificate')).toHaveText(texts.bridgeEnding);
			await expect(findCredential(page, 'onboarding_certificate')).toHaveText(
				texts.onboardingValid
			);
			await expectNoA11yViolations(page);
		});

		test('a platform admin is told which certificate has ended', async ({ page, stack }) => {
			await answerCredentials(page, [{ ...ENDING, state: 'ended' }]);
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);

			await expect(findCredential(page, 'bridge_certificate')).toHaveText(texts.bridgeEnded);
			await expectNoA11yViolations(page);
		});

		test('a platform admin is told that the platform does not say when they end', async ({
			page,
			stack
		}) => {
			await failCredentials(page);
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);

			await expect(findCredentialsUnavailable(page)).toHaveText(texts.unavailable);
			await expectNoA11yViolations(page);
		});
	});
}

test('an organization admin sees nothing of them', async ({ page, stack }) => {
	await answerCredentials(page, [ENDING, VALID]);
	await page.goto(stack.consoleUrl);
	await signInAs(page, stack.persons.multiOrganizationAdmin);

	await expect(findHomeTitle(page)).toBeVisible();
	await expect(findCredentials(page)).toHaveCount(0);
});
