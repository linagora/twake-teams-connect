import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	findAdmin,
	findAdminDisabled,
	findAdmins,
	findAdminsNotice,
	findBridgeNone,
	findBridgePanel,
	findBridgeState,
	findHomeOrganization,
	findHomeRole,
	findHomeTitle,
	findNavigationLink,
	findNavigationOrganization,
	findNoRoleTitle,
	findOrganizationBack,
	findOrganizationDomain,
	findOrganizationForbiddenTitle,
	findOrganizationTitle,
	findOrganizationUnknownTitle,
	findPersonRole,
	findTenant,
	findTenantsNoHome,
	findUnavailableTitle
} from '../pages/console';
import { findLoginPage, signInAs } from '../pages/sso';

for (const locale of LOCALES) {
	const texts = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		test.use({ locale: texts.tag });

		test('an organization admin signs in and sees their organization: its bridge, its tenants and its admins', async ({
			page,
			stack
		}) => {
			const { organizationAdmin } = stack.persons;
			const { own } = stack.directoryOrganizations;
			const { partner: partnerTenant } = stack.tenants;

			await page.goto(stack.consoleUrl);
			await expect(findLoginPage(page)).toBeVisible();
			await signInAs(page, organizationAdmin);

			// The one organization they administer opens by itself.
			await expect(page).toHaveURL(`${stack.consoleUrl}organizations/${own.id}`);
			await expect(findOrganizationTitle(page)).toHaveText(own.name);
			await expect(findOrganizationDomain(page)).toHaveText(texts.organizationDomain(own.domain));
			await expect(page).toHaveTitle(texts.organizationWindowTitle(own.name));
			await expect(page.locator('html')).toHaveAttribute('lang', locale);
			await expect(findPersonRole(page)).toHaveText(texts.organizationAdminRole);
			// The bridge waits for its home tenant, and holds a partner tenant.
			await expect(findBridgeState(page)).toHaveText(texts.organizations.bridge.waiting);
			await expect(findBridgePanel(page)).toContainText(texts.bridgeWaitingDescription);
			await expect(findTenantsNoHome(page)).toContainText(texts.tenantNoHome);
			const partner = findTenant(page, partnerTenant.id);
			await expect(partner).toContainText(partnerTenant.name);
			await expect(partner).toContainText(texts.tenantPartner);
			await expect(partner).toContainText(texts.tenantDomains(...partnerTenant.emailDomains));
			// The owner, then the admins by name; a member of the organization is no admin, and one whose
			// account is disabled is marked.
			await expect(findAdmins(page)).toHaveCount(4);
			await expect(findAdmins(page).first()).toContainText(organizationAdmin.name);
			await expect(findAdmins(page).first()).toContainText(texts.adminOwner);
			await expect(findAdmin(page, 'adam')).toContainText(texts.adminAdmin);
			await expect(findAdminDisabled(page, 'dana')).toHaveText(texts.adminDisabled);
			await expect(findAdmin(page, 'mia')).toHaveCount(0);
			// Their one organization's sections, and no home to go back to.
			await expect(findNavigationOrganization(page)).toHaveText(own.name);
			await expect(findNavigationLink(page, 'organization')).toHaveText(
				texts.organizationNavigation
			);
			await expect(findNavigationLink(page, 'organization')).toHaveAttribute(
				'aria-current',
				'page'
			);
			await expect(findNavigationLink(page, 'home')).toHaveCount(0);
			// Read-only: the screen holds no button of its own.
			await expect(page.locator('main').getByRole('button')).toHaveCount(0);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);
		});

		test("another organization's admin is turned away from the organization, and keeps their own", async ({
			page,
			request,
			stack
		}) => {
			const { otherOrganizationAdmin } = stack.persons;
			const { own, other } = stack.directoryOrganizations;
			const organizationRequest = page.waitForRequest((sent) =>
				sent.url().endsWith(`/console/api/organizations/${other.id}`)
			);

			await page.goto(stack.consoleUrl);
			await signInAs(page, otherOrganizationAdmin);
			await expect(findOrganizationTitle(page)).toHaveText(other.name);
			// Their organization has no bridge yet.
			await expect(findBridgeNone(page)).toHaveText(texts.bridgeNone);
			await expectNoA11yViolations(page);
			const accessToken = await (await organizationRequest).headerValue('authorization');
			expect(accessToken).not.toBeNull();

			// A page opened by its address holds no tokens: the SSO, whose session lasts, sends the
			// person straight back.
			await page.goto(`${stack.consoleUrl}organizations/${own.id}`);

			await expect(findOrganizationForbiddenTitle(page)).toHaveText(
				texts.organizationForbiddenTitle
			);
			await expect(page).toHaveTitle(texts.organizationForbiddenWindowTitle);
			await expect(findOrganizationTitle(page)).toHaveCount(0);
			// Nothing of the organization they were turned away from is on the page, and their own
			// organization stays in the navigation.
			await expect(page.locator('body')).not.toContainText(own.name);
			await expect(findNavigationOrganization(page)).toHaveText(other.name);
			await expectNoA11yViolations(page);
			// The platform says the same to whoever asks, whatever the console shows.
			const answer = await request.get(`${stack.platformUrl}/console/api/organizations/${own.id}`, {
				headers: { authorization: accessToken ?? '' }
			});
			expect(answer.status()).toBe(403);
			await findOrganizationBack(page).click();
			await expect(findOrganizationTitle(page)).toHaveText(other.name);
		});

		test('a platform admin opens any organization by its address', async ({ page, stack }) => {
			const { platformAdmin } = stack.persons;
			const { own, other } = stack.directoryOrganizations;

			await page.goto(stack.consoleUrl);
			await signInAs(page, platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
			await page.goto(`${stack.consoleUrl}organizations/${own.id}`);

			// The directory's two reads name no organization from its id: the domain of its bridge
			// stands for its name.
			await expect(findOrganizationTitle(page)).toHaveText(own.domain);
			await expect(findBridgeState(page)).toHaveText(texts.organizations.bridge.waiting);
			await expect(findAdmins(page)).toHaveCount(4);
			await expect(findNavigationOrganization(page)).toHaveText(own.domain);
			await expect(findNavigationLink(page, 'home')).toBeVisible();
			await expectNoA11yViolations(page);

			await page.goto(`${stack.consoleUrl}organizations/${other.id}`);
			await expect(findBridgeNone(page)).toHaveText(texts.bridgeNone);
			await expect(findAdmins(page)).toHaveCount(2);
		});

		test('an organization that nothing knows is not found, for a platform admin', async ({
			page,
			stack
		}) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();

			await page.goto(`${stack.consoleUrl}organizations/nowhere`);

			await expect(findOrganizationUnknownTitle(page)).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('a directory that does not answer is not a lack of role', async ({ page, stack }) => {
			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.directoryUnreachable);

			// Told that the platform does not answer, and not that they have no role: they may well
			// administer an organization.
			await expect(findUnavailableTitle(page)).toHaveText(texts.unavailableTitle);
			await expect(findNoRoleTitle(page)).toHaveCount(0);
			await expect(page).toHaveTitle(texts.unavailableWindowTitle);
			await expectNoA11yViolations(page);
		});

		test('the admins of an organization are said to be unavailable when the directory gives them badly', async ({
			page,
			stack
		}) => {
			const { unreadableOrganizationAdmin } = stack.persons;
			const { unreadable } = stack.directoryOrganizations;

			await page.goto(stack.consoleUrl);
			await signInAs(page, unreadableOrganizationAdmin);

			// The rest of the screen is shown all the same.
			await expect(findOrganizationTitle(page)).toHaveText(unreadable.name);
			await expect(findBridgeNone(page)).toHaveText(texts.bridgeNone);
			await expect(findAdminsNotice(page, 'unavailable')).toHaveText(texts.adminsUnavailable);
			await expect(findAdmins(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('a platform admin is told that the directory does not know an organization that has a bridge', async ({
			page,
			stack
		}) => {
			const { unknown } = stack.directoryOrganizations;

			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await expect(findHomeTitle(page)).toBeVisible();
			await page.goto(`${stack.consoleUrl}organizations/${unknown.id}`);

			await expect(findBridgeState(page)).toHaveText(texts.organizations.bridge.waiting);
			await expect(findAdminsNotice(page, 'unknown')).toHaveText(texts.adminsUnknown);
			await expectNoA11yViolations(page);
		});

		test('an admin of several organizations chooses one from their home', async ({
			page,
			stack
		}) => {
			const { multiOrganizationAdmin } = stack.persons;
			const { own, other } = stack.directoryOrganizations;

			await page.goto(stack.consoleUrl);
			await signInAs(page, multiOrganizationAdmin);

			// Neither opens by itself: the home lists them, and stays in the navigation.
			await expect(findHomeTitle(page)).toHaveText(texts.homeTitle(multiOrganizationAdmin.name));
			await expect(findHomeRole(page)).toContainText(texts.organizationAdminRole);
			await expect(page.getByRole('heading', { name: texts.homeOrganizations })).toBeVisible();
			await expect(findHomeOrganization(page, own.id)).toHaveText(own.name);
			await expect(findHomeOrganization(page, other.id)).toHaveText(other.name);
			await expect(findNavigationLink(page, 'home')).toBeVisible();
			await expect(findNavigationOrganization(page)).toHaveCount(0);
			await expectNoA11yViolations(page);

			await findHomeOrganization(page, other.id).click();

			await expect(page).toHaveURL(`${stack.consoleUrl}organizations/${other.id}`);
			await expect(findOrganizationTitle(page)).toHaveText(other.name);
			await expect(findNavigationOrganization(page)).toHaveText(other.name);
			await expect(findNavigationLink(page, 'home')).toBeVisible();
		});
	});
}
