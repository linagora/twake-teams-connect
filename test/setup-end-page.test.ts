import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { APP_NAME } from '../src/i18n/names.js';
import {
	OPTIONAL_CONSENTS,
	type OptionalConsent
} from '../src/platform/connections/optional-consents.js';
import { renderSetupPage } from '../src/platform/connections/pages.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { LANGUAGES, type Language } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';
import { makeSetupView } from './harness/setup-page.js';

// What the page that follows a session says of how it ended: its title, whether it left again what the
// session before it had left, the optional permissions, and who can sign in to the app. No Docker: the
// page is rendered from its view.

// A session that Microsoft refused the deletion of the guest accounts, for want of a role.
const REFUSED_DELETION = {
	kind: 'update',
	bridgeProgress: null,
	plan: ['application', 'grant', 'assignment', 'deletion', 'requirement', 'cleanup'],
	done: ['application', 'grant', 'assignment', 'requirement', 'cleanup'],
	left: [{ step: 'deletion', reason: 'refused', roles: ['User Administrator'] }],
	failedStep: 'deletion'
} as const satisfies Partial<SetupPageView>;

function renderHtml(language: Language, overrides: Partial<SetupPageView> = {}): string {
	return renderSetupPage(language, makeSetupView(overrides)).html;
}

function readTitles(html: string): readonly (string | undefined)[] {
	return [/<title>([^<]*)<\/title>/u.exec(html)?.[1], /<h1>([^<]*)<\/h1>/u.exec(html)?.[1]];
}

describe('the title of the page that follows a session', () => {
	it('says that the setup is to finish where a step is left or the platform stopped, and that the tenant is connected where every step is done, in each language', () => {
		for (const language of LANGUAGES) {
			const { connectedTitle, setup } = CATALOGUES[language].connection;
			const connected = makePageText(language, connectedTitle);
			const unfinished = makePageText(language, setup.progress.unfinishedTitle);

			expect(readTitles(renderHtml(language)), language).toEqual([connected, connected]);
			expect(readTitles(renderHtml(language, REFUSED_DELETION)), language).toEqual([
				unfinished,
				unfinished
			]);
			expect(
				readTitles(renderHtml(language, { state: 'interrupted', done: ['application'] })),
				language
			).toEqual([unfinished, unfinished]);
		}
	});

	it('still says that the tenant is connected to the bridge where a step is left, and says neither where the organization removed its bridge', () => {
		for (const language of LANGUAGES) {
			const { connectedIntro, progress, rolePhrase, setup } = CATALOGUES[language].connection;
			const intro = makePageText(
				language,
				connectedIntro('Fabrikam Partners', 'org.example.com', rolePhrase.partner)
			);
			const removed = renderHtml(language, {
				done: ['application'],
				left: [{ step: 'grant', reason: 'bridge removed', roles: [] }],
				failedStep: 'grant',
				isBridgeRemoved: true
			});
			const stopped = makePageText(language, setup.progress.stoppedTitle);
			const next = makePageText(language, progress.waiting);

			expect(renderHtml(language, REFUSED_DELETION), language).toContain(intro);
			expect(renderHtml(language), language).toContain(next);
			expect(removed, language).not.toContain(intro);
			expect(removed, language).not.toContain(next);
			expect(readTitles(removed), language).toEqual([stopped, stopped]);
			expect(removed, language).toContain(makePageText(language, setup.progress.bridgeRemoved));
		}
	});

	it('says that the organization removed its bridge, and sends to no step, where the platform stopped just after', () => {
		for (const language of LANGUAGES) {
			const { bridgeRemoved, interrupted, stoppedTitle } =
				CATALOGUES[language].connection.setup.progress;
			const html = renderHtml(language, {
				state: 'interrupted',
				done: ['application'],
				left: [{ step: 'grant', reason: 'platform stopped', roles: [] }],
				failedStep: 'grant',
				isBridgeRemoved: true
			});
			const stopped = makePageText(language, stoppedTitle);

			expect(readTitles(html), language).toEqual([stopped, stopped]);
			expect(html, language).toContain(makePageText(language, bridgeRemoved));
			expect(html, language).not.toContain(makePageText(language, interrupted));
		}
	});
});

