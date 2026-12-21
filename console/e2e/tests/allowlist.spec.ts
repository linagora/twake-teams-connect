import { ALLOWLIST_TEXTS } from '../helpers/allowlist-texts';
import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { LOCALES, TEXTS } from '../helpers/texts';
import { findNavigationLink, findOrganizationTitle } from '../pages/console';
import {
	findAddBack,
	findAddCancel,
	findAllowlistAdd,
	findAllowlistBridgeNotice,
	findAllowlistFailure,
	findAllowlistOutcome,
	findAllowlistRefresh,
	findAllowlistTable,
	findAllowlistTitle,
	findDialog,
	findEditCancel,
	findEntry,
	findEntryAddress,
	findEntryAddressError,
	findEntryAddressInput,
	findEntryEdit,
	findEntryLeft,
	findEntryLink,
	findEntryName,
	findEntryPerson,
	findEntryProgress,
	findEntryRemove,
	findEntrySubmit,
	findEntryTenant,
	findEntryTenantsError,
	findRemoveCancel,
	findRemoveConfirm,
	findRemoveLeft,
	findRemoveProgress,
	findSearchAlready,
	findSearchError,
	findSearchInput,
	findSearchMore,
	findSearchPick,
	findSearchResults,
	findSearchStatus,
	findSearchSubmit,
	openAllowlist
} from '../pages/allowlist';

// A bridge applies each change by starting again, which takes seconds, and the journeys that run at
// once on the one organization wait for one another's.
const BRIDGE_APPLIES_MS = 90_000;

