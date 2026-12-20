import type { Browser, Locator, Page } from '@playwright/test';

import type { MicrosoftTenant } from '../helpers/microsoft';

// What a tenant admin meets once they follow a connection URL, in a browser of their own: the page
// of the platform, then Microsoft's pages, which the Teams simulator plays, then the platform's page
// that says where the connection stands. They need no Twake account, and the console is not in it.

// The words of the platform's pages, in each language (src/platform/connections/texts.ts).
export const CONNECTION_PAGES = {
	en: { continue: 'Continue to Microsoft', connected: 'Tenant connected' },
	fr: { continue: 'Continuer vers Microsoft', connected: 'Tenant connecté' }
} as const;

export type ConnectionPageLanguage = keyof typeof CONNECTION_PAGES;

export function findConnectedHeading(page: Page, language: ConnectionPageLanguage): Locator {
	return page.getByRole('heading', { name: CONNECTION_PAGES[language].connected, level: 1 });
}

// Microsoft's pages, as the simulator writes them: the account to sign in as, and a button.
function findAccountField(page: Page): Locator {
	return page.getByRole('textbox');
}

export interface TenantAdminWalk {
	readonly language: ConnectionPageLanguage;
	// What the tenant admin does on the consent page: they give it, or decline it.
	readonly decision?: 'accept' | 'decline';
}

// Follows a connection URL as the tenant's administrator does, to the page where the platform says
// the tenant is connected, or to the one that says why it is not. Gives the page, which the caller
// reads and closes with the browser's context.
export async function followConnectionUrl(
	browser: Browser,
	url: string,
	tenant: MicrosoftTenant,
	{ language, decision = 'accept' }: TenantAdminWalk
): Promise<Page> {
	const context = await browser.newContext({ locale: language === 'fr' ? 'fr-FR' : 'en-US' });
	const page = await context.newPage();
	await page.goto(url);
	await page.getByRole('link', { name: CONNECTION_PAGES[language].continue }).click();
	await findAccountField(page).fill(tenant.adminEmail);
	await page.getByRole('button', { name: decision === 'accept' ? 'Accept' : 'Cancel' }).click();
	if (decision === 'accept') {
		await findAccountField(page).fill(tenant.adminEmail);
		await page.getByRole('button', { name: 'Sign in' }).click();
	}
	return page;
}
