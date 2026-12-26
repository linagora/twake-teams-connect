import { describe, expect, it } from 'vitest';
import { CATALOGUES, UPDATE_FAILURES } from '../src/i18n/catalogue.js';
import { LANGUAGES, type Language } from '../src/i18n/languages.js';
import { renderDeclinedPage, renderFailurePage } from '../src/platform/connections/pages.js';
import { makePageText } from './harness/page-text.js';

// What each language calls the URL that a tenant admin opens to update a connected tenant.
const UPDATE_URL: Readonly<Record<Language, RegExp>> = {
	de: /Aktualisierungs-URL/u,
	en: /update URL/u,
	es: /URL de actualización/u,
	fr: /URL de mise à jour/u,
	it: /URL di aggiornamento/u,
	ru: /URL-адреса? обновления/u,
	vi: /URL cập nhật/u
};

describe('the page of a consent that Microsoft did not give to the onboarding app', () => {
	it.each(LANGUAGES)(
		'names, in %s, the role that the account may lack, from either kind of URL',
		(language) => {
			const { setup } = CATALOGUES[language].connection;
			const role = makePageText(language, `${setup.missingRole} ${setup.roles}`);

			expect(renderFailurePage(language, 'consent refused', true).html).toContain(role);
			const declined = renderDeclinedPage(language, 'https://platform.example/consent').html;
			expect(declined).toContain(role);
			expect(declined).toContain(makePageText(language, setup.declinedByHand));
		}
	);

	it.each(LANGUAGES)('says nothing of that role, in %s, of a consent given by hand', (language) => {
		// The consent to the bridge's app takes other roles too, which the guide lists.
		const { setup } = CATALOGUES[language].connection;
		expect(renderFailurePage(language, 'consent refused').html).not.toContain(
			makePageText(language, setup.missingRole)
		);
	});
});

describe('the failures of an update URL', () => {
	// The browser shows them at the address of Microsoft's answer, which is not the URL to open again.
	it.each(LANGUAGES)('name the update URL in %s', (language) => {
		const { failures, updateFailures } = CATALOGUES[language].connection;
		for (const failure of UPDATE_FAILURES) {
			expect(updateFailures[failure].message, failure).toMatch(UPDATE_URL[language]);
		}
		expect(failures['setup running'].message).toMatch(UPDATE_URL[language]);
	});
});
