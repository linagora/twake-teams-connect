import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { FORMATS } from '../src/i18n/formats.js';
import { escapeHtml } from '../src/infra/html.js';
import { renderSetupPage } from '../src/platform/connections/pages.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';
import { makeListLine, makeSetupView, makeStepLine } from './harness/setup-page.js';

// What the page of a partner tenant's session says of an invitation that Microsoft refused. No Docker:
// the page is rendered from its view.

const PLAN = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
] as const;

function makeView(overrides: Partial<SetupPageView>): SetupPageView {
	return makeSetupView({
		done: ['application', 'grant', 'assignment', 'requirement', 'cleanup'],
		left: [{ step: 'invitation', reason: 'refused', roles: [] }],
		failedStep: 'invitation',
		refusal: 'other',
		named: 2,
		...overrides
	});
}

describe("the page of a partner tenant's session once its invitations were refused", () => {
	it('names the setting that refused them, or the settings that usually do where none can be told, in each language', () => {
		for (const language of LANGUAGES) {
			const { refusals } = CATALOGUES[language].connection.setup.progress;
			for (const refusal of [
				'guest invite settings',
				'cross-tenant access settings',
				'other'
			] as const) {
				const { html } = renderSetupPage(language, makeView({ refusal }));

				expect(html, `${language} ${refusal}`).toContain(makePageText(language, refusals[refusal]));
				// The refusal names the cause: the words of the step left would say it again, less well.
				expect(html, `${language} ${refusal}`).not.toContain(
					makePageText(language, CATALOGUES[language].connection.setup.incomplete.invitation)
				);
				for (const other of Object.keys(refusals).filter((key) => key !== refusal)) {
					expect(html, `${language} ${refusal} not ${other}`).not.toContain(
						makePageText(language, refusals[other as keyof typeof refusals])
					);
				}
			}
		}
	});

	it('names the three settings and the two roles in every refusal text that cannot name one setting, and the roles in the one that names the invitation settings', () => {
		for (const language of LANGUAGES) {
			const { refusals } = CATALOGUES[language].connection.setup.progress;

			// Microsoft's own English names stay beside the language's, or alone in Vietnamese.
			for (const name of ['Guest invite settings', 'Collaboration restrictions', 'Guest Inviter']) {
				expect(refusals.other, `${language} ${name}`).toContain(name);
			}
			expect(refusals.other, language).toContain('User Administrator');
			expect(refusals['guest invite settings'], language).toContain('Guest Inviter');
			expect(refusals['cross-tenant access settings'], language).toMatch(
				/cross-tenant access settings/i
			);
		}
	});

	it('keeps the invitations and their assignment to the tenant admin, and not the requirement that the session made', () => {
		const { html } = renderSetupPage('fr', makeView({ refusal: 'guest invite settings' }));
		const text = CATALOGUES.fr.connection;

		expect(html).toContain(makePageText('fr', text.inviteStep));
		expect(html).toContain(makePageText('fr', text.assignGuestsStep));
		expect(html).toContain(makePageText('fr', text.script('00000000-0000-0000-0000-00000000a001')));
		expect(html).not.toContain(makePageText('fr', text.requireAssignmentStep));
		expect(html).not.toContain(makePageText('fr', text.leftIntro));
	});

	it('keeps the words of the invitations left beside a refusal where people were left too, whom the refusal does not speak of', () => {
		for (const language of LANGUAGES) {
			const { incomplete, progress } = CATALOGUES[language].connection.setup;
			const { html } = renderSetupPage(
				language,
				makeView({ people: [{ address: 'trixie@example.org', reason: 'invalid address' }] })
			);

			expect(html, language).toContain(makePageText(language, progress.refusals.other));
			expect(html, language).toContain(makePageText(language, incomplete.invitation));
		}
	});

	it('says no more of a refusal where the platform stopped, and keeps the invitations to the tenant admin', () => {
		const text = CATALOGUES.fr.connection;
		const { html } = renderSetupPage(
			'fr',
			makeView({
				state: 'interrupted',
				left: [{ step: 'invitation', reason: 'platform stopped', roles: [] }],
				refusal: null
			})
		);

		expect(html).toContain(makePageText('fr', text.setup.progress.interrupted));
		expect(html).toContain(makePageText('fr', text.inviteStep));
		expect(html).not.toContain(makePageText('fr', text.setup.progress.refusals.other));
	});

	it('says of no invitation that it was refused where Microsoft refused a lookup of the accounts, which carries no refusal', () => {
		const { html } = renderSetupPage(
			'fr',
			makeView({
				done: ['application', 'grant', 'assignment'],
				left: [
					{ step: 'invitation', reason: 'refused', roles: [] },
					{ step: 'requirement', reason: 'assignment left', roles: [] }
				],
				refusal: null
			})
		);
		const text = CATALOGUES.fr.connection;

		for (const refusal of Object.values(text.setup.progress.refusals)) {
			expect(html).not.toContain(makePageText('fr', refusal));
		}
		expect(html).toContain(makePageText('fr', text.setup.incomplete.invitation));
		// Nothing required assignment, so the tenant admin does, and is told that every account still signs in.
		expect(html).toContain(makePageText('fr', text.requireAssignmentStep));
		expect(html).toContain(makePageText('fr', text.leftIntro));
	});

	it('says that the organization removed its bridge, in each language, and leaves nothing to do by hand', () => {
		for (const language of LANGUAGES) {
			const text = CATALOGUES[language].connection;
			const { html } = renderSetupPage(
				language,
				makeView({
					left: [{ step: 'invitation', reason: 'bridge removed', roles: [] }],
					refusal: null,
					isBridgeRemoved: true
				})
			);

			expect(html, language).toContain(makePageText(language, text.setup.progress.bridgeRemoved));
			expect(html, language).not.toContain(
				makePageText(language, text.setup.incomplete.invitation)
			);
			for (const step of [text.inviteStep, text.assignGuestsStep, text.requireAssignmentStep]) {
				expect(html, language).not.toContain(makePageText(language, step));
			}
			expect(html, language).not.toContain(
				makePageText(language, text.script('00000000-0000-0000-0000-00000000a001'))
			);
		}
	});

	it('says in order how to finish where a role would mend the step, to add it, to wait, then to open the update URL with the same account, in each language, and gives the URL alone where no role mends it', () => {
		const url = `http://127.0.0.1:8081/connect/${'a'.repeat(43)}`;
		const expiresAt = new Date('2027-01-01T10:00:00.000Z');
		for (const language of LANGUAGES) {
			const text = CATALOGUES[language].connection;
			const { progress } = text.setup;
			const withRoles = renderSetupPage(
				language,
				makeView({
					left: [
						{
							step: 'invitation',
							reason: 'guest invite settings',
							roles: ['Guest Inviter', 'User Administrator']
						}
					],
					refusal: 'guest invite settings',
					finishUrl: { url, expiresAt }
				})
			).html;
			const withoutRoles = renderSetupPage(
				language,
				makeView({
					left: [{ step: 'invitation', reason: 'cross-tenant access settings', roles: [] }],
					refusal: 'cross-tenant access settings',
					finishUrl: { url, expiresAt }
				})
			).html;

			const roles = [progress.roleNames['Guest Inviter'], progress.roleNames['User Administrator']];
			const link = `<a href="${url}"><code>${url}</code></a>`;
			const terms = makePageText(language, progress.finishTerms(expiresAt, FORMATS[language]));
			const inOrder = [
				makePageText(language, progress.finishTitle),
				makePageText(language, progress.rolesIntro),
				makePageText(language, progress.rolesWhere),
				makeListLine(
					language,
					escapeHtml(progress.steps.invitation),
					roles.map((role) => escapeHtml(role)).join(' / ')
				),
				makePageText(language, progress.finishWait),
				makePageText(language, progress.finishOpen),
				link,
				terms,
				makePageText(language, progress.finishWho),
				// The steps by hand come after, as the other way to finish.
				makePageText(language, progress.finishByHandTitle)
			].map((part) => withRoles.indexOf(part));
			expect(inOrder, language).not.toContain(-1);
			expect(inOrder, language).toEqual([...inOrder].sort((one, other) => one - other));
			// The roles are said once, where the tenant admin is told what to do with them.
			expect(withRoles, language).not.toContain(makePageText(language, progress.rolesTitle));
			expect(withRoles, language).not.toContain(makePageText(language, progress.finishOnceMended));

			expect(withoutRoles, language).toContain(makePageText(language, progress.finishOnceMended));
			expect(withoutRoles, language).toContain(link);
			expect(withoutRoles, language).toContain(terms);
			expect(withoutRoles, language).toContain(makePageText(language, progress.finishByHandTitle));
			for (const text of [
				progress.rolesTitle,
				progress.rolesIntro,
				progress.rolesWhere,
				progress.finishWait,
				progress.finishOpen,
				progress.finishWho
			]) {
				expect(withoutRoles, language).not.toContain(makePageText(language, text));
			}
		}
	});

	it('names the roles under their own title, and what is left by hand under its own, where the page has no update URL any more', () => {
		for (const language of LANGUAGES) {
			const text = CATALOGUES[language].connection;
			const { progress } = text.setup;
			const { html } = renderSetupPage(
				language,
				makeView({
					left: [{ step: 'invitation', reason: 'guest invite settings', roles: ['Guest Inviter'] }],
					refusal: 'guest invite settings',
					finishUrl: null
				})
			);

			for (const said of [
				progress.rolesTitle,
				progress.rolesIntro,
				progress.rolesWhere,
				text.leftTitle
			]) {
				expect(html, language).toContain(makePageText(language, said));
			}
			for (const unsaid of [
				progress.finishTitle,
				progress.finishWait,
				progress.finishOpen,
				progress.finishWho,
				progress.finishByHandTitle
			]) {
				expect(html, language).not.toContain(makePageText(language, unsaid));
			}
		}
	});

	it('names the roles that the steps need and does not say that the account lacks one, which the platform cannot tell from a setting of the tenant that refuses an account that holds the role', () => {
		const { progress } = CATALOGUES.en.connection.setup;

		expect(progress.rolesTitle).toBe('Roles these steps need');
		expect(progress.rolesIntro).toBe(
			'Microsoft refused these steps, as it does when the account you signed in with lacks a role.'
		);
		// The one place that says lacks is the conditional: no other sentence names the cause.
		for (const text of [
			progress.rolesTitle,
			progress.rolesWhere,
			progress.finishTitle,
			progress.finishWait,
			progress.finishOpen,
			progress.finishOnceMended,
			progress.finishTerms(new Date('2027-01-01T10:00:00.000Z'), FORMATS.en),
			progress.finishWho
		]) {
			expect(text).not.toMatch(/lack|missing|for want of/iu);
		}
	});

	it('gives no update URL while the setup runs, nor once the bridge was removed', () => {
		const url = `http://127.0.0.1:8081/connect/${'b'.repeat(43)}`;
		const finishUrl = { url, expiresAt: new Date('2027-01-01T10:00:00.000Z') };

		const running = renderSetupPage('fr', makeView({ state: 'running', finishUrl })).html;
		const removed = renderSetupPage(
			'fr',
			makeView({
				left: [{ step: 'invitation', reason: 'bridge removed', roles: [] }],
				refusal: null,
				isBridgeRemoved: true,
				finishUrl
			})
		).html;

		expect(running).not.toContain(url);
		expect(removed).not.toContain(url);
	});
});

