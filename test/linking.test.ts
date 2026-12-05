import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import {
	followRedirect,
	makeSubmissionUrl,
	readForm,
	visit,
	type Page
} from './harness/browser.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import { useStack, type InternalUser, type Stack } from './harness/stack.js';
import { dumpDatabase } from './harness/postgres.js';
import { waitForValue, waitUntil } from './harness/wait.js';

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
			'Liaison supprimée : Fabrikam.'
		);
		expect(await askBot(stack(), frank, roomId, 'status')).toBe(
			'État de vos liaisons :\n• Contoso : active (compte sous licence)\n• Fabrikam : aucune'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink Fabrikam')).toBe(
			'Vous n’avez pas de liaison avec Fabrikam.'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink')).toBe('Liaison supprimée : Contoso.');
		expect(await askBot(stack(), frank, roomId, 'status')).toBe(
			'État de vos liaisons :\n• Contoso : aucune\n• Fabrikam : aucune'
		);
		expect(await askBot(stack(), frank, roomId, 'unlink')).toBe('Vous n’avez aucune liaison.');
	});

	it('refuses an expired or reused state, while the sign-in URL opens sign-ins until its tenant is linked', async () => {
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
		const afterLink = await visit(url);

		expect(expired.status).toBe(400);
		expect(expired.html).toMatch(/Cette connexion a expiré ou a déjà servi/);
		expect(linked.status).toBe(200);
		expect(reused.status).toBe(400);
		expect(reused.html).toMatch(/Cette connexion a expiré ou a déjà servi/);
		expect(afterLink.location).toBeNull();
		expect(afterLink.html).toMatch(/est déjà lié : cette adresse n’ouvre plus de connexion/);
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
		expect(otherAccount.html).toMatch(/avec un autre compte que celui de votre liaison/);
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

		const { urls } = await requestSignInUrls(stack(), alice);

		expect([...urls.keys()]).toEqual(['Contoso', 'Fabrikam']);
		for (const url of urls.values()) {
			expect(url.startsWith(`${stack().bridge.httpUrl}/signin/`)).toBe(true);
		}
		expect(new Set(urls.values()).size).toBe(2);
	});
});

interface SignInUrls {
	readonly roomId: string;
	// Each tenant's sign-in URL by tenant name, in the order of the bot's notice.
	readonly urls: ReadonlyMap<string, string>;
}

// Follows a sign-in URL to the simulator's page, signs in there with the address, and returns the
// page of the bridge's callback. The state, the code and the tokens join the canaries.
async function signIn(
	stack: Stack,
	url: string,
	email: string,
	atTenantId: string | null = null
): Promise<Page> {
	return completeSignIn(stack, await startSignIn(stack, url, email, atTenantId));
}

// Signs in on the simulator's page and returns the callback URL the page sends the browser to.
async function startSignIn(
	stack: Stack,
	url: string,
	email: string,
	// Another tenant's sign-in page than the URL's, as someone who edits the address would reach.
	atTenantId: string | null = null
): Promise<URL> {
	const authorize = await followRedirect(url);
	if (atTenantId !== null) {
		authorize.pathname = authorize.pathname.replace(/^\/[^/]+\//, `/${atTenantId}/`);
	}
	const form = readForm((await visit(authorize)).html, authorize);
	const callback = await followRedirect(makeSubmissionUrl(form, { login: email }));
	for (const name of ['state', 'code']) {
		stack.logGuard.addCanary(callback.searchParams.get(name) ?? '');
	}
	return callback;
}

async function completeSignIn(stack: Stack, callback: URL): Promise<Page> {
	const page = await visit(callback);
	for (const token of await stack.simulator.listIssuedTokens()) stack.logGuard.addCanary(token);
	return page;
}

// Sends a message to the bridge bot and returns its answer: the bot's next message in the room.
async function askBot(
	stack: Stack,
	user: InternalUser,
	roomId: string,
	text: string
): Promise<string> {
	const before = (await user.matrix.fetchMessages(roomId, stack.botUserId)).length;
	await user.matrix.sendText(roomId, text);
	const answer = await waitForValue(
		async () => (await user.matrix.fetchMessages(roomId, stack.botUserId))[before] ?? null,
		`the bridge bot's answer to ${text}`
	);
	return answer.body ?? '';
}

// The bridge bot's nth message in the room that matches.
async function waitForBotMessage(
	stack: Stack,
	user: InternalUser,
	roomId: string,
	pattern: RegExp,
	nth = 1
): Promise<TimelineMessage> {
	return waitForValue(
		async () => {
			const messages = await user.matrix.fetchMessages(roomId, stack.botUserId);
			return messages.filter((message) => pattern.test(message.body ?? ''))[nth - 1] ?? null;
		},
		`the bridge bot's message ${String(pattern)}`
	);
}

// Sends link to the bridge bot in a new direct chat, and returns the chat and the sign-in URLs.
async function requestSignInUrls(stack: Stack, user: InternalUser): Promise<SignInUrls> {
	const roomId = await stack.openDirectChat(user.matrix);
	await user.matrix.sendText(roomId, 'link');
	const answer = await stack.waitForAnswer(user.matrix, roomId);
	return { roomId, urls: readSignInUrls(stack, answer.body) };
}

// The sign-in URLs of a notice by tenant name, one per line as "• <tenant> : <URL>". Each URL's
// token joins the canaries: no log line may hold it.
function readSignInUrls(stack: Stack, body: string | null): Map<string, string> {
	const urls = new Map(
		[...(body ?? '').matchAll(/^• (.+) : (\S+)$/gm)].map(([, tenant = '', url = '']) => [
			tenant,
			url
		])
	);
	for (const url of urls.values()) {
		stack.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
	}
	return urls;
}
