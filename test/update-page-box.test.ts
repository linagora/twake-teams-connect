import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { sendRenderedPage } from '../src/infra/pages.js';
import {
	renderConnectPage,
	renderRedirectPage,
	renderSetupPage,
	renderUpdatePage
} from '../src/platform/connections/pages.js';
import {
	OPTIONAL_CONSENT_SCOPES,
	OPTIONAL_CONSENTS
} from '../src/platform/connections/optional-consents.js';
import { GRANT_SCOPE } from '../src/platform/connections/setup-microsoft.js';
import type { SetupPageView } from '../src/platform/connections/setup-run.js';
import { makeGuestsDigest } from '../src/platform/connections/update.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';

// What the pages say of the guest accounts that a tenant admin may have the session delete: the box of the
// update page, the page that redirects once the box is sent, and the counts of the page that follows the
// session, in each language. No Docker: the pages are rendered from their views.

const EXPIRES_AT = new Date('2027-01-05T10:00:00.000Z');

function makeUpdateView(overrides: Partial<Parameters<typeof renderUpdatePage>[1]> = {}) {
	return {
		organization: 'org.example.com',
		role: 'partner',
		expiresAt: EXPIRES_AT,
		addresses: [],
		departures: ['bob@elsewhere.test'],
		guests: ['bob@elsewhere.test'],
		guestsDigest: 'a-digest-of-the-list',
		isListChanged: false,
		consentsOffered: [],
		consentsGiven: [],
		scopes: ['User.Read'],
		continuePath: '/connect/token/setup',
		...overrides
	} satisfies Parameters<typeof renderUpdatePage>[1];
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
		plan: ['application', 'grant', 'assignment', 'deletion', 'requirement', 'cleanup'],
		done: ['application', 'grant', 'assignment', 'deletion', 'requirement', 'cleanup'],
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

describe("the update page's box of the guest accounts of the people who left", () => {
	it('lists the accounts, says what the deletion does and takes, and sends the digest of the list with a hidden mark, in each language', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const page = renderUpdatePage(language, makeUpdateView());

			for (const text of [
				update.deleteTitle,
				update.deleteIntro,
				update.deleteLabel,
				update.deleteNote,
				update.deleteUnticked
			]) {
				expect(page.html, language).toContain(makePageText(language, text));
			}
			expect(page.html, language).toContain('<li><code>bob@elsewhere.test</code></li>');
			expect(page.html, language).toContain('<form method="get" action="/connect/token/setup">');
			expect(page.html, language).toContain('<input type="hidden" name="form" value="setup">');
			expect(page.html, language).toContain(
				'<input type="checkbox" name="deleteGuests" value="a-digest-of-the-list">'
			);
			expect(page.html, language).toContain('type="submit"');
			expect(page.hasForm, language).toBe(true);
			// Nothing of the list changed, and the accounts above are all under the box.
			expect(page.html, language).not.toContain(makePageText(language, update.deleteChanged));
			expect(page.html, language).not.toContain(makePageText(language, update.deleteOthers));
		}
	});

	it('names the permission and the two roles of the deletion beside the box, in each language', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;

			expect(update.deleteNote, language).toContain('User.DeleteRestore.All');
			expect(update.deleteNote, language).toContain('User Administrator');
			expect(update.deleteNote, language).toContain('Privileged Authentication Administrator');
			expect(update.deleteNote, language).toContain('Unknown User');
		}
	});

	it('says that the session deletes none of the other accounts listed above only where one of them is not under the box', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const others = renderUpdatePage(
				language,
				makeUpdateView({ departures: ['bob@elsewhere.test', 'carol@elsewhere.test'] })
			).html;
			const noDeparture = renderUpdatePage(language, makeUpdateView({ departures: [] })).html;

			expect(others, language).toContain(makePageText(language, update.deleteOthers));
			expect(noDeparture, language).not.toContain(makePageText(language, update.deleteOthers));
		}
	});

	it('puts one sentence above the list where it changed while the page was open', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const sentence = makePageText(language, update.deleteChanged);
			const changed = renderUpdatePage(language, makeUpdateView({ isListChanged: true })).html;
			const unchanged = renderUpdatePage(language, makeUpdateView()).html;

			expect(changed, language).toContain(`<p role="alert"><strong>${sentence}</strong></p>`);
			expect(changed.indexOf(sentence), language).toBeLessThan(
				changed.indexOf(makePageText(language, update.deleteIntro))
			);
			expect(changed, language).not.toContain(makePageText(language, update.deleteGone));
			expect(unchanged, language).not.toContain(sentence);
		}
	});

	it('says above the button that no guest account is left to delete where the list that changed is empty now, and shows no box', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const gone = makePageText(language, update.deleteGone);
			const page = renderUpdatePage(
				language,
				makeUpdateView({ isListChanged: true, guests: [], guestsDigest: null, departures: [] })
			);
			const quiet = renderUpdatePage(
				language,
				makeUpdateView({ guests: [], guestsDigest: null, departures: [] })
			).html;

			expect(page.html, language).toContain(`<p role="alert"><strong>${gone}</strong></p>`);
			expect(page.html.indexOf(gone), language).toBeLessThan(
				page.html.indexOf('<a class="continue"')
			);
			expect(page.html, language).not.toContain('<form');
			expect(page.html, language).not.toContain(makePageText(language, update.deleteChanged));
			expect(page.hasForm, language).toBe(false);
			expect(quiet, language).not.toContain(gone);
		}
	});

	it('says that no change is waiting where only guest accounts are offered, so that the title has something under it, and the box says Also delete', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const page = renderUpdatePage(language, makeUpdateView({ departures: [] })).html;

			expect(page, language).toContain(makePageText(language, update.noChanges));
			expect(page, language).toContain(makePageText(language, update.deleteLabel));
			expect(page, language).not.toContain(makePageText(language, update.leftIntro));
		}
	});

	it('keeps the plain link and no form where no account is offered, which then holds the tenant to the link’s redirect', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const page = renderUpdatePage(
				language,
				makeUpdateView({ guests: [], guestsDigest: null, departures: [] })
			);

			expect(page.html, language).not.toContain('<form');
			expect(page.html, language).toContain('<a class="continue" href="/connect/token/setup">');
			expect(page.html, language).not.toContain(makePageText(language, update.deleteTitle));
			expect(page.hasForm, language).toBe(false);
		}
	});

	it('escapes what it puts in an attribute', () => {
		const page = renderUpdatePage(
			'en',
			makeUpdateView({ guestsDigest: '"><script>', guests: ['bob@elsewhere.test'] })
		);

		expect(page.html).not.toContain('"><script>');
		expect(page.html).toContain('value="&quot;&gt;&lt;script&gt;"');
	});
});

