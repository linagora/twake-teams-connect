import type { Locator } from '@playwright/test';

import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { seedMicrosoftTenant } from '../helpers/microsoft';
import { getAdmin, seedOrganization } from '../helpers/seed';
import { LOCALES, TEXTS } from '../helpers/texts';
import {
	answerExpiryOfConnections,
	answerOptionalConsentsOfTenants
} from '../helpers/tenants-answers';
import { findNavigationLink, findOrganizationTitle } from '../pages/console';
import { findConnectedHeading, followConnectionUrl } from '../pages/microsoft';
import { signInAs } from '../pages/sso';
import {
	askConnectionUrl,
	findAskHomeConnection,
	findAskPartnerConnection,
	findConnectedTenant,
	findConnectedTenants,
	findConnectedTenantsNoHome,
	findConnectedTenantsNoPartners,
	findConnectRefused,
	findCorrectTenantField,
	findCorrectTenantFieldError,
	findCorrectTenantRefused,
	findCorrectTenantSubmit,
	findCorrectTenantTenant,
	findDisconnectTenantCancel,
	findDisconnectTenantConfirm,
	findDisconnectTenantTenant,
	findDisconnectTenantWarning,
	findGivenConnectionCopy,
	findGivenConnectionCopyStatus,
	findGivenConnectionExpiry,
	findGivenConnectionHide,
	findGivenConnectionTitle,
	findGivenConnectionUrl,
	findHomeConnectedNote,
	findPendingConnectionsEmpty,
	findPendingExpiry,
	findPendingFailure,
	findPendingRevocation,
	findPendingRevoke,
	findPendingRows,
	findTenantCorrect,
	findTenantDisconnect,
	findTenantsFeedback,
	findTenantsOptionalConsents,
	findTenantsRefresh,
	findTenantsStatusDescription,
	findTenantsStatusLabel,
	findTenantsTitle,
	findTenantTodo
} from '../pages/tenants';

// What a connection URL's expiry says: the console's sentence around a time in UTC, with the year and
// the day of the expiry that the platform gave, which the browser's formatter is not asked for.
async function expectExpiry(expiry: Locator, expiresAt: string, sentence: RegExp): Promise<void> {
	await expect(expiry).toHaveText(sentence);
	const expires = new Date(expiresAt);
	await expect(expiry).toContainText(String(expires.getUTCFullYear()));
	await expect(expiry).toContainText(String(expires.getUTCDate()));
}

// A bridge that starts needs a process, which takes the platform's registration with the control
// plane, then its start.
const BRIDGE_START_TIMEOUT_MS = 120_000;