describe('the page of a session that left a step as the session before it had', () => {
	const makeAlert = (language: Language, text: string): string =>
		`<p role="alert"><strong>${makePageText(language, text)}</strong></p>`;

	it('names the step above the steps, with the role to check where the page names one for it, in each language', () => {
		for (const language of LANGUAGES) {
			const { leftAgain, leftAgainRole, steps, stepsTitle } =
				CATALOGUES[language].connection.setup.progress;
			const sentence = leftAgain([steps.deletion]);
			const withRole = renderHtml(language, { ...REFUSED_DELETION, leftAgain: ['deletion'] });
			const alert = makeAlert(language, `${sentence} ${leftAgainRole}`);

			expect(sentence, language).toContain(steps.deletion);
			expect(withRole, language).toContain(alert);
			expect(withRole.indexOf(alert), language).toBeLessThan(
				withRole.indexOf(makePageText(language, stepsTitle))
			);
			// Microsoft did not answer for the deletion, as before, and refused the requirement for the first
			// time: the role to check is the requirement's, which the sentence does not speak of.
			expect(
				renderHtml(language, {
					...REFUSED_DELETION,
					done: ['application', 'grant', 'assignment', 'cleanup'],
					left: [
						{ step: 'deletion', reason: 'microsoft unavailable', roles: [] },
						{ step: 'requirement', reason: 'refused', roles: ['Application Administrator'] }
					],
					leftAgain: ['deletion']
				}),
				language
			).toContain(makeAlert(language, sentence));
		}
	});

	it('names each of the steps where there are several, in each language', () => {
		for (const language of LANGUAGES) {
			const { leftAgain, leftAgainRole, steps } = CATALOGUES[language].connection.setup.progress;
			const html = renderHtml(language, {
				...REFUSED_DELETION,
				done: ['application', 'grant', 'assignment', 'cleanup'],
				left: [
					...REFUSED_DELETION.left,
					{ step: 'requirement', reason: 'refused', roles: ['Application Administrator'] }
				],
				leftAgain: ['deletion', 'requirement']
			});

			expect(html, language).toContain(
				makeAlert(language, `${leftAgain([steps.deletion, steps.requirement])} ${leftAgainRole}`)
			);
			expect(leftAgain([steps.deletion, steps.requirement]), language).toContain(steps.requirement);
		}
	});

	it('says nothing of it at a first refusal, while the session runs, nor once the bridge was removed', () => {
		for (const language of LANGUAGES) {
			for (const overrides of [
				REFUSED_DELETION,
				{ ...REFUSED_DELETION, leftAgain: ['deletion'], state: 'running' },
				{ ...REFUSED_DELETION, leftAgain: ['deletion'], isBridgeRemoved: true }
			] satisfies readonly Partial<SetupPageView>[]) {
				expect(renderHtml(language, overrides), language).not.toContain('role="alert"');
			}
		}
	});
});

describe('the optional permissions on the page that follows a session', () => {
	const listNames = (language: Language, words: readonly OptionalConsent[]): string =>
		words.map((word) => CATALOGUES[language].connection.optional.consents[word].name).join(', ');

	it('names those that the app is not recorded to hold, with the way to give them later, in each language', () => {
		for (const language of LANGUAGES) {
			const { optionalHeld, optionalMissing } = CATALOGUES[language].connection.setup.progress;
			const some = renderHtml(language, { optionalConsents: ['photos'] });
			const missing = makePageText(
				language,
				optionalMissing(listNames(language, ['files', 'edits']))
			);

			expect(renderHtml(language), language).toContain(
				makePageText(language, optionalMissing(listNames(language, OPTIONAL_CONSENTS)))
			);
			expect(some, language).toContain(missing);
			expect(some, language).toContain(
				makePageText(language, optionalHeld(listNames(language, ['photos'])))
			);
		}
	});

	it('says nothing of them where the app holds them all, while the session runs, where the grant is left, nor once the bridge was removed', () => {
		for (const language of LANGUAGES) {
			// The sentence up to its list, which no page of these holds.
			const [start = ''] = makePageText(
				language,
				CATALOGUES[language].connection.setup.progress.optionalMissing('|')
			).split('|');
			for (const overrides of [
				{ optionalConsents: OPTIONAL_CONSENTS },
				{ state: 'running' as const },
				{
					done: ['application'],
					left: [{ step: 'grant', reason: 'refused', roles: [] }],
					failedStep: 'grant'
				} as const,
				{ isBridgeRemoved: true }
			]) {
				expect(renderHtml(language, overrides), language).not.toContain(start);
			}
			expect(start.length, language).toBeGreaterThan(20);
		}
	});
});

describe('what the page that follows a session says of the app', () => {
	it('says that the app is in the tenant with its permissions, whether the session or somebody else added it, in each language', () => {
		for (const language of LANGUAGES) {
			const { done } = CATALOGUES[language].connection.setup;

			expect(renderHtml(language), language).toContain(makePageText(language, done));
			expect(done, language).toContain(APP_NAME);
		}
		expect(CATALOGUES.en.connection.setup.done).toMatch(/is in your tenant and holds/u);
		expect(CATALOGUES.fr.connection.setup.done).toMatch(/est dans votre tenant et y détient/u);
	});

	it('says that only an account already assigned, or a Global Administrator, can sign in where the session assigned nobody, and not where the assignment is still not required', () => {
		for (const language of LANGUAGES) {
			const { nobody } = CATALOGUES[language].connection.setup.progress;
			const { requirement } = CATALOGUES[language].connection.setup.incomplete;
			const left = renderHtml(language, {
				done: ['application', 'grant', 'invitation', 'assignment', 'cleanup'],
				left: [{ step: 'requirement', reason: 'refused', roles: [] }],
				failedStep: 'requirement'
			});

			expect(renderHtml(language), language).toContain(makePageText(language, nobody));
			expect(nobody, language).toContain('Global Administrator');
			expect(left, language).not.toContain(makePageText(language, nobody));
			expect(left, language).toContain(makePageText(language, requirement));
		}
		expect(CATALOGUES.en.connection.setup.progress.nobody).toMatch(
			/only an account already assigned to it, or a Global Administrator, can sign in/u
		);
		expect(CATALOGUES.fr.connection.setup.progress.nobody).toMatch(
			/seul un compte qui lui est déjà attribué, ou un Administrateur général/u
		);
	});
});