describe('the digest of the list that the box sends', () => {
	it('does not depend on the order of the accounts, and changes with any account that joins or leaves the list', () => {
		const first = makeGuestsDigest([{ accountId: 'a' }, { accountId: 'b' }, { accountId: 'c' }]);

		expect(makeGuestsDigest([{ accountId: 'c' }, { accountId: 'a' }, { accountId: 'b' }])).toBe(
			first
		);
		expect(makeGuestsDigest([{ accountId: 'a' }, { accountId: 'b' }])).not.toBe(first);
		expect(makeGuestsDigest([{ accountId: 'a' }, { accountId: 'b' }, { accountId: 'd' }])).not.toBe(
			first
		);
		expect(makeGuestsDigest([])).not.toBe(first);
	});

	it('does not hold an id of Microsoft’s', () => {
		const digest = makeGuestsDigest([{ accountId: '6f2a1c64-0b5e-4a7d-9d41-1f3c8e5a7b20' }]);

		expect(digest).not.toContain('6f2a1c64');
	});
});

describe('the page that answers the form of the boxes', () => {
	it('redirects to Microsoft at once, holds the same address as a link, and has no form to send anywhere', () => {
		for (const language of LANGUAGES) {
			const url = 'https://login.example/authorize?state=a&scope=b c';
			const page = renderRedirectPage(language, url);

			expect(page.status, language).toBe(200);
			expect(page.html, language).toContain(
				'<meta http-equiv="refresh" content="0;url=https://login.example/authorize?state=a&amp;scope=b c">'
			);
			expect(page.html, language).toContain(
				'<a class="continue" href="https://login.example/authorize?state=a&amp;scope=b c">'
			);
			expect(page.html, language).toContain(
				makePageText(language, CATALOGUES[language].connection.continueLabel)
			);
			expect(page.html, language).not.toContain('<form');
			expect(page.hasForm, language).toBeUndefined();
		}
	});
});

