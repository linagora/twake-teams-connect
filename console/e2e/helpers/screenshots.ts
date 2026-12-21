import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

// Where the specs that take screenshots write them: the folder E2E_SCREENSHOT_DIR names.
export function getScreenshotFolder(): string {
	const folder = process.env['E2E_SCREENSHOT_DIR'];
	if (folder === undefined) throw new Error('E2E_SCREENSHOT_DIR names where to write them');
	return folder;
}

export interface ScreenshotOptions {
	// The whole page, or the window alone: a dialog's backdrop covers the window, not the page.
	readonly fullPage?: boolean;
}

export async function writeScreenshot(
	page: Page,
	file: string,
	{ fullPage = true }: ScreenshotOptions = {}
): Promise<void> {
	const folder = getScreenshotFolder();
	await mkdir(folder, { recursive: true });
	await page.screenshot({ path: join(folder, file), fullPage });
}