for (const locale of LOCALES) {
	const texts = ALLOWLIST_TEXTS[locale];
	const common = TEXTS[locale];

	test.describe(`in ${locale}`, () => {
		// The links' times are written in UTC.
		test.use({ locale: common.tag, timezoneId: 'UTC' });

		test("an organization admin reads the allowlist: each person's address, tenants and links, and the people the directory no longer lists", async ({
			page,
			stack
		}) => {
			const { allowlist } = stack;
			const { homeTenant, partnerTenant, organization } = allowlist;
			const { linked, unlinked, guest, left } = allowlist.people;

			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			await expect(page).toHaveURL(`${stack.consoleUrl}organizations/${organization.id}/allowlist`);
			await expect(findAllowlistTitle(page)).toHaveText(texts.title);
			await expect(page).toHaveTitle(texts.windowTitle(organization.name));
			await expect(findNavigationLink(page, 'allowlist')).toHaveText(texts.navigation);
			await expect(findNavigationLink(page, 'allowlist')).toHaveAttribute('aria-current', 'page');
			// A person whose link in the home tenant is made and whose link in the partner tenant broke.
			await expect(findEntryName(page, linked.matrixUserId)).toHaveText(linked.name);
			await expect(findEntry(page, linked.matrixUserId)).toContainText(
				texts.account(linked.matrixUserId)
			);
			await expect(findEntryAddress(page, linked.matrixUserId)).toHaveText(linked.mail);
			await expect(findEntryLink(page, linked.matrixUserId, homeTenant.id)).toHaveText(
				texts.linkMade
			);
			await expect(findEntryLink(page, linked.matrixUserId, partnerTenant.id)).toHaveText(
				texts.linkBrokenAtStackTime
			);
			// One who has made none.
			await expect(findEntryLink(page, unlinked.matrixUserId, homeTenant.id)).toHaveText(
				texts.linkNotMade
			);
			await expect(findEntryLink(page, unlinked.matrixUserId, partnerTenant.id)).toHaveText(
				texts.linkNotMade
			);
			// One whose address is that of a guest account, in the partner tenant alone.
			await expect(findEntryAddress(page, guest.matrixUserId)).toHaveText(guest.guestMail);
			await expect(findEntryLink(page, guest.matrixUserId, partnerTenant.id)).toHaveText(
				texts.linkNotMade
			);
			await expect(findEntryLink(page, guest.matrixUserId, homeTenant.id)).toHaveCount(0);
			// One whom the directory no longer lists, flagged, who comes first.
			await expect(findEntryLeft(page, left.matrixUserId)).toHaveText(texts.left);
			await expect(findEntryName(page, left.matrixUserId)).toHaveText(left.matrixUserId);
			await expect(findAllowlistTable(page).getByRole('row').nth(1)).toHaveAttribute(
				'data-testid',
				`entry-${left.matrixUserId}`
			);
			await expect(findAllowlistAdd(page)).toHaveText(texts.add);
			await expect(findEntryEdit(page, linked.matrixUserId)).toHaveText(texts.editButton);
			await expect(findEntryRemove(page, linked.matrixUserId)).toHaveText(texts.removeButton);
			// The page does not scroll sideways: the table does, in a region of its own.
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				await page.evaluate(() => window.innerWidth)
			);
			await expectNoA11yViolations(page);

			// A person who watches the links asks for them again without leaving the screen.
			const reread = page.waitForResponse(
				(response) =>
					response.url().endsWith(`/organizations/${organization.id}/allowlist`) &&
					response.request().method() === 'GET'
			);
			await findAllowlistRefresh(page).click();
			expect((await reread).status()).toBe(200);
			await expect(findEntryLink(page, linked.matrixUserId, homeTenant.id)).toHaveText(
				texts.linkMade
			);
		});

		test('an organization admin searches the directory a page at a time, and sees whom the allowlist has and whose account is disabled', async ({
			page,
			stack
		}) => {
			const { disabled, linked, family } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();
			await expect(findDialog(page)).toBeVisible();
			await expect(findDialog(page)).toContainText(texts.search.title);
			await expect(findSearchInput(page)).toBeFocused();
			await expect(findSearchInput(page)).toHaveAccessibleName(texts.search.label);
			await expect(findSearchSubmit(page)).toHaveText(texts.search.submit);

			// A search needs two characters, said where it is typed.
			await findSearchInput(page).fill('m');
			await findSearchSubmit(page).click();
			await expect(findSearchError(page)).toHaveText(texts.search.problem);
			await expectNoA11yViolations(page);

			// Typed instead, the text is searched by itself: ten people of twelve, then the twelve.
			await findSearchInput(page).fill(family.search);
			await expect(findSearchError(page)).toHaveCount(0);
			await expect(findSearchResults(page)).toHaveCount(10);
			await expect(findSearchStatus(page)).toHaveText(texts.search.results(10));
			await expect(findSearchMore(page)).toHaveText(texts.search.more);
			await expectNoA11yViolations(page);
			await findSearchMore(page).click();
			await expect(findSearchResults(page)).toHaveCount(family.size);
			await expect(findSearchStatus(page)).toHaveText(texts.search.results(family.size));
			await expect(findSearchMore(page)).toHaveCount(0);

			// Whom the allowlist has is not offered again; a disabled account is told as such.
			await findSearchInput(page).fill(linked.name);
			await findSearchSubmit(page).click();
			await expect(findSearchAlready(page, linked.matrixUserId)).toHaveText(texts.search.already);
			await expect(findSearchPick(page, linked.matrixUserId)).toHaveCount(0);
			await findSearchInput(page).fill(disabled.name);
			await findSearchSubmit(page).click();
			await expect(findSearchPick(page, disabled.matrixUserId)).toBeVisible();
			await expect(findDialog(page)).toContainText(texts.disabled);
			await findSearchInput(page).fill('zzzzzz');
			await findSearchSubmit(page).click();
			await expect(findSearchStatus(page)).toHaveText(texts.search.none);
			await expectNoA11yViolations(page);

			await findAddCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findAllowlistAdd(page)).toBeFocused();
		});

		test('an organization admin picks a person, who comes with their directory address and every tenant, then goes back or leaves', async ({
			page,
			stack
		}) => {
			const { homeTenant, partnerTenant } = stack.allowlist;
			const person = stack.allowlist.people.toPick;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findAllowlistAdd(page).click();
			await findSearchInput(page).fill(person.mail);
			await expect(findSearchPick(page, person.matrixUserId)).toHaveText(texts.search.pick);

			await findSearchPick(page, person.matrixUserId).click();

			await expect(findDialog(page)).toContainText(texts.form.addTitle(person.name));
			await expect(findDialog(page)).toContainText(texts.form.address);
			await expect(findDialog(page)).toContainText(texts.form.addressHint);
			await expect(findEntryPerson(page)).toContainText(texts.account(person.matrixUserId));
			await expect(findEntrySubmit(page)).toHaveText(texts.form.submitAdd);
			await expect(findAddBack(page)).toHaveText(texts.form.back);
			await expect(findAddCancel(page)).toHaveText(texts.form.cancel);
			await expect(findEntryAddressInput(page)).toBeFocused();
			await expect(findEntryAddressInput(page)).toHaveValue(person.mail);
			await expect(findEntryTenant(page, homeTenant.id)).toBeChecked();
			await expect(findEntryTenant(page, partnerTenant.id)).toBeChecked();
			await expectNoA11yViolations(page);

			// Nothing is asked of the platform until they confirm: an address that is none, and no tenant,
			// are said where they are typed.
			await findEntryAddressInput(page).fill('not an address');
			await findEntryTenant(page, homeTenant.id).uncheck();
			await findEntryTenant(page, partnerTenant.id).uncheck();
			await findEntrySubmit(page).click();
			await expect(findEntryAddressError(page)).toHaveText(texts.form.problemAddress);
			await findEntryAddressInput(page).fill(person.mail);
			await findEntrySubmit(page).click();
			await expect(findEntryTenantsError(page)).toHaveText(texts.form.problemTenants);
			await expectNoA11yViolations(page);

			await findAddBack(page).click();
			await expect(findSearchInput(page)).toBeFocused();
			await findAddCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findEntry(page, person.matrixUserId)).toHaveCount(0);
		});

		test('an organization admin opens the form of an entry and the question of its removal, and leaves them as they were', async ({
			page,
			stack
		}) => {
			const { homeTenant, partnerTenant } = stack.allowlist;
			const { linked, guest, left } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);

			// The entry as it is: its address and the tenants it names.
			await findEntryEdit(page, guest.matrixUserId).click();
			await expect(findDialog(page)).toContainText(texts.form.editTitle(guest.name));
			await expect(findEntrySubmit(page)).toHaveText(texts.form.submitEdit);
			await expect(findEditCancel(page)).toHaveText(texts.form.cancel);
			await expect(findEntryAddressInput(page)).toHaveValue(guest.guestMail);
			await expect(findEntryTenant(page, partnerTenant.id)).toBeChecked();
			await expect(findEntryTenant(page, homeTenant.id)).not.toBeChecked();
			await expectNoA11yViolations(page);
			await findEditCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findEntryEdit(page, guest.matrixUserId)).toBeFocused();

			// A removal says that the links end, and that the directory no longer lists whom it names.
			await findEntryRemove(page, linked.matrixUserId).click();
			await expect(findDialog(page)).toContainText(texts.removal.title(linked.name));
			await expect(findDialog(page)).toContainText(texts.removal.warning);
			await expect(findRemoveConfirm(page)).toHaveText(texts.removal.submit);
			await expect(findRemoveCancel(page)).toHaveText(texts.removal.cancel);
			await expect(findRemoveLeft(page)).toHaveCount(0);
			await findRemoveCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
			await findEntryRemove(page, left.matrixUserId).click();
			await expect(findDialog(page)).toContainText(texts.removal.titleUnnamed);
			await expect(findDialog(page)).toContainText(texts.account(left.matrixUserId));
			await expect(findRemoveLeft(page)).toHaveText(texts.removal.left);
			await expectNoA11yViolations(page);
			await findRemoveCancel(page).click();
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findEntry(page, left.matrixUserId)).toBeVisible();
		});

		test('the keyboard alone searches the directory, picks a person, corrects the form, and leaves each dialog for where it was', async ({
			page,
			stack
		}) => {
			const { toPick, guest, left } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			// The button is disabled, and takes no focus, until the platform has given the allowlist.
			await expect(findAllowlistAdd(page)).toBeEnabled();

			// The search opens on its field, takes a name and the Enter key, and offers the person.
			await findAllowlistAdd(page).focus();
			await page.keyboard.press('Enter');
			await expect(findSearchInput(page)).toBeFocused();
			await page.keyboard.type(toPick.name);
			await page.keyboard.press('Enter');
			await expect(findSearchPick(page, toPick.matrixUserId)).toBeVisible();
			await findSearchPick(page, toPick.matrixUserId).focus();
			await page.keyboard.press('Enter');

			// The form opens on the address, which a wrong one leaves with the focus and the reason.
			await expect(findEntryAddressInput(page)).toBeFocused();
			await findEntryAddressInput(page).fill('');
			await page.keyboard.type('not an address');
			await page.keyboard.press('Enter');
			await expect(findEntryAddressError(page)).toHaveText(texts.form.problemAddress);
			await expect(findEntryAddressInput(page)).toBeFocused();

			// The Escape key leaves for the button that opened the dialog.
			await page.keyboard.press('Escape');
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findAllowlistAdd(page)).toBeFocused();

			// The change and the removal of an entry are as near the keyboard.
			await findEntryEdit(page, guest.matrixUserId).focus();
			await page.keyboard.press('Enter');
			await expect(findEntryAddressInput(page)).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findEntryEdit(page, guest.matrixUserId)).toBeFocused();
			await findEntryRemove(page, left.matrixUserId).focus();
			await page.keyboard.press('Enter');
			await expect(findDialog(page)).toContainText(texts.removal.warning);
			await page.keyboard.press('Escape');
			await expect(findDialog(page)).toHaveCount(0);
			await expect(findEntryRemove(page, left.matrixUserId)).toBeFocused();
		});

		test("the bridge's refusal is said in the person's language, and the form stays to correct", async ({
			page,
			stack
		}) => {
			const { linked, unlinked } = stack.allowlist.people;
			await openAllowlist(page, stack, stack.persons.allowlistAdmin);
			await findEntryEdit(page, unlinked.matrixUserId).click();

			// Another entry has this address.
			await findEntryAddressInput(page).fill(linked.mail);
			await findEntrySubmit(page).click();

			await expect(findAllowlistFailure(page)).toContainText(texts.refusedTitle);
			await expect(findAllowlistFailure(page)).toContainText(texts.emailTaken);
			await expect(findEntryAddressInput(page)).toHaveValue(linked.mail);
			await expectNoA11yViolations(page);
			await findEditCancel(page).click();
			await expect(findEntryAddress(page, unlinked.matrixUserId)).toHaveText(unlinked.mail);
		});

		test('an organization admin whose bridge waits for its home tenant, or who has none, is told that people are added once it runs', async ({
			page,
			stack
		}) => {
			await openAllowlist(page, stack, stack.persons.organizationAdmin);

			await expect(findAllowlistTitle(page)).toHaveText(texts.title);
			await expect(findAllowlistBridgeNotice(page)).toHaveText(texts.bridgeWaiting);
			await expect(findAllowlistAdd(page)).toBeDisabled();
			await expect(findAllowlistTable(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		test('an organization admin whose organization has no bridge is told so', async ({
			page,
			stack
		}) => {
			await openAllowlist(page, stack, stack.persons.otherOrganizationAdmin);

			await expect(findAllowlistBridgeNotice(page)).toHaveText(texts.bridgeNone);
			await expect(findAllowlistAdd(page)).toBeDisabled();
			await expect(findOrganizationTitle(page)).toHaveCount(0);
			await expectNoA11yViolations(page);
		});

		// The bridge applies each change by starting again: the writes run once, on a desktop
		// (playwright.config.ts leaves `@writes` out of the other projects), and the journeys above run
		// on each.
		test(
			'an organization admin adds a person, sees their link not made, changes their tenants and removes them',
			{ tag: '@writes' },
			async ({ page, stack }) => {
				test.setTimeout(BRIDGE_APPLIES_MS * 3);
				const { homeTenant, partnerTenant } = stack.allowlist;
				const person = stack.allowlist.people.toAdd[locale];
				await openAllowlist(page, stack, stack.persons.allowlistAdmin);
				await expect(findEntry(page, person.matrixUserId)).toHaveCount(0);

				// Added with what the directory gives, and what the bridge restarted with, and when.
				await findAllowlistAdd(page).click();
				await findSearchInput(page).fill(person.name);
				await expect(findSearchResults(page)).toHaveCount(1);
				await findSearchPick(page, person.matrixUserId).click();
				await findEntrySubmit(page).click();
				// The person is told that the bridge restarts, which takes seconds.
				await expect(findEntryProgress(page)).toHaveText(texts.form.progress);
				await expect(findDialog(page)).toHaveCount(0, { timeout: BRIDGE_APPLIES_MS });
				await expect(findAllowlistOutcome(page)).toContainText(texts.outcome.added(person.name));
				await expect(findEntryName(page, person.matrixUserId)).toHaveText(person.name);
				await expect(findEntryAddress(page, person.matrixUserId)).toHaveText(person.mail);
				await expect(findEntryLink(page, person.matrixUserId, homeTenant.id)).toHaveText(
					texts.linkNotMade
				);
				await expect(findEntryLink(page, person.matrixUserId, partnerTenant.id)).toHaveText(
					texts.linkNotMade
				);
				await expect(findAllowlistAdd(page)).toBeFocused();
				await expectNoA11yViolations(page);

				// Changed: the address of a guest account, in the partner tenant alone.
				const guestMail = `guest.${person.mail.replace('@umbrella.', '@wayne.')}`;
				await findEntryEdit(page, person.matrixUserId).click();
				await findEntryTenant(page, homeTenant.id).uncheck();
				await findEntryAddressInput(page).fill(guestMail);
				await findEntrySubmit(page).click();
				await expect(findDialog(page)).toHaveCount(0, { timeout: BRIDGE_APPLIES_MS });
				await expect(findAllowlistOutcome(page)).toContainText(texts.outcome.changed(person.name));
				await expect(findEntryAddress(page, person.matrixUserId)).toHaveText(guestMail);
				await expect(findEntryLink(page, person.matrixUserId, partnerTenant.id)).toHaveText(
					texts.linkNotMade
				);
				await expect(findEntryLink(page, person.matrixUserId, homeTenant.id)).toHaveCount(0);
				await expectNoA11yViolations(page);

				// Removed, after being told that their links end.
				await findEntryRemove(page, person.matrixUserId).click();
				await expect(findDialog(page)).toContainText(texts.removal.warning);
				await findRemoveConfirm(page).click();
				await expect(findRemoveProgress(page)).toHaveText(texts.removal.progress);
				await expect(findDialog(page)).toHaveCount(0, { timeout: BRIDGE_APPLIES_MS });
				await expect(findAllowlistOutcome(page)).toContainText(texts.outcome.removed(person.name));
				await expect(findEntry(page, person.matrixUserId)).toHaveCount(0);
				await expect(findAllowlistAdd(page)).toBeFocused();
				await expectNoA11yViolations(page);
			}
		);
	});
}