describe('the content security policy of the pages', () => {
	it('lets a form send to the platform only on the page that holds one, and on no other', async () => {
		const app = Fastify();
		app.get('/box', (_request, reply) =>
			sendRenderedPage(reply, renderUpdatePage('en', makeUpdateView()))
		);
		app.get('/plain', (_request, reply) =>
			sendRenderedPage(
				reply,
				renderUpdatePage('en', makeUpdateView({ guests: [], guestsDigest: null, departures: [] }))
			)
		);
		app.get('/redirect', (_request, reply) =>
			sendRenderedPage(reply, renderRedirectPage('en', 'https://login.example/authorize'))
		);
		try {
			const policy = async (path: string): Promise<string> =>
				String((await app.inject({ method: 'GET', url: path })).headers['content-security-policy']);
			const box = await policy('/box');
			const plain = await policy('/plain');

			expect(box).toContain("form-action 'self'");
			expect(plain).toContain("form-action 'none'");
			expect(await policy('/redirect')).toContain("form-action 'none'");
			// The policy is the same but for that directive: the stylesheet's hash is the page's own.
			expect(box.replace("form-action 'self'", "form-action 'none'")).toBe(plain);
		} finally {
			await app.close();
		}
	});
});

describe('the page that follows a session that deleted guest accounts', () => {
	it('counts the accounts deleted and the accounts kept, in each language, where it did either, and says nothing of either where it did neither', () => {
		for (const language of LANGUAGES) {
			const { progress } = CATALOGUES[language].connection.setup;
			const both = renderSetupPage(language, makeSetupView({ deleted: 3, guestsKept: 2 })).html;
			const neither = renderSetupPage(language, makeSetupView({})).html;
			const running = renderSetupPage(
				language,
				makeSetupView({ state: 'running', deleted: 3, guestsKept: 2 })
			).html;

			expect(both, language).toContain(makePageText(language, progress.deleted(3)));
			expect(both, language).toContain(makePageText(language, progress.guestsKept(2)));
			expect(neither, language).not.toContain(makePageText(language, progress.deleted(0)));
			expect(neither, language).not.toContain(makePageText(language, progress.guestsKept(0)));
			// The counts are the page of an ended session's: a running one is still counting.
			expect(running, language).not.toContain(makePageText(language, progress.deleted(3)));
		}
	});

	it('words the step, and names the two roles of the deletion and its closing words where Microsoft refused it, in each language', () => {
		for (const language of LANGUAGES) {
			const { progress } = CATALOGUES[language].connection.setup;
			const { incomplete } = CATALOGUES[language].connection.setup;
			const page = renderSetupPage(
				language,
				makeSetupView({
					done: ['application', 'grant', 'assignment', 'requirement', 'cleanup'],
					left: [
						{
							step: 'deletion',
							reason: 'refused',
							roles: ['User Administrator', 'Privileged Authentication Administrator']
						}
					],
					failedStep: 'deletion',
					deleted: 1,
					finishUrl: { url: 'https://platform.example/connect/token', expiresAt: EXPIRES_AT }
				})
			).html;

			expect(page, language).toContain(makePageText(language, progress.steps.deletion));
			expect(page, language).toContain(makePageText(language, incomplete.deletion));
			for (const role of [
				'User Administrator',
				'Privileged Authentication Administrator'
			] as const) {
				expect(page, language).toContain(makePageText(language, progress.roleNames[role]));
			}
			// What is kept is not said where the deletion was refused: the step says it.
			expect(page, language).not.toContain(makePageText(language, progress.guestsKept(1)));
		}
	});
});