describe('the word that the page gives a step of the invitations or of the assignments', () => {
	const WHOLE = {
		done: PLAN,
		left: [],
		failedStep: null,
		refusal: null
	} as const;

	it('says that nobody was there where the session that connects a tenant finds no entry of the allowlist naming it, in each language, and says the other steps done', () => {
		for (const language of LANGUAGES) {
			const { html } = renderSetupPage(language, makeView({ ...WHOLE, kind: 'connect', named: 0 }));

			for (const step of ['invitation', 'assignment'] as const) {
				expect(html, `${language} ${step}`).toContain(makeStepLine(language, step, 'nobody'));
				expect(html, `${language} ${step}`).not.toContain(makeStepLine(language, step, 'done'));
			}
			for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
				expect(html, `${language} ${step}`).toContain(makeStepLine(language, step, 'done'));
			}
		}
	});

	it('says every step done where an update session finds nothing waiting, as the people of an earlier session are assigned', () => {
		for (const language of LANGUAGES) {
			const { html } = renderSetupPage(language, makeView({ ...WHOLE, kind: 'update', named: 0 }));

			for (const step of PLAN) {
				expect(html, `${language} ${step}`).toContain(makeStepLine(language, step, 'done'));
			}
			expect(html, language).not.toContain(
				`<strong>${escapeHtml(CATALOGUES[language].connection.setup.progress.states.nobody)}</strong>`
			);
		}
	});

	it('gives the word of each language, which is not the word of a step done', () => {
		for (const language of LANGUAGES) {
			const { states } = CATALOGUES[language].connection.setup.progress;

			expect(states.nobody, language).not.toBe(states.done);
			expect(states.nobody, language).not.toBe('');
		}
	});

	it('says a step done where the tenant is named by people, whether or not the session had an account to invite for each', () => {
		for (const language of LANGUAGES) {
			const { html } = renderSetupPage(
				language,
				makeView({ ...WHOLE, named: 2, invited: 0, assigned: 2 })
			);

			for (const step of ['invitation', 'assignment'] as const) {
				expect(html, `${language} ${step}`).toContain(makeStepLine(language, step, 'done'));
				expect(html, `${language} ${step}`).not.toContain(makeStepLine(language, step, 'nobody'));
			}
		}
	});

	it('says the assignment left while a person named has no account to assign, whether Microsoft refused their invitation or their address stops it, and done where every account is assigned', () => {
		for (const language of LANGUAGES) {
			const refused = renderSetupPage(language, makeView({ named: 2, assigned: 1 })).html;
			const people = renderSetupPage(
				language,
				makeView({
					named: 2,
					assigned: 1,
					left: [{ step: 'invitation', reason: 'people left', roles: [] }],
					refusal: null,
					people: [{ address: 'trixie@example.org', reason: 'invalid address' }]
				})
			).html;
			const whole = renderSetupPage(language, makeView({ named: 2, assigned: 2 })).html;

			for (const html of [refused, people]) {
				expect(html, language).toContain(makeStepLine(language, 'assignment', 'left'));
				expect(html, language).not.toContain(makeStepLine(language, 'assignment', 'done'));
			}
			expect(whole, language).toContain(makeStepLine(language, 'assignment', 'done'));
		}
	});

	it('says a step that the session left to do, whatever the people named', () => {
		const { html } = renderSetupPage(
			'fr',
			makeView({
				done: ['application', 'grant'],
				left: [{ step: 'invitation', reason: 'refused', roles: [] }],
				named: 0
			})
		);

		expect(html).toContain(makeStepLine('fr', 'invitation', 'left'));
		expect(html).toContain(makeStepLine('fr', 'assignment', 'left'));
		expect(html).not.toContain(makeStepLine('fr', 'invitation', 'nobody'));
	});
});
