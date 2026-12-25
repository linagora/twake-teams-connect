import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { followRedirect, readForm, visit } from './harness/browser.js';
import {
	expectPageInLanguage,
	LANGUAGE_CHOICES,
	MICROSOFT_ASKS,
	UNKNOWN_SIGN_IN_URL_TITLES
} from './harness/languages.js';
import {
	askBot,
	completeSignIn,
	readSignInUrls,
	requestSignInUrls,
	signIn,
	startSignIn,
	waitForBotMessage
} from './harness/linking.js';
import { useStack } from './harness/stack.js';
import { dumpDatabase } from './harness/postgres.js';
import { waitUntil } from './harness/wait.js';

// Short enough to wait for, long enough for any sign-in the tests complete.
const SIGN_IN_TIMEOUT_SECONDS = 3;

describe('linking a Teams account', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace'],
		env: { SIGN_IN_TIMEOUT_SECONDS: String(SIGN_IN_TIMEOUT_SECONDS) }
	});

	it('keeps no Teams token, code, state or sign-in URL in its database once its notices are sent', async () => {
		const grace = await stack().registerInternalUser('grace');
		const { home, partner } = stack().teams;
		const colleague = `colleague-${randomUUID().slice(0, 8)}@${home.emailDomain}`;
		await stack().simulator.addUser(home.id, grace.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, colleague, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), grace);

		await signIn(stack(), urls.get(partner.name) ?? '', colleague);
		await signIn(stack(), urls.get(home.name) ?? '', grace.entry.email);
		await waitForBotMessage(stack(), grace, roomId, /^Liaison établie/);

		// The relay finishes a notice just after the homeserver shows it.
		await waitUntil(async () => {
			const dump = await dumpDatabase(stack().databaseUrl);
			return stack().logGuard.canaries.every((secret) => !dump.includes(secret));
		}, 'a database dump without any secret');
	});

	it('opens its pages in the language the browser prefers among the seven, names it for the browser and for a screen reader, and lets no cache give it to a reader of another', async () => {
		const unknown = `${stack().bridge.httpUrl}/signin/no-such-token`;

		const answers = await Promise.all(
			LANGUAGE_CHOICES.map(async ([acceptLanguage, language]) => ({
				acceptLanguage,
				language,
				page: await visit(unknown, { 'accept-language': acceptLanguage })
			}))
		);

		for (const { acceptLanguage, language, page } of answers) {
			expect(page.status, acceptLanguage).toBe(404);
			expect(page.html, acceptLanguage).toContain(
				`<h1>${UNKNOWN_SIGN_IN_URL_TITLES[language]}</h1>`
			);
			expectPageInLanguage(page, language, acceptLanguage);
		}
	});

	it('answers status tenant by tenant, and unlink ends the link of one tenant or all of them', async () => {
		const frank = await stack().registerInternalUser('frank');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, frank.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, frank.entry.email, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), frank);
		for (const url of urls.values()) await signIn(stack(), url, frank.entry.email);
		await waitForBotMessage(stack(), frank, roomId, /^Liaison établie/, 2);

		expect(await askBot(stack(), frank, roomId, 'status')).toBe(
			'État de vos liaisons :\n• Contoso : active (compte sous licence)\n• Fabrikam : active (compte invité)'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink Nowhere')).toBe(
			'Aucun de vos tenants ne porte ce nom. Vos tenants : Contoso, Fabrikam.'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink fabrikam')).toBe(
			'Liaison supprimée : Fabrikam. Vous quittez les salons de ce tenant.'
		);
		expect(await askBot(stack(), frank, roomId, 'status')).toBe(
			'État de vos liaisons :\n• Contoso : active (compte sous licence)\n• Fabrikam : aucune'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink Fabrikam')).toBe(
			'Vous n’avez pas de liaison avec Fabrikam.'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink')).toBe(
			'Liaison supprimée : Contoso. Vous quittez les salons de ce tenant.'
		);
		expect(await askBot(stack(), frank, roomId, 'status')).toBe(
			'État de vos liaisons :\n• Contoso : aucune\n• Fabrikam : aucune'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink')).toBe('Vous n’avez aucune liaison.');
	});

	it('refuses an expired or reused state, in the language the browser prefers, while the sign-in URL opens sign-ins until its tenant is linked', async () => {
		const erin = await stack().registerInternalUser('erin');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, erin.entry.email, 'Member');
		const url = (await requestSignInUrls(stack(), erin)).urls.get(home.name) ?? '';

		const late = await startSignIn(stack(), url, erin.entry.email);
		await sleep(SIGN_IN_TIMEOUT_SECONDS * 1_000 + 500);
		const expired = await completeSignIn(stack(), late);
		const onTime = await startSignIn(stack(), url, erin.entry.email);
		const linked = await completeSignIn(stack(), onTime);
		const reused = await completeSignIn(stack(), onTime);
		const reusedInGerman = await completeSignIn(stack(), onTime, { 'accept-language': 'de-DE' });
		const afterLink = await visit(url);

		expect(expired.status).toBe(400);
		expect(expired.html).toMatch(/Cette connexion a expiré ou a déjà servi/);
		expect(linked.status).toBe(200);
		expect(reused.status).toBe(400);
		expect(reused.html).toMatch(/Cette connexion a expiré ou a déjà servi/);
		expect(reusedInGerman.status).toBe(400);
		expect(reusedInGerman.html).toContain('<h1>Anmeldung abgelaufen</h1>');
		expectPageInLanguage(reusedInGerman, 'de', 'de-DE');
		expect(afterLink.location).toBeNull();
		expect(afterLink.html).toMatch(/est déjà lié\u00A0: cette adresse n’ouvre plus de connexion/);
	});

	it('refuses an account of another tenant than the URL’s, or with another address, and makes no link', async () => {
		const dave = await stack().registerInternalUser('dave');
		const { home, partner } = stack().teams;
		const colleague = `colleague-${randomUUID().slice(0, 8)}@${home.emailDomain}`;
		await stack().simulator.addUser(home.id, dave.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, colleague, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), dave);
		const partnerUrl = urls.get(partner.name) ?? '';

		const otherAccount = await signIn(stack(), partnerUrl, colleague);
		const otherTenant = await signIn(stack(), partnerUrl, dave.entry.email, home.id);

		expect(otherAccount.status).toBe(403);
		expect(otherAccount.html).toContain(`avec le compte ${colleague}`);
		expect(otherTenant.status).toBe(403);
		expect(otherTenant.html).toMatch(/un compte d’un autre tenant que Fabrikam/);
		await dave.matrix.sendText(roomId, 'link');
		const again = await waitForBotMessage(stack(), dave, roomId, /^Pour lier/, 2);
		expect([...readSignInUrls(stack(), again.body).keys()]).toEqual([home.name, partner.name]);
	});

	it('links a guest account, confirms it in the direct chat and sends the browser back to Twake Chat', async () => {
		const carol = await stack().registerInternalUser('carol');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(partner.id, carol.entry.email, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), carol);

		const callback = await signIn(stack(), urls.get(partner.name) ?? '', carol.entry.email);

		expect(callback.status).toBe(200);
		expect(callback.html).toContain(`href="${stack().teams.twakeChatUrl}"`);
		const confirmation = await waitForBotMessage(stack(), carol, roomId, /^Liaison établie/);
		expect(confirmation.body).toBe(
			`Liaison établie avec Fabrikam : la passerelle agit dans Teams par votre compte invité ${carol.entry.email}.`
		);
		await carol.matrix.sendText(roomId, 'link');
		const remaining = await waitForBotMessage(stack(), carol, roomId, /^Pour lier/, 2);
		expect([...readSignInUrls(stack(), remaining.body).keys()]).toEqual([home.name]);
	});

	it('opens, at each visit of a sign-in URL, a sign-in at its tenant with a fresh state and the address filled in', async () => {
		const bob = await stack().registerInternalUser('bob');
		const { home } = stack().teams;
		const url = (await requestSignInUrls(stack(), bob)).urls.get(home.name) ?? '';

		const visits = [await followRedirect(url), await followRedirect(url)];

		for (const authorize of visits) {
			expect(`${authorize.origin}${authorize.pathname}`).toBe(
				`${stack().bridge.simulatorUrl}/${home.id}/oauth2/v2.0/authorize`
			);
			const query = Object.fromEntries(authorize.searchParams);
			expect(query).toEqual({
				client_id: stack().teams.clientId,
				response_type: 'code',
				redirect_uri: `${stack().bridge.httpUrl}/signin/callback`,
				response_mode: 'query',
				scope:
					'User.Read offline_access Chat.Read ChatMessage.Send Chat.Create ChatMember.ReadWrite',
				state: expect.stringMatching(/^[\w-]{43}$/),
				code_challenge: expect.stringMatching(/^[\w-]{43}$/),
				code_challenge_method: 'S256',
				login_hint: bob.entry.email
			});
			stack().logGuard.addCanary(query['state'] ?? '');
		}
		const [first, second] = visits.map((authorize) => authorize.searchParams.get('state'));
		expect(first).not.toBe(second);
		const page = await visit(visits[0] ?? '');
		expect(readForm(page.html, visits[0] ?? new URL(url)).fields.get('login')).toBe(
			bob.entry.email
		);
	});

	it('refuses link from an account missing from the allowlist, and sends it to the bridge admin', async () => {
		const mallory = await stack().registerUser('mallory');
		const roomId = await stack().openDirectChat(mallory);

		await mallory.sendText(roomId, 'link');

		expect((await stack().waitForAnswer(mallory, roomId)).body).toMatch(
			/administrateur de la passerelle/
		);
	});

	it('answers link with one sign-in URL per tenant of the allowlist entry, each named after its tenant', async () => {
		const alice = await stack().registerInternalUser('alice');

		const { urls, answer } = await requestSignInUrls(stack(), alice);

		expect([...urls.keys()]).toEqual(['Contoso', 'Fabrikam']);
		for (const url of urls.values()) {
			expect(url.startsWith(`${stack().bridge.httpUrl}/signin/`)).toBe(true);
		}
		expect(new Set(urls.values()).size).toBe(2);
		expect(answer.split('\n').at(-1)).toBe(MICROSOFT_ASKS.fr);
	});
});