describe("the update page's section of the optional permissions", () => {
	it('offers a box for each permission not recorded as given, unticked, with its permission, what it lets the bridge do, what the box asks of the sign-in and what an unticked one leaves, in each language', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;
			const page = renderUpdatePage(
				language,
				makeUpdateView({
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsOffered: OPTIONAL_CONSENTS
				})
			);

			for (const word of OPTIONAL_CONSENTS) {
				expect(page.html, `${language} ${word}`).toContain(
					`<input type="checkbox" name="${word}" value="1">`
				);
				expect(page.html, language).toContain(`<code>${OPTIONAL_CONSENT_SCOPES[word]}</code>`);
				expect(page.html, language).toContain(
					makePageText(language, optional.consents[word].label)
				);
				expect(page.html, language).toContain(makePageText(language, optional.consents[word].text));
			}
			for (const sentence of [
				optional.title,
				optional.intro,
				optional.grantNote,
				optional.unticked
			]) {
				expect(page.html, language).toContain(makePageText(language, sentence));
			}
			expect(page.html, language).toContain('<input type="hidden" name="form" value="setup">');
			expect(page.html, language).toContain('type="submit"');
			expect(page.hasForm, language).toBe(true);
			// Nothing of the deletion where nobody left.
			expect(page.html, language).not.toContain('name="deleteGuests"');
		}
	});

	it('says that a tick adds the permission to grant only where the page does not list it already, as it does where the last session left the step grant', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;
			const note = makePageText(language, optional.grantNote);
			const without = renderUpdatePage(
				language,
				makeUpdateView({ consentsOffered: ['files'], scopes: ['User.Read'] })
			).html;
			const listed = renderUpdatePage(
				language,
				makeUpdateView({ consentsOffered: ['files'], scopes: ['User.Read', GRANT_SCOPE] })
			).html;

			expect(without, language).toContain(note);
			expect(without, language).not.toContain(`<code>${GRANT_SCOPE}</code>`);
			expect(listed, language).not.toContain(note);
			expect(listed, language).toContain(`<code>${GRANT_SCOPE}</code>`);
			// The box is there all the same.
			expect(listed, language).toContain('name="files"');
		}
	});

	it('names the permission to grant in the sentence about the sign-in, and says nothing of the other organizations that share the grant', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;

			expect(optional.grantNote, language).toContain('DelegatedPermissionGrant.ReadWrite.All');
			expect(optional.intro, language).not.toMatch(/LINAGORA|organization|organisation/iu);
		}
	});

	it('comes after the changes waiting and the box of the deletion, and before the button', () => {
		for (const language of LANGUAGES) {
			const { update, optional } = CATALOGUES[language].connection;
			const html = renderUpdatePage(
				language,
				makeUpdateView({ addresses: ['carol@elsewhere.test'], consentsOffered: ['photos'] })
			).html;
			const at = (text: string): number => html.indexOf(makePageText(language, text));

			expect(at(update.changesTitle), language).toBeGreaterThan(-1);
			expect(at(update.changesTitle), language).toBeLessThan(at(update.deleteTitle));
			expect(at(update.deleteTitle), language).toBeLessThan(at(optional.title));
			expect(at(optional.title), language).toBeLessThan(html.indexOf('type="submit"'));
		}
	});

	it('offers the same boxes in the home tenant, which holds no guest account to delete', () => {
		for (const language of LANGUAGES) {
			const home = renderUpdatePage(
				language,
				makeUpdateView({
					role: 'home',
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsOffered: OPTIONAL_CONSENTS
				})
			);
			const partner = renderUpdatePage(
				language,
				makeUpdateView({
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsOffered: OPTIONAL_CONSENTS
				})
			);

			for (const word of OPTIONAL_CONSENTS) {
				expect(home.html, `${language} ${word}`).toContain(
					`<input type="checkbox" name="${word}" value="1">`
				);
			}
			expect(home.html, language).not.toContain('name="deleteGuests"');
			// Only what the page says of the tenant's role differs, not the section of the permissions.
			const section = (html: string): string =>
				html.slice(html.indexOf('<h2>', html.indexOf('<form')));
			expect(section(home.html), language).toBe(section(partner.html));
		}
	});

	it('names the permissions recorded as given instead of a box, and offers the others', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;
			const page = renderUpdatePage(
				language,
				makeUpdateView({
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsOffered: ['photos', 'edits'],
					consentsGiven: ['files']
				})
			);

			expect(page.html, language).toContain(
				makePageText(language, optional.given(optional.consents.files.name))
			);
			expect(page.html, language).toContain('name="photos"');
			expect(page.html, language).toContain('name="edits"');
			expect(page.html, language).not.toContain('name="files"');
		}
	});

	it('is no form where every permission is recorded as given and nothing else is offered, and keeps the plain link', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;
			const page = renderUpdatePage(
				language,
				makeUpdateView({
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsGiven: OPTIONAL_CONSENTS
				})
			);

			expect(page.html, language).not.toContain('<form');
			expect(page.html, language).toContain('<a class="continue" href="/connect/token/setup">');
			expect(page.html, language).toContain(
				makePageText(
					language,
					optional.given(OPTIONAL_CONSENTS.map((word) => optional.consents[word].name).join(', '))
				)
			);
			expect(page.html, language).not.toContain(makePageText(language, optional.intro));
			expect(page.hasForm, language).toBe(false);
		}
	});

	it('adds that no box is ticked now to the sentence of a list that changed, only where the page still has a box of the permissions', () => {
		for (const language of LANGUAGES) {
			const { update } = CATALOGUES[language].connection;
			const withBox = renderUpdatePage(
				language,
				makeUpdateView({ isListChanged: true, consentsOffered: ['files'] })
			).html;
			const gone = renderUpdatePage(
				language,
				makeUpdateView({
					isListChanged: true,
					guests: [],
					guestsDigest: null,
					departures: [],
					consentsOffered: ['files']
				})
			).html;
			const withoutBox = renderUpdatePage(
				language,
				makeUpdateView({ isListChanged: true, consentsOffered: [] })
			).html;

			expect(withBox, language).toContain(
				`<p role="alert"><strong>${makePageText(language, `${update.deleteChanged} ${update.ticksCleared}`)}</strong></p>`
			);
			expect(gone, language).toContain(
				`<p role="alert"><strong>${makePageText(language, `${update.deleteGone} ${update.ticksCleared}`)}</strong></p>`
			);
			expect(withoutBox, language).not.toContain(makePageText(language, update.ticksCleared));
		}
	});
});

