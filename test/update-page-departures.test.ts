import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { renderSetupPage, renderUpdatePage } from '../src/platform/connections/pages.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';

// What the pages say of the people who left, in each language. No Docker: the pages are rendered from
// their views.

const EXPIRES_AT = new Date('2027-01-05T10:00:00.000Z');

function makeUpdateView(addresses: readonly string[], departures: readonly string[]) {
	return {
		organization: 'org.example.com',
		role: 'partner',
		expiresAt: EXPIRES_AT,
		addresses,
		departures,
		guests: [],
		guestsDigest: null,
		isListChanged: false,
		consentsOffered: [],
		consentsGiven: [],
		scopes: ['User.Read'],
		continuePath: '/connect/token/setup'
	} as const;
}

function makeSetupView(overrides: Partial<SetupPageView>): SetupPageView {
	return {
		organization: 'org.example.com',
		role: 'partner',
		tenantName: 'Fabrikam Partners',
		kind: 'update',
		bridgeProgress: null,
		appId: '00000000-0000-0000-0000-00000000a001',
		state: 'ended',
		plan: ['application', 'grant', 'invitation', 'assignment', 'requirement', 'cleanup'],
		done: ['application', 'grant', 'invitation', 'assignment', 'requirement', 'cleanup'],
		left: [],
		running: null,
		failedStep: null,
		refusal: null,
		isBridgeRemoved: false,
		named: 0,
		invited: 0,
		assigned: 0,
		unassigned: 0,
		kept: 0,
		deleted: 0,
		guestsKept: 0,
		optionalConsents: [],
		people: [],
		finishUrl: null,
		...overrides
	};
}

describe("the update page's list of the changes waiting", () => {
	it('lists the accounts that left with what the session does for them, in each language, and says no change waits only where nobody is added or has left', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const departing = renderUpdatePage(
				language,
				makeUpdateView([], ['gone@elsewhere.test'])
			).html;
			const both = renderUpdatePage(
				language,
				makeUpdateView(['new@elsewhere.test'], ['gone@elsewhere.test'])
			).html;
			const nobody = renderUpdatePage(language, makeUpdateView([], [])).html;

			expect(departing, language).toContain(makePageText(language, update.leftIntro));
			expect(departing, language).toContain('<li><code>gone@elsewhere.test</code></li>');
			expect(departing, language).not.toContain(makePageText(language, update.noChanges));
			expect(both, language).toContain(makePageText(language, update.changesIntro.partner));
			expect(both, language).toContain(makePageText(language, update.leftIntro));
			expect(nobody, language).toContain(makePageText(language, update.noChanges));
			expect(nobody, language).not.toContain(makePageText(language, update.leftIntro));
		}
	});
});

describe('the page that follows a session that removed assignments', () => {
	it('counts the assignments removed and the accounts kept, in each language, where it did either, and says nothing of either where it did neither', () => {
		for (const language of LANGUAGES) {
			const { progress } = CATALOGUES[language].connection.setup;
			const both = renderSetupPage(language, makeSetupView({ unassigned: 3, kept: 2 })).html;
			const neither = renderSetupPage(language, makeSetupView({})).html;
			const running = renderSetupPage(
				language,
				makeSetupView({ state: 'running', unassigned: 3, kept: 2 })
			).html;

			expect(both, language).toContain(makePageText(language, progress.unassigned(3)));
			expect(both, language).toContain(makePageText(language, progress.kept(2)));
			expect(neither, language).not.toContain(makePageText(language, progress.unassigned(0)));
			expect(neither, language).not.toContain(makePageText(language, progress.kept(0)));
			// The counts are the page of an ended session's: a running one is still counting.
			expect(running, language).not.toContain(makePageText(language, progress.unassigned(3)));
		}
	});

	it('does not say, before the sign-in, what only the page that follows the session says of the accounts it kept', () => {
		for (const language of LANGUAGES) {
			const { progress } = CATALOGUES[language].connection.setup;
			const before = renderUpdatePage(language, makeUpdateView([], ['gone@elsewhere.test'])).html;

			expect(before, language).not.toContain(makePageText(language, progress.kept(1)));
		}
	});
});
