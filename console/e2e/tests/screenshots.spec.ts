import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, test } from '../helpers/fixtures';
import { TEXTS } from '../helpers/texts';
import {
	findAdmins,
	findBridgeNone,
	findBridgeState,
	findHomeTitle,
	findOrganizationForbiddenTitle,
	findOrganizationTitle
} from '../pages/console';
import { signInAs } from '../pages/sso';

// The screens of the organization, in French, on a desktop 1440 CSS px wide, as the stack's fakes
// give them: not a journey, since nothing is asserted of them that the journeys do not assert,
// but what a person who has to judge the screens looks at. The desktop project runs it when
// E2E_SCREENSHOT_DIR names where to write them, as
// `E2E_SCREENSHOT_DIR=/some/folder npx playwright test screenshots`.
const texts = TEXTS.fr;

function getScreenshotFolder(): string {
	const folder = process.env['E2E_SCREENSHOT_DIR'];
	if (folder === undefined) throw new Error('E2E_SCREENSHOT_DIR names where to write them');
	return folder;
}

test.describe('the screenshots of the organization screens', () => {
	test.use({ locale: texts.tag, viewport: { width: 1440, height: 900 } });

	const shoot = async (page: Page, name: string): Promise<void> => {
		const folder = getScreenshotFolder();
		await mkdir(folder, { recursive: true });
		await page.screenshot({ path: join(folder, `organization-${name}.png`), fullPage: true });
	};

	test('an organization admin, whose bridge waits for its home tenant', async ({ page, stack }) => {
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.organizationAdmin);
		await expect(findBridgeState(page)).toHaveText(texts.organizations.bridge.waiting);
		await expect(findAdmins(page)).toHaveCount(4);

		await shoot(page, 'overview');
	});

	test('an organization admin, whose organization has no bridge yet', async ({ page, stack }) => {
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.otherOrganizationAdmin);
		await expect(findBridgeNone(page)).toBeVisible();

		await shoot(page, 'no-bridge');
	});

	test('an organization admin turned away from another organization', async ({ page, stack }) => {
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.otherOrganizationAdmin);
		await expect(findOrganizationTitle(page)).toBeVisible();
		await page.goto(`${stack.consoleUrl}organizations/${stack.directoryOrganizations.own.id}`);
		await expect(findOrganizationForbiddenTitle(page)).toBeVisible();

		await shoot(page, 'forbidden');
	});

	test('a platform admin, who opens an organization by its address', async ({ page, stack }) => {
		await page.goto(stack.consoleUrl);
		await signInAs(page, stack.persons.platformAdmin);
		await expect(findHomeTitle(page)).toBeVisible();
		await page.goto(`${stack.consoleUrl}organizations/${stack.directoryOrganizations.own.id}`);
		await expect(findBridgeState(page)).toBeVisible();

		await shoot(page, 'platform-admin');
	});
});