describe("the connection URL's page and the optional permissions", () => {
	const view = {
		organization: 'org.example.com',
		expiresAt: EXPIRES_AT,
		continuePath: '/connect/token/consent'
	} as const;

	it('offers every box in the form of a platform that sets the tenant up, in a home tenant and in a partner tenant, beside the way by hand', () => {
		for (const language of LANGUAGES) {
			for (const role of ['home', 'partner'] as const) {
				const { optional } = CATALOGUES[language].connection;
				const page = renderConnectPage(language, {
					...view,
					role,
					setup: { continuePath: '/connect/token/setup', byHandPath: '/connect/token/consent' }
				});

				expect(page.html, `${language} ${role}`).toContain(
					'<form method="get" action="/connect/token/setup">'
				);
				expect(page.html).toContain('<input type="hidden" name="form" value="setup">');
				for (const word of OPTIONAL_CONSENTS) {
					expect(page.html).toContain(`<input type="checkbox" name="${word}" value="1">`);
				}
				expect(page.html).toContain(makePageText(language, optional.title));
				expect(page.html).not.toContain(makePageText(language, optional.grantNote));
				expect(page.html).toContain('<a href="/connect/token/consent">');
				expect(page.hasForm).toBe(true);
			}
		}
	});

	it('offers no box, and no form, where the platform sets nothing up, since the way by hand consents to the app’s permissions alone', () => {
		for (const language of LANGUAGES) {
			for (const role of ['home', 'partner'] as const) {
				const { optional } = CATALOGUES[language].connection;
				const page = renderConnectPage(language, { ...view, role, setup: null });

				expect(page.html, `${language} ${role}`).not.toContain('<form');
				expect(page.html).not.toContain('type="checkbox"');
				expect(page.html).not.toContain(makePageText(language, optional.title));
				expect(page.hasForm).toBeUndefined();
			}
		}
	});
});

describe('the page that follows a session, and the permissions that the app holds', () => {
	it('names them once the session is over, by their short names, and says nothing where it holds none or while it runs', () => {
		for (const language of LANGUAGES) {
			const { optional } = CATALOGUES[language].connection;
			const { progress } = CATALOGUES[language].connection.setup;
			const list = OPTIONAL_CONSENTS.map((word) => optional.consents[word].name).join(', ');
			const held = renderSetupPage(
				language,
				makeSetupView({ optionalConsents: OPTIONAL_CONSENTS })
			).html;
			const running = renderSetupPage(
				language,
				makeSetupView({ state: 'running', optionalConsents: ['files'] })
			).html;
			const none = renderSetupPage(language, makeSetupView({})).html;

			expect(held, language).toContain(makePageText(language, progress.optionalHeld(list)));
			expect(running, language).not.toContain(
				makePageText(language, progress.optionalHeld(optional.consents.files.name))
			);
			expect(none, language).not.toContain(makePageText(language, progress.optionalHeld('')));
		}
	});
});
