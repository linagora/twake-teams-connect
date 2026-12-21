import type { Page } from '@playwright/test';

import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { seedMicrosoftTenant } from '../helpers/microsoft';
import { writeScreenshot } from '../helpers/screenshots';
import { getAdmin, seedOrganization } from '../helpers/seed';
import { TEXTS } from '../helpers/texts';
import { findNavigationLink } from '../pages/console';
import { findConnectedHeading, followConnectionUrl } from '../pages/microsoft';
import { signInAs } from '../pages/sso';
import {
	askConnectionUrl,
	findAskHomeConnection,
	findAskPartnerConnection,
	findConnectedTenant,
	findCorrectTenantField,
	findCorrectTenantFieldError,
	findCorrectTenantSubmit,
	findDisconnectTenantCancel,
	findDisconnectTenantConfirm,
	findGivenConnectionUrl,
	findPendingRows,
	findTenantCorrect,
	findTenantDisconnect,
	findTenantsFeedback,
	findTenantsRefresh,
	findTenantsStatusLabel,
	findTenantTodo
} from '../pages/tenants';

// The Tenants section in French, on a desktop 1440 CSS px wide, as the stack's fakes give it: not a
// journey, since nothing is asserted of it that the journeys do not assert, but what a person who has
// to judge the screens looks at. The desktop project runs it when E2E_SCREENSHOT_DIR names where to
// write them, as `E2E_SCREENSHOT_DIR=/some/folder npx playwright test tenants-screenshots`.
const texts = TEXTS.fr;
const words = texts.tenants;

test.describe('the screenshots of the Tenants section', () => {
	test.use({
		locale: texts.tag,
		viewport: { width: 1440, height: 900 },
		permissions: ['clipboard-read', 'clipboard-write']
	});

	// The page once it rests, with no transition under way, as the journeys' axe check reads it: a
	// dialog that is still fading in is not one a person judges. A dialog is shot as the window shows
	// it, whose backdrop covers the window and not the whole page.
	const shoot = async (page: Page, name: string, hasDialog = false): Promise<void> => {
		await expectNoA11yViolations(page);
		await writeScreenshot(page, `tenants-${name}.png`, { fullPage: !hasDialog });
	};

	test('an organization admin connects the home tenant and a partner tenant of their organization', async ({
		page,
		browser,
		request,
		stack
	}) => {
		test.setTimeout(240_000);
		const organization = await seedOrganization(request, stack, {
			name: 'acme',
			bridge: 'waiting',
			admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
		});
		const home = await seedMicrosoftTenant(request, stack, 'Acme Groupe');
		const partner = await seedMicrosoftTenant(request, stack, 'Fabrikam Partenaires');
		const hesitant = await seedMicrosoftTenant(request, stack, 'Northwind Traders');
		await page.goto(stack.consoleUrl);
		await signInAs(page, getAdmin(organization));
		await findNavigationLink(page, 'tenants').click();
		await expect(findTenantsStatusLabel(page)).toHaveText(words.status.waiting);
		await shoot(page, 'waiting');

		// The URL for the home tenant, given once.
		const homeAsked = await askConnectionUrl(page, findAskHomeConnection(page));
		await expect(findGivenConnectionUrl(page)).toHaveValue(homeAsked.url);
		await shoot(page, 'url');

		const homeAdmin = await followConnectionUrl(browser, homeAsked.url, home, { language: 'fr' });
		await expect(findConnectedHeading(homeAdmin, 'fr')).toBeVisible();
		await homeAdmin.context().close();
		await expect(findTenantsStatusLabel(page)).toHaveText(words.status.running, {
			timeout: 120_000
		});

		// A partner tenant that connects, and two URLs that do not: one whose tenant admin declines, and
		// one that waits for its tenant admin.
		const partnerAsked = await askConnectionUrl(page, findAskPartnerConnection(page));
		const partnerAdmin = await followConnectionUrl(browser, partnerAsked.url, partner, {
			language: 'fr'
		});
		await expect(findConnectedHeading(partnerAdmin, 'fr')).toBeVisible();
		await partnerAdmin.context().close();
		await expect(findPendingRows(page)).toHaveCount(0, { timeout: 30_000 });
		const declinedAsked = await askConnectionUrl(page, findAskPartnerConnection(page));
		const declining = await followConnectionUrl(browser, declinedAsked.url, hesitant, {
			language: 'fr',
			decision: 'decline'
		});
		await declining.context().close();
		await askConnectionUrl(page, findAskPartnerConnection(page));
		await expect(findPendingRows(page)).toHaveCount(2);
		await findTenantsRefresh(page).click();
		await expect(findPendingRows(page).first()).toContainText(words.pending.consentRefused);
		await shoot(page, 'connected');

		await findTenantTodo(page, partner.id).getByText(words.todo.summary).click();
		await expect(findTenantTodo(page, partner.id)).toContainText(words.todo.invite);
		await shoot(page, 'todo');

		await findTenantCorrect(page, partner.id).click();
		await findCorrectTenantField(page, 'name').fill('');
		await findCorrectTenantField(page, 'domains').fill(
			`${partner.domains[0]}\nfabrikam.example.fr`
		);
		await findCorrectTenantSubmit(page).click();
		await expect(findCorrectTenantFieldError(page, 'name')).toBeVisible();
		await shoot(page, 'correct', true);
		await findCorrectTenantField(page, 'name').fill('Fabrikam SA');
		await findCorrectTenantSubmit(page).click();
		await expect(findTenantsFeedback(page)).toContainText('Fabrikam SA');
		await shoot(page, 'corrected');

		await findTenantDisconnect(page, partner.id).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await shoot(page, 'disconnect-partner', true);
		await findDisconnectTenantCancel(page).click();

		await findTenantDisconnect(page, home.id).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await shoot(page, 'disconnect-home', true);
		await findDisconnectTenantConfirm(page).click();
		await expect(findTenantsFeedback(page)).toContainText(home.name);
		await expect(findConnectedTenant(page, home.id)).toHaveCount(0);
		await shoot(page, 'disconnected');
	});

	test('an organization admin whose bridge did not start', async ({ page, request, stack }) => {
		const organization = await seedOrganization(request, stack, {
			name: 'globex',
			status: 'failed',
			bridge: 'failed start',
			admin: { name: 'Gina Renaud', organizationName: 'Globex' }
		});
		await page.goto(stack.consoleUrl);
		await signInAs(page, getAdmin(organization));
		await findNavigationLink(page, 'tenants').click();
		await expect(findTenantsStatusLabel(page)).toHaveText(words.status.startFailed);

		await shoot(page, 'start-failed');
	});
});
