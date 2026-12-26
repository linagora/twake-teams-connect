import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { makePage, sendPage } from '../src/infra/pages.js';
import { renderFailurePage } from '../src/platform/connections/pages.js';
import { LANGUAGES, type Language } from './harness/languages.js';
import { makePagePolicy, readStylesheet, VIEWPORT_ELEMENT } from './harness/page-look.js';
import { makePageText } from './harness/page-text.js';

// How the pages of the bridge look, and what their headers let a browser do. No Docker: the pages are sent
// from their texts.

const TWAKE_CHAT_URL = 'https://chat.example.com/?from=teams&to=home';

describe('the look of a page of the bridge', () => {
	it("is that of a tenant admin's page in each language: at the width of the screen, with the same stylesheet, the only thing its policy lets a browser use, and in no frame", async () => {
		const app = Fastify();
		app.get('/:language', (request, reply) => {
			const { language } = request.params as { language: Language };
			return sendPage(reply, makePage(language, 410, CATALOGUES[language].signIn.unknownUrl));
		});
		try {
			for (const language of LANGUAGES) {
				const { title, message } = CATALOGUES[language].signIn.unknownUrl;
				const page = await app.inject(`/${language}`);
				const ofTenantAdmin = renderFailurePage(language, 'unknown').html;

				expect(page.statusCode, language).toBe(410);
				expect(page.body, language).toContain(VIEWPORT_ELEMENT);
				expect(readStylesheet(page.body), language).toBe(readStylesheet(ofTenantAdmin));
				expect(page.body, language).toContain(`<h1>${makePageText(language, title)}</h1>`);
				expect(page.body, language).toContain(`<p>${makePageText(language, message)}</p>`);
				expect(page.body, language).not.toContain('<a ');
				expect(page.headers, language).toMatchObject({
					'content-type': 'text/html; charset=utf-8',
					'content-language': language,
					vary: 'accept-language',
					'cache-control': 'no-store',
					'referrer-policy': 'no-referrer',
					'content-security-policy': makePagePolicy(page.body),
					'x-content-type-options': 'nosniff',
					'x-frame-options': 'DENY'
				});
			}
		} finally {
			await app.close();
		}
	});

	it("shows the way back to Twake Chat as the button of a tenant admin's page, in each language", async () => {
		const app = Fastify();
		app.get('/:language', (request, reply) => {
			const { language } = request.params as { language: Language };
			const text = CATALOGUES[language].signIn.linked('Contoso');
			return sendPage(reply, makePage(language, 200, text, TWAKE_CHAT_URL));
		});
		try {
			for (const language of LANGUAGES) {
				const label = makePageText(language, CATALOGUES[language].common.backToTwakeChat);
				const page = await app.inject(`/${language}`);

				expect(page.body, language).toContain(
					`<a class="continue" href="https://chat.example.com/?from=teams&amp;to=home">${label}</a>`
				);
			}
		} finally {
			await app.close();
		}
	});
});
