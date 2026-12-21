import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
	answerEntryChange,
	changeAllowlistRead,
	withDirectory
} from '../helpers/allowlist-answers';
import { ALLOWLIST_TEXTS } from '../helpers/allowlist-texts';
import { expect, expectNoA11yViolations, test } from '../helpers/fixtures';
import { TEXTS } from '../helpers/texts';
import { findNavigationLink } from '../pages/console';
import {
	findAddCancel,
	findAllowlistAdd,
	findAllowlistBridgeNotice,
	findAllowlistDirectoryNotice,
	findAllowlistFailure,
	findAllowlistOutcome,
	findAllowlistTable,
	findDialog,
	findEntryAddressInput,
	findEntryEdit,
	findEntryLink,
	findEntryRemove,
	findEntrySubmit,
	findRemoveConfirm,
	findSearchInput,
	findSearchPick,
	findSearchResults,
	findSearchSubmit,
	openAllowlist
} from '../pages/allowlist';
import { signInAs } from '../pages/sso';

// The screens of the allowlist, in French, on a desktop 1440 CSS px wide, as the stack's fakes give
// them: not a journey, since the journeys assert what the screens hold, but what a person who has
// to judge them looks at. The desktop project runs it when E2E_SCREENSHOT_DIR names where to write
// them, as `E2E_SCREENSHOT_DIR=/some/folder npx playwright test screenshots --project=desktop`.
const texts = ALLOWLIST_TEXTS.fr;
const common = TEXTS.fr;

function getScreenshotFolder(): string {
	const folder = process.env['E2E_SCREENSHOT_DIR'];
	if (folder === undefined) throw new Error('E2E_SCREENSHOT_DIR names where to write them');
	return folder;
}

test.describe('the screenshots of the allowlist screens', () => {
	test.use({ locale: common.tag, timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });
	// The bridge applies the one change that a screen shows by starting again.
	test.setTimeout(180_000);

	// Shoots the page once it has come to rest: axe, which every screen passes, reads it first.
	const shoot = async (page: Page, name: string, isFullPage = false): Promise<void> => {
		await expectNoA11yViolations(page);
		const folder = getScreenshotFolder();
		await mkdir(folder, { recursive: true });
		await page.screenshot({ path: join(folder, `allowlist-${name}.png`), fullPage: isFullPage });
	};

	test('the allowlist, its forms and its questions', async ({ page, stack }) => {
		const { homeTenant, partnerTenant } = stack.allowlist;
		const { linked, unlinked, left, family } = stack.allowlist.people;
		const added = stack.allowlist.people.toAdd.fr;
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.allowlistAdmin);
		await findNavigationLink(page, 'allowlist').click();
		await expect(findAllowlistTable(page)).toBeVisible();
		await expect(findEntryLink(page, linked.matrixUserId, partnerTenant.id)).toHaveText(
			texts.linkBrokenAtStackTime
		);
		await shoot(page, 'list', true);

		// The search, a page of it.
		await findAllowlistAdd(page).click();
		await findSearchInput(page).fill(family.search);
		await findSearchSubmit(page).click();
		await expect(findSearchResults(page)).toHaveCount(10);
		await shoot(page, 'search');

		// The person picked, with their address and every tenant.
		await findSearchInput(page).fill(added.name);
		await findSearchSubmit(page).click();
		await expect(findSearchResults(page)).toHaveCount(1);
		await findSearchPick(page, added.matrixUserId).click();
		await expect(findEntryAddressInput(page)).toHaveValue(added.mail);
		await shoot(page, 'add');
		await findAddCancel(page).click();
		await expect(findDialog(page)).toHaveCount(0);

		// An entry's form, which the bridge refuses once an address another entry has is typed.
		await findEntryEdit(page, unlinked.matrixUserId).click();
		await expect(findEntryAddressInput(page)).toHaveValue(unlinked.mail);
		await shoot(page, 'edit');
		await findEntryAddressInput(page).fill(linked.mail);
		await findEntrySubmit(page).click();
		await expect(findAllowlistFailure(page)).toContainText(texts.emailTaken);
		await shoot(page, 'refused');
		await page.keyboard.press('Escape');
		await expect(findDialog(page)).toHaveCount(0);

		// The question that a removal asks about a person whom the directory no longer lists.
		await findEntryRemove(page, left.matrixUserId).click();
		await expect(findDialog(page)).toContainText(texts.removal.left);
		await shoot(page, 'remove');
		await page.keyboard.press('Escape');
		await expect(findDialog(page)).toHaveCount(0);

		// What the screen says once the bridge applied an addition, which the removal then undoes.
		await findAllowlistAdd(page).click();
		await findSearchInput(page).fill(added.name);
		await findSearchSubmit(page).click();
		await findSearchPick(page, added.matrixUserId).click();
		await findEntrySubmit(page).click();
		await expect(findDialog(page)).toHaveCount(0, { timeout: 90_000 });
		await expect(findAllowlistOutcome(page)).toContainText(texts.outcome.added(added.name));
		await expect(findEntryLink(page, added.matrixUserId, homeTenant.id)).toHaveText(
			texts.linkNotMade
		);
		await shoot(page, 'saved', true);
		await findEntryRemove(page, added.matrixUserId).click();
		await findRemoveConfirm(page).click();
		await expect(findDialog(page)).toHaveCount(0, { timeout: 90_000 });
	});

	test('the allowlist when the directory does not answer, and a change that the bridge did not take', async ({
		page,
		stack
	}) => {
		const { unlinked } = stack.allowlist.people;
		await changeAllowlistRead(page, withDirectory('unavailable'));
		await answerEntryChange(page, {
			status: 502,
			body: { error: 'failed', step: 'restart', saved: true }
		});
		await openAllowlist(page, stack, stack.persons.allowlistAdmin);
		await expect(findAllowlistDirectoryNotice(page)).toHaveText(texts.directory.unavailable);
		await shoot(page, 'directory', true);

		await findEntryEdit(page, unlinked.matrixUserId).click();
		await findEntrySubmit(page).click();
		await expect(findAllowlistFailure(page)).toContainText(texts.failure.stepSaved);
		await shoot(page, 'not-restarted');
	});

	test('the allowlist of an organization whose bridge waits for its home tenant', async ({
		page,
		stack
	}) => {
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.organizationAdmin);
		await findNavigationLink(page, 'allowlist').click();
		await expect(findAllowlistBridgeNotice(page)).toHaveText(texts.bridgeWaiting);

		await shoot(page, 'waiting');
	});
});
