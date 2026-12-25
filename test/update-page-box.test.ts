import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	renderRedirectPage,
	renderSetupPage,
	renderUpdatePage,
	sendRenderedPage
} from '../src/platform/connections/pages.js';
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