for (const locale of LOCALES) {
	const texts = TEXTS[locale];
	const words = texts.tenants;
	const language = locale;

	test.describe(`in ${locale}`, () => {
		test.use({ locale: texts.tag, permissions: ['clipboard-read', 'clipboard-write'] });

		test('an organization admin connects a home tenant, then a partner tenant, through their tenant admins, and disconnects them', async ({
			page,
			browser,
			request,
			stack
		}) => {
			test.setTimeout(360_000);
			const organization = await seedOrganization(request, stack, {
				name: 'tenants',
				bridge: 'waiting',
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});
			const home = await seedMicrosoftTenant(request, stack, 'Acme Group');
			const partner = await seedMicrosoftTenant(request, stack, 'Fabrikam Partners');

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await findNavigationLink(page, 'tenants').click();

			// The bridge waits for its home tenant, which nobody has connected.
			await expect(findTenantsTitle(page)).toHaveText(words.title);
			await expect(page).toHaveTitle(words.windowTitle(organization.name ?? ''));
			await expect(findNavigationLink(page, 'tenants')).toHaveAttribute('aria-current', 'page');
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.waiting);
			await expect(findTenantsStatusDescription(page)).toHaveText(words.status.waitingDescription);
			await expect(findConnectedTenantsNoHome(page)).toContainText(words.connected.noHome);
			await expect(findConnectedTenantsNoPartners(page)).toContainText(words.connected.noPartners);
			await expect(findPendingConnectionsEmpty(page)).toHaveText(words.pending.empty);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			// It asks a URL for the home tenant, which the page gives once, with its expiry, and takes the
			// focus to what it gives.
			const askedHome = await askConnectionUrl(page, findAskHomeConnection(page));
			await expect(findGivenConnectionTitle(page)).toHaveText(words.connect.givenTitleHome);
			await expect(findGivenConnectionTitle(page)).toBeFocused();
			await expect(findGivenConnectionUrl(page)).toHaveValue(askedHome.url);
			expect(askedHome.url.startsWith(`${stack.platformUrl}/connect/`)).toBe(true);
			await expectExpiry(
				findGivenConnectionExpiry(page),
				askedHome.expiresAt,
				words.connect.expires
			);
			await findGivenConnectionCopy(page).click();
			await expect(findGivenConnectionCopyStatus(page)).toHaveText(words.connect.copied);
			expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(askedHome.url);
			await expect(findPendingRows(page)).toHaveCount(1);
			await expect(findPendingFailure(page, askedHome.id)).toHaveCount(0);
			await expectNoA11yViolations(page);

			// Their tenant admin connects it, in a browser of their own: no Twake account, no console.
			const homeAdmin = await followConnectionUrl(browser, askedHome.url, home, { language });
			await expect(findConnectedHeading(homeAdmin, language)).toBeVisible();
			await homeAdmin.context().close();

			// The section follows: the tenant is connected with the name and domains Microsoft gave, and the
			// bridge starts, then runs.
			const connectedHome = findConnectedTenant(page, home.id);
			await expect(connectedHome).toContainText(home.name, { timeout: 30_000 });
			await expect(connectedHome).toContainText(words.connected.home);
			await expect(connectedHome).toContainText(words.connected.domains(...home.domains));
			await expect(findPendingRows(page)).toHaveCount(0);
			await expect(findHomeConnectedNote(page)).toHaveText(words.connect.homeConnected);
			await expect(findAskHomeConnection(page)).toHaveCount(0);
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.running, {
				timeout: BRIDGE_START_TIMEOUT_MS
			});
			await expect(findTenantsStatusDescription(page)).toHaveText(words.status.runningDescription);

			// What is left to do in the tenant, for its tenant admin.
			await findTenantTodo(page, home.id).getByText(words.todo.summary).click();
			await expect(findTenantTodo(page, home.id)).toContainText(words.todo.requireAssignment);
			await expectNoA11yViolations(page);

			// Then a partner tenant, on the bridge that runs: it restarts with the tenant.
			const askedPartner = await askConnectionUrl(page, findAskPartnerConnection(page));
			await expect(findGivenConnectionTitle(page)).toHaveText(words.connect.givenTitlePartner);
			await expect(findGivenConnectionTitle(page)).toBeFocused();
			const partnerAdmin = await followConnectionUrl(browser, askedPartner.url, partner, {
				language
			});
			await expect(findConnectedHeading(partnerAdmin, language)).toBeVisible();
			await partnerAdmin.context().close();
			const connectedPartner = findConnectedTenant(page, partner.id);
			await expect(connectedPartner).toContainText(partner.name, { timeout: 30_000 });
			await expect(connectedPartner).toContainText(words.connected.partner);
			await expect(connectedPartner).toContainText(words.connected.domains(...partner.domains));
			await expect(findPendingRows(page)).toHaveCount(0);
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.running, {
				timeout: BRIDGE_START_TIMEOUT_MS
			});
			// The URL's box goes at the person's word, and the focus goes back to where they asked.
			await findGivenConnectionHide(page).click();
			await expect(findGivenConnectionTitle(page)).toHaveCount(0);
			await expect(findAskPartnerConnection(page)).toBeFocused();
			await expectNoA11yViolations(page);

			// It disconnects the partner tenant, warned that its links end: the bridge restarts without it.
			await findTenantDisconnect(page, partner.id).click();
			await expect(page.getByRole('dialog')).toHaveAccessibleName(words.disconnect.titlePartner);
			await expect(findDisconnectTenantTenant(page)).toHaveText(partner.name);
			await expect(findDisconnectTenantWarning(page)).toContainText(
				words.disconnect.warningPartner
			);
			await findDisconnectTenantConfirm(page).click();
			await expect(findTenantsFeedback(page)).toHaveText(
				words.disconnect.donePartner(
					partner.name,
					words.progress.restarting,
					words.disconnect.stays(0)
				),
				{ timeout: 60_000 }
			);
			await expect(findTenantsFeedback(page)).toBeFocused();
			await expect(findConnectedTenant(page, partner.id)).toHaveCount(0);
			await expect(findConnectedTenantsNoPartners(page)).toBeVisible();
			await expect(findConnectedTenant(page, home.id)).toBeVisible();
			await expectNoA11yViolations(page);

			// It disconnects the home tenant, warned that every link ends and the bridge waits.
			await findTenantDisconnect(page, home.id).click();
			await expect(page.getByRole('dialog')).toHaveAccessibleName(words.disconnect.titleHome);
			await expect(findDisconnectTenantTenant(page)).toHaveText(home.name);
			await expect(findDisconnectTenantWarning(page)).toContainText(words.disconnect.warningHome);
			await expectNoA11yViolations(page);
			await findDisconnectTenantCancel(page).click();
			await expect(findConnectedTenant(page, home.id)).toBeVisible();
			await expect(findTenantDisconnect(page, home.id)).toBeFocused();
			await findTenantDisconnect(page, home.id).click();
			await findDisconnectTenantConfirm(page).click();

			await expect(findTenantsFeedback(page)).toHaveText(
				words.disconnect.doneHome(home.name, words.progress.waiting, words.disconnect.stays(0)),
				{ timeout: 60_000 }
			);
			await expect(findTenantsFeedback(page)).toBeFocused();
			await expect(findConnectedTenants(page)).toHaveCount(0);
			await expect(findConnectedTenantsNoHome(page)).toBeVisible();
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.waiting);
			await expect(findAskHomeConnection(page)).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('an organization admin connects a partner tenant to a bridge that waits, corrects it by hand, and disconnects it', async ({
			page,
			browser,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'partners',
				bridge: 'waiting',
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});
			const partner = await seedMicrosoftTenant(request, stack, 'Fabrikam Partners');

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await findNavigationLink(page, 'tenants').click();

			// It asks a URL for a partner tenant: the bridge keeps waiting for its home tenant.
			const asked = await askConnectionUrl(page, findAskPartnerConnection(page));
			await expect(findGivenConnectionTitle(page)).toHaveText(words.connect.givenTitlePartner);
			await expect(findGivenConnectionUrl(page)).toHaveValue(asked.url);
			await findGivenConnectionCopy(page).click();
			expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(asked.url);
			await findGivenConnectionHide(page).click();
			await expect(findGivenConnectionTitle(page)).toHaveCount(0);
			await expect(findAskPartnerConnection(page)).toBeFocused();
			await expect(findPendingRows(page)).toHaveCount(1);
			await expect(findPendingRows(page).first()).toContainText(words.connected.partner);
			await expect(findPendingRows(page).first()).toContainText(words.pending.noAttempt);
			// An expiry on the first of a month reads as the language writes that day.
			await answerExpiryOfConnections(page, '2027-02-01T09:00:00.000Z');
			await findTenantsRefresh(page).click();
			await expect(findPendingExpiry(page, asked.id)).toHaveText(words.pending.firstOfFebruary);
			await page.unrouteAll({ behavior: 'wait' });

			const tenantAdmin = await followConnectionUrl(browser, asked.url, partner, { language });
			await expect(findConnectedHeading(tenantAdmin, language)).toBeVisible();
			await tenantAdmin.context().close();

			const connected = findConnectedTenant(page, partner.id);
			await expect(connected).toContainText(partner.name, { timeout: 30_000 });
			await expect(connected).toContainText(words.connected.partner);
			await expect(connected).toContainText(words.connected.domains(...partner.domains));
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.waiting);
			// A partner tenant has its guest accounts to invite, and a script that does it all.
			await findTenantTodo(page, partner.id).getByText(words.todo.summary).click();
			await expect(findTenantTodo(page, partner.id)).toContainText(words.todo.invite);
			await expect(findTenantTodo(page, partner.id)).toContainText(
				words.todo.script(stack.microsoftAppId)
			);
			await expectNoA11yViolations(page);

			// A name and a domain wrong are said where they are typed, and nothing is sent.
			await findTenantCorrect(page, partner.id).click();
			await expect(page.getByRole('dialog')).toHaveAccessibleName(words.correct.title);
			await expect(findCorrectTenantTenant(page)).toHaveText(partner.name);
			await findCorrectTenantField(page, 'name').fill('   ');
			await findCorrectTenantField(page, 'domains').fill('not a domain');
			await findCorrectTenantSubmit(page).click();
			await expect(findCorrectTenantFieldError(page, 'name')).toHaveText(
				words.correct.problemEmpty
			);
			await expect(findCorrectTenantFieldError(page, 'domains')).toHaveText(
				words.correct.problemNotADomain
			);
			await expectNoA11yViolations(page);
			// Nothing changed is not saved either.
			await findCorrectTenantField(page, 'name').fill(partner.name);
			await findCorrectTenantField(page, 'domains').fill(partner.domains.join('\n'));
			await findCorrectTenantSubmit(page).click();
			await expect(findCorrectTenantRefused(page)).toHaveText(words.correct.unchanged);
			// A correction by hand.
			await findCorrectTenantField(page, 'name').fill('Fabrikam SA');
			await findCorrectTenantField(page, 'domains').fill(
				`${partner.domains[0]}\nfabrikam.example.fr`
			);
			await findCorrectTenantSubmit(page).click();
			await expect(findTenantsFeedback(page)).toHaveText(
				words.correct.done('Fabrikam SA', words.progress.waiting)
			);
			await expect(findConnectedTenant(page, partner.id)).toContainText('Fabrikam SA');
			await expect(findConnectedTenant(page, partner.id)).toContainText(
				words.connected.domains(partner.domains[0], 'fabrikam.example.fr')
			);
			await expectNoA11yViolations(page);

			// A disconnection, warned that its links end.
			await findTenantDisconnect(page, partner.id).click();
			await expect(page.getByRole('dialog')).toHaveAccessibleName(words.disconnect.titlePartner);
			await expect(findDisconnectTenantTenant(page)).toHaveText('Fabrikam SA');
			await expect(findDisconnectTenantWarning(page)).toContainText(
				words.disconnect.warningPartner
			);
			await expectNoA11yViolations(page);
			await findDisconnectTenantConfirm(page).click();
			await expect(findTenantsFeedback(page)).toHaveText(
				words.disconnect.donePartner(
					'Fabrikam SA',
					words.progress.waiting,
					words.disconnect.stays(0)
				)
			);
			await expect(findConnectedTenant(page, partner.id)).toHaveCount(0);
			await expect(findConnectedTenantsNoPartners(page)).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('an organization admin reads, in their language, why a connection did not take, and revokes a URL', async ({
			page,
			browser,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'failures',
				bridge: 'waiting',
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});
			const partner = await seedMicrosoftTenant(request, stack, 'Fabrikam Partners');
			const namesake = await seedMicrosoftTenant(request, stack, 'FABRIKAM partners');

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await findNavigationLink(page, 'tenants').click();
			// Each URL waits for its tenant admin, whose attempts fail one way or another.
			const declined = await askConnectionUrl(page, findAskPartnerConnection(page));
			const connecting = await askConnectionUrl(page, findAskPartnerConnection(page));
			const repeated = await askConnectionUrl(page, findAskPartnerConnection(page));
			const clashing = await askConnectionUrl(page, findAskPartnerConnection(page));
			await expect(findPendingRows(page)).toHaveCount(4);

			const declinedPage = await followConnectionUrl(browser, declined.url, partner, {
				language,
				decision: 'decline'
			});
			await declinedPage.context().close();
			const connectedPage = await followConnectionUrl(browser, connecting.url, partner, {
				language
			});
			await expect(findConnectedHeading(connectedPage, language)).toBeVisible();
			await connectedPage.context().close();
			const repeatedPage = await followConnectionUrl(browser, repeated.url, partner, { language });
			await repeatedPage.context().close();
			const clashingPage = await followConnectionUrl(browser, clashing.url, namesake, { language });
			await clashingPage.context().close();

			// The reasons are the console's own words, whatever the platform's.
			await findTenantsRefresh(page).click();
			await expect(findPendingRows(page)).toHaveCount(3);
			await expect(findPendingFailure(page, declined.id)).toHaveText(words.pending.consentRefused);
			await expect(findPendingFailure(page, repeated.id)).toHaveText(
				words.pending.alreadyConnected
			);
			await expect(findPendingFailure(page, clashing.id)).toHaveText(words.pending.nameTaken);
			await expect(page.getByTestId('pending-connections')).not.toContainText(
				/consent refused|already connected|name taken/
			);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			// A URL that went to the wrong person is revoked, and no tenant admin can use it again. The row
			// goes with its button, so that the focus goes to what the revocation did.
			await findPendingRevoke(page, repeated.id).click();
			await expect(findPendingRevocation(page)).toContainText(words.pending.revoked);
			await expect(findPendingRevocation(page)).toBeFocused();
			await expect(findPendingRows(page)).toHaveCount(2);
			await expect(findPendingFailure(page, repeated.id)).toHaveCount(0);
			const tenantAdminContext = await browser.newContext({ locale: texts.tag });
			const revokedPage = await tenantAdminContext.newPage();
			const revokedAnswer = await revokedPage.goto(repeated.url);
			// Gone: the platform's page says that the URL was revoked.
			expect(revokedAnswer?.status()).toBe(410);
			await tenantAdminContext.close();
			await expectNoA11yViolations(page);
		});

		test('an organization admin is sent to Twake Pro for the agreement, without which no tenant connects', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'no-agreement',
				bridge: 'waiting',
				agreement: false,
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await findNavigationLink(page, 'tenants').click();
			await findAskHomeConnection(page).click();

			await expect(findConnectRefused(page)).toHaveText(words.connect.agreementRequired);
			await expect(findGivenConnectionUrl(page)).toHaveCount(0);
			await expect(findPendingConnectionsEmpty(page)).toBeVisible();
			await expectNoA11yViolations(page);
		});

		test('an organization admin sees a bridge that did not start, and the tenant it has', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'failed-start',
				status: 'failed',
				bridge: 'failed start',
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await expect(findOrganizationTitle(page)).toHaveText(organization.name ?? '');
			await findNavigationLink(page, 'tenants').click();

			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.startFailed);
			await expect(findTenantsStatusDescription(page)).toHaveText(
				words.status.startFailedDescription(words.step.registrations)
			);
			await expect(findConnectedTenants(page)).toHaveCount(1);
			// A bridge has one home tenant, which this one has.
			await expect(findAskHomeConnection(page)).toHaveCount(0);
			await expect(findHomeConnectedNote(page)).toHaveText(words.connect.homeConnected);
			await expect(findAskPartnerConnection(page)).toBeEnabled();
			await expectNoA11yViolations(page);
		});

		test("an organization admin reads, in a tenant's row, the optional permissions that its last session found given", async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'consents',
				status: 'failed',
				bridge: 'failed start',
				admin: { name: 'Olga Fournier', organizationName: 'Acme Industries' }
			});
			const tell = await answerOptionalConsentsOfTenants(page);

			await page.goto(stack.consoleUrl);
			await signInAs(page, getAdmin(organization));
			await findNavigationLink(page, 'tenants').click();

			// No session set the tenant up: the platform tells no permission, and its row has no line for them.
			await expect(findConnectedTenants(page)).toHaveCount(1);
			await expect(findTenantsOptionalConsents(page)).toHaveCount(0);
			const { files, photos, edits } = words.connected.optionalConsentNames;
			// Each read says something other than the one before it, so that the line cannot pass for the
			// answer that the page has not shown yet.
			const reads: readonly { readonly told: readonly string[]; readonly says: string }[] = [
				{
					told: ['files', 'photos', 'edits'],
					says: words.connected.optionalConsents(`${files}, ${photos}, ${edits}`)
				},
				{
					told: ['files', 'photos'],
					says: words.connected.optionalConsents(`${files}, ${photos}`)
				},
				{ told: ['edits'], says: words.connected.optionalConsents(edits) },
				{ told: [], says: words.connected.optionalConsentsNone },
				// A permission of a later platform is one that this build cannot word: it leaves it out.
				{ told: ['files', 'calendars'], says: words.connected.optionalConsents(files) }
			];
			for (const read of reads) {
				tell(read.told);
				await findTenantsRefresh(page).click();
				await expect(findTenantsOptionalConsents(page)).toHaveText(read.says);
			}
			await expectNoA11yViolations(page);
		});

		test('a platform admin opens the tenants of any organization and acts as its admin', async ({
			page,
			request,
			stack
		}) => {
			const organization = await seedOrganization(request, stack, {
				name: 'standin',
				bridge: 'waiting'
			});

			await page.goto(stack.consoleUrl);
			await signInAs(page, stack.persons.platformAdmin);
			await page.goto(`${stack.consoleUrl}organizations/${organization.id}`);
			await findNavigationLink(page, 'tenants').click();

			await expect(findTenantsTitle(page)).toHaveText(words.title);
			await expect(findTenantsStatusLabel(page)).toHaveText(words.status.waiting);
			const asked = await askConnectionUrl(page, findAskPartnerConnection(page));
			await expect(findGivenConnectionUrl(page)).toHaveValue(asked.url);
			await expectNoA11yViolations(page);
		});
	});
}
