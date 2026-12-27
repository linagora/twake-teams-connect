import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	renderConnectedPage,
	renderConnectPage,
	type ConnectPageView
} from '../src/platform/connections/pages.js';
import { CONNECTION_ROLES } from '../src/platform/schema.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';

// What the pages of a connection URL tell a tenant admin of the people whom the organization chose with it
// (#511), before they sign in and once they connected their tenant by hand, in each language. No Docker: the
// pages are rendered from their views.

const ADDRESSES = ['ada@elsewhere.test', 'o<brien@elsewhere.test'];
const LIST =
	'<ul><li><code>ada@elsewhere.test</code></li><li><code>o&lt;brien@elsewhere.test</code></li></ul>';
const SETUP = { continuePath: '/connect/token/setup', byHandPath: '/connect/token/consent' };

function makeView(overrides: Partial<ConnectPageView>): ConnectPageView {
	return {
		organization: 'org.example.com',
		role: 'partner',
		expiresAt: new Date('2027-01-05T10:00:00.000Z'),
		addresses: ADDRESSES,
		continuePath: '/connect/token/consent',
		setup: SETUP,
		...overrides
	};
}

function renderByHandPage(
	language: (typeof LANGUAGES)[number],
	role: (typeof CONNECTION_ROLES)[number],
	addresses: readonly string[]
): string {
	return renderConnectedPage(language, {
		organization: 'org.example.com',
		role,
		tenantName: 'Fabrikam Partners',
		progress: 'restarting',
		addresses,
		appId: '00000000-0000-0000-0000-00000000a001'
	}).html;
}

describe("the connection URL's pages and the people whom the organization chose", () => {
	it('lists their addresses after what the session does for them, before the button that starts it, in each role and language', () => {
		for (const language of LANGUAGES) {
			const { setup } = CATALOGUES[language].connection;
			for (const role of CONNECTION_ROLES) {
				const { html } = renderConnectPage(language, makeView({ role }));
				const intro = `<p>${makePageText(language, setup.peopleIntro[role])}</p>`;

				expect(html, `${language} ${role}`).toContain(`${intro}\n${LIST}`);
				expect(html.indexOf(LIST), `${language} ${role}`).toBeLessThan(
					html.indexOf(SETUP.continuePath)
				);
			}
		}
	});

	it('lists them after the steps left to the tenant admin where the platform sets no tenant up', () => {
		for (const language of LANGUAGES) {
			const { peopleByHand } = CATALOGUES[language].connection;
			const { html } = renderConnectPage(language, makeView({ setup: null }));

			expect(html, language).toContain(`<p>${makePageText(language, peopleByHand)}</p>\n${LIST}`);
		}
	});

	it('lists them again beside the steps left, once the tenant is connected by hand', () => {
		for (const language of LANGUAGES) {
			const { assignGuestsStep, assignStep, peopleByHand } = CATALOGUES[language].connection;
			for (const role of CONNECTION_ROLES) {
				const html = renderByHandPage(language, role, ADDRESSES);
				const lastStep = makePageText(language, role === 'home' ? assignStep : assignGuestsStep);

				expect(html, `${language} ${role}`).toContain(
					`<li>${lastStep}</li></ol>\n<p>${makePageText(language, peopleByHand)}</p>\n${LIST}`
				);
			}
		}
	});

	it('says nothing of people where the URL names nobody', () => {
		for (const language of LANGUAGES) {
			const { peopleByHand, setup } = CATALOGUES[language].connection;
			for (const role of CONNECTION_ROLES) {
				for (const links of [SETUP, null]) {
					const { html } = renderConnectPage(
						language,
						makeView({ role, setup: links, addresses: [] })
					);

					for (const text of [peopleByHand, setup.peopleIntro.home, setup.peopleIntro.partner]) {
						expect(html, `${language} ${role}`).not.toContain(makePageText(language, text));
					}
					expect(html, `${language} ${role}`).not.toContain('elsewhere.test');
				}
				expect(renderByHandPage(language, role, []), `${language} ${role}`).not.toContain(
					makePageText(language, peopleByHand)
				);
			}
		}
	});
});
