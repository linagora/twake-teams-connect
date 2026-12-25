import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { escapeHtml } from '../src/infra/html.js';
import { renderSetupPage } from '../src/platform/connections/pages.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { LANGUAGES } from './harness/languages.js';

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
	return {
		organization: 'org.example.com',
		role: 'partner',
		tenantName: 'Fabrikam Partners',
		kind: 'connect',
		bridgeProgress: 'waiting',
		appId: '00000000-0000-0000-0000-00000000a001',
		state: 'ended',
		plan: PLAN,
		done: ['application', 'grant', 'assignment', 'requirement', 'cleanup'],
		left: [{ step: 'invitation', reason: 'refused' }],
		running: null,
		failedStep: 'invitation',
		refusal: 'other',
		isBridgeRemoved: false,
		named: 2,
		invited: 0,
		assigned: 0,
		people: [],
		...overrides
	};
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

				expect(html, `${language} ${refusal}`).toContain(escapeHtml(refusals[refusal]));
				for (const other of Object.keys(refusals).filter((key) => key !== refusal)) {
					expect(html, `${language} ${refusal} not ${other}`).not.toContain(
						escapeHtml(refusals[other as keyof typeof refusals])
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

		expect(html).toContain(escapeHtml(text.inviteStep));
		expect(html).toContain(escapeHtml(text.assignGuestsStep));
		expect(html).toContain(escapeHtml(text.script('00000000-0000-0000-0000-00000000a001')));
		expect(html).not.toContain(escapeHtml(text.requireAssignmentStep));
		expect(html).not.toContain(escapeHtml(text.leftIntro));
	});

	it('says no more of a refusal where the platform stopped, and keeps the invitations to the tenant admin', () => {
		const text = CATALOGUES.fr.connection;
		const { html } = renderSetupPage(
			'fr',
			makeView({
				state: 'interrupted',
				left: [{ step: 'invitation', reason: 'platform stopped' }],
				refusal: null
			})
		);

		expect(html).toContain(escapeHtml(text.setup.progress.interrupted));
		expect(html).toContain(escapeHtml(text.inviteStep));
		expect(html).not.toContain(escapeHtml(text.setup.progress.refusals.other));
	});

	it('says of no invitation that it was refused where Microsoft refused a lookup of the accounts, which carries no refusal', () => {
		const { html } = renderSetupPage(
			'fr',
			makeView({
				done: ['application', 'grant', 'assignment'],
				left: [
					{ step: 'invitation', reason: 'refused' },
					{ step: 'requirement', reason: 'assignment left' }
				],
				refusal: null
			})
		);
		const text = CATALOGUES.fr.connection;

		for (const refusal of Object.values(text.setup.progress.refusals)) {
			expect(html).not.toContain(escapeHtml(refusal));
		}
		expect(html).toContain(escapeHtml(text.setup.incomplete.invitation));
		// Nothing required assignment, so the tenant admin does, and is told that every account still signs in.
		expect(html).toContain(escapeHtml(text.requireAssignmentStep));
		expect(html).toContain(escapeHtml(text.leftIntro));
	});

	it('says that the organization removed its bridge, in each language, and leaves nothing to do by hand', () => {
		for (const language of LANGUAGES) {
			const text = CATALOGUES[language].connection;
			const { html } = renderSetupPage(
				language,
				makeView({
					left: [{ step: 'invitation', reason: 'bridge removed' }],
					refusal: null,
					isBridgeRemoved: true
				})
			);

			expect(html, language).toContain(escapeHtml(text.setup.progress.bridgeRemoved));
			expect(html, language).not.toContain(escapeHtml(text.setup.incomplete.invitation));
			for (const step of [text.inviteStep, text.assignGuestsStep, text.requireAssignmentStep]) {
				expect(html, language).not.toContain(escapeHtml(step));
			}
			expect(html, language).not.toContain(
				escapeHtml(text.script('00000000-0000-0000-0000-00000000a001'))
			);
		}
	});
});
