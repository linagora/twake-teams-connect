import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { normalizePageSpaces } from '../src/i18n/typography.js';
import { escapeHtml } from '../src/infra/html.js';
import { makePage, sendPage } from '../src/infra/pages.js';
import {
	renderConnectedPage,
	renderConnectPage,
	renderDeclinedPage,
	renderFailurePage,
	renderRedirectPage,
	renderSetupElsewherePage,
	renderSetupPage,
	renderUpdatePage,
	type RenderedPage
} from '../src/platform/connections/pages.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { CONNECTION_FAILURES } from '../src/platform/schema.js';
import { LANGUAGES, type Language } from './harness/languages.js';

// How a page sets the spaces of its language. No Docker: the pages are rendered from their views.

const NO_BREAK_SPACE = '\u00A0';
const EXPIRES_AT = new Date('2026-12-30T10:00:00Z');

const PLAN = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
] as const;

function makeSetupView(overrides: Partial<SetupPageView>): SetupPageView {
	return {
		organization: 'org.example.com',
		role: 'partner',
		tenantName: 'Fabrikam Partners',
		kind: 'connect',
		bridgeProgress: 'waiting',
		appId: '00000000-0000-0000-0000-00000000a001',
		state: 'ended',
		plan: PLAN,
		done: PLAN,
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

// Every page the platform renders for a tenant admin, whatever the language.
function renderEveryPage(language: Language): readonly RenderedPage[] {
	const roles = ['home', 'partner'] as const;
	return [
		...roles.flatMap((role) => [
			renderConnectPage(language, {
				organization: 'org.example.com',
				role,
				expiresAt: EXPIRES_AT,
				continuePath: '/connect/token/continue',
				setup: null
			}),
			renderConnectPage(language, {
				organization: 'org.example.com',
				role,
				expiresAt: EXPIRES_AT,
				continuePath: '/connect/token/continue',
				setup: { continuePath: '/connect/token/setup', byHandPath: '/connect/token/continue' }
			}),
			renderUpdatePage(language, {
				organization: 'org.example.com',
				role,
				expiresAt: EXPIRES_AT,
				addresses: ['alice@example.com'],
				departures: ['bob@example.com'],
				guests: [],
				guestsDigest: null,
				isListChanged: false,
				consentsOffered: [],
				consentsGiven: [],
				scopes: ['User.Read', 'User.Invite.All'],
				continuePath: '/connect/token/continue'
			}),
			...[false, true].map((isListChanged) =>
				renderUpdatePage(language, {
					organization: 'org.example.com',
					role,
					expiresAt: EXPIRES_AT,
					addresses: [],
					departures: ['bob@example.com', 'carol@example.com'],
					guests: ['bob@example.com'],
					guestsDigest: 'digest',
					isListChanged,
					consentsOffered: ['files', 'photos', 'edits'],
					consentsGiven: [],
					scopes: ['User.Read'],
					continuePath: '/connect/token/setup'
				})
			),
			// The optional permissions alone: two boxes offered, one recorded as given, and the list that came back.
			renderUpdatePage(language, {
				organization: 'org.example.com',
				role,
				expiresAt: EXPIRES_AT,
				addresses: [],
				departures: [],
				guests: [],
				guestsDigest: null,
				isListChanged: true,
				consentsOffered: ['photos', 'edits'],
				consentsGiven: ['files'],
				scopes: ['User.Read'],
				continuePath: '/connect/token/setup'
			}),
			renderRedirectPage(language, 'https://login.example/authorize?state=a&scope=b'),
			renderConnectedPage(language, {
				organization: 'org.example.com',
				role,
				tenantName: 'Fabrikam Partners',
				progress: 'waiting',
				appId: '00000000-0000-0000-0000-00000000a001'
			}),
			renderSetupPage(language, makeSetupView({ role })),
			renderSetupPage(
				language,
				makeSetupView({
					role,
					done: ['application', 'grant'],
					left: [{ step: 'invitation', reason: 'refused', roles: ['Guest Inviter'] }],
					failedStep: 'invitation',
					refusal: 'guest invite settings',
					named: 2,
					people: [{ address: 'alice@example.com', reason: 'no account' }],
					finishUrl: { url: 'https://platform.example/connect/token', expiresAt: EXPIRES_AT }
				})
			),
			renderSetupPage(language, makeSetupView({ role, named: 2, unassigned: 2, kept: 1 })),
			renderSetupPage(language, makeSetupView({ role, deleted: 2, guestsKept: 1 })),
			renderSetupPage(
				language,
				makeSetupView({ role, optionalConsents: ['files', 'photos', 'edits'] })
			),
			renderSetupPage(language, makeSetupView({ role, state: 'running', done: ['application'] }))
		]),
		renderSetupElsewherePage(language),
		renderDeclinedPage(language, 'https://platform.example/consent'),
		...CONNECTION_FAILURES.flatMap((failure) => [
			renderFailurePage(language, failure),
			renderFailurePage(language, failure, true)
		])
	];
}

// What a reader sees of a document: its text, apart from its tags and its stylesheet.
function readText(html: string): string {
	return html.replaceAll(/<style[\s\S]*?<\/style>/gu, '').replaceAll(/<[^>]*>/gu, '\n');
}

describe('the spaces of a page by the language of its reader', () => {
	it('sets a no-break space before a colon, a semicolon, a question mark and an exclamation mark in French, and inside the guillemets', () => {
		expect(normalizePageSpaces('fr', '<p>Fait : oui ; non ? « bon » !</p>')).toBe(
			`<p>Fait${NO_BREAK_SPACE}: oui${NO_BREAK_SPACE}; non${NO_BREAK_SPACE}? «${NO_BREAK_SPACE}bon${NO_BREAK_SPACE}»${NO_BREAK_SPACE}!</p>`
		);
	});

	it('sets it across a tag that follows the space, as in a label that a tag closes', () => {
		expect(
			normalizePageSpaces('fr', '<li><code>a@example.com</code> : <strong>Fait</strong></li>')
		).toBe(`<li><code>a@example.com</code>${NO_BREAK_SPACE}: <strong>Fait</strong></li>`);
	});

	it('leaves the tags, their attributes and the stylesheet alone', () => {
		const html =
			'<a href="/x : y ?" title="a : b ; « c »">lien</a><style>a{color:red !important}</style>';

		expect(normalizePageSpaces('fr', html)).toBe(html);
	});

	it('sets nothing in the other six languages', () => {
		const text = '<p>Done : yes ; no ? « fine » !</p>';
		for (const language of LANGUAGES.filter((other) => other !== 'fr')) {
			expect(normalizePageSpaces(language, text), language).toBe(text);
		}
	});

	it('leaves no plain space before a colon, a semicolon, a question mark or an exclamation mark, or inside guillemets, in any French page of the platform', () => {
		const pages = renderEveryPage('fr');

		expect(pages.length).toBeGreaterThan(CONNECTION_FAILURES.length * 2);
		for (const { html } of pages) {
			expect(readText(html)).not.toMatch(/ [:;?!»]|« /u);
		}
	});

	it('gives the French page of a tenant that no entry names a no-break space where its text has a space before a colon', () => {
		const { nobody } = CATALOGUES.fr.connection.setup.progress;
		const page = renderSetupPage('fr', makeSetupView({ role: 'home' }));

		expect(nobody).toContain(' : ');
		expect(page.html).toContain(escapeHtml(nobody.replaceAll(' : ', `${NO_BREAK_SPACE}: `)));
		expect(page.html).not.toContain(escapeHtml(nobody));
	});

	it('sets no no-break space in a page of the other six languages', () => {
		for (const language of LANGUAGES.filter((other) => other !== 'fr')) {
			for (const { html } of renderEveryPage(language)) {
				expect(html, language).not.toContain(NO_BREAK_SPACE);
			}
		}
	});

	it('sets it in the page of the bridge too, which says what a sign-in URL or a file URL met', async () => {
		const app = Fastify();
		app.get('/:language', (request, reply) => {
			const { language } = request.params as { language: Language };
			return sendPage(
				reply,
				makePage(language, 410, {
					title: 'Adresse expirée : ou inconnue ?',
					message: 'Demandez-en une autre dans « Twake Chat » !'
				})
			);
		});
		try {
			const french = await app.inject('/fr');
			const english = await app.inject('/en');

			expect(french.body).toContain(
				`<h1>Adresse expirée${NO_BREAK_SPACE}: ou inconnue${NO_BREAK_SPACE}?</h1>`
			);
			expect(french.body).toContain(
				`<p>Demandez-en une autre dans «${NO_BREAK_SPACE}Twake Chat${NO_BREAK_SPACE}»${NO_BREAK_SPACE}!</p>`
			);
			expect(english.body).toContain('<h1>Adresse expirée : ou inconnue ?</h1>');
			expect(english.body).not.toContain(NO_BREAK_SPACE);
		} finally {
			await app.close();
		}
	});
});
