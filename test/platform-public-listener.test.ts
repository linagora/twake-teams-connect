import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { visit } from './harness/browser.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	expectPageInLanguage,
	LANGUAGE_CHOICES,
	UNKNOWN_SIGN_IN_URL_TITLES,
	type Language
} from './harness/languages.js';
import {
	completeSignIn,
	hideIssuedTokens,
	requestSignInUrls,
	startSignIn,
	waitForBotMessage
} from './harness/linking.js';
import { makePagePolicy, readStylesheet, VIEWPORT_ELEMENT } from './harness/page-look.js';
import {
	CHART_VERSION,
	linkGuest,
	startPlatformOrganization,
	type PlatformOrganization
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { joinPortalRoom, waitForContents, type JoinedRoom } from './harness/portal-rooms.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';
import { waitForValue } from './harness/wait.js';

// Time for a message to reach the other organization, had the platform sent it there.
const SETTLING_MS = 3_000;

// A sign-in URL's token as a bridge makes them, which none of its URLs holds.
const UNKNOWN_SIGN_IN_TOKEN = randomBytes(32).toString('base64url');

// The titles of the platform's own pages: the sign-in callback of a state that matches no bridge,
// and of a bridge that does not run, in each language of the pages.
const UNKNOWN_CALLBACK_TITLES: Readonly<Record<Language, string>> = {
	de: 'Unbekannte Anmeldung',
	en: 'Unknown sign-in',
	es: 'Inicio de sesión desconocido',
	fr: 'Connexion inconnue',
	it: 'Accesso sconosciuto',
	ru: 'Неизвестный вход',
	vi: 'Đăng nhập không xác định'
};
const STOPPED_BRIDGE_TITLES: Readonly<Record<Language, string>> = {
	de: 'Bridge vorübergehend nicht verfügbar',
	en: 'Bridge unavailable for now',
	es: 'Puente no disponible por el momento',
	fr: 'Passerelle indisponible pour l’instant',
	it: 'Bridge non disponibile al momento',
	ru: 'Мост временно недоступен',
	vi: 'Cầu nối hiện không khả dụng'
};

// A chat of Teams that crossed into a portal room of its linked internal user.
interface CrossedChat {
	readonly guest: LinkedGuest;
	readonly room: JoinedRoom;
	readonly chatId: string;
	readonly teamsUserId: string;
}

describe("the platform's public listener", () => {
	const organizationIds = ['org-north', 'org-south'] as const;
	const synapses: OrganizationSynapse[] = [];
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let north: PlatformOrganization;
	let south: PlatformOrganization;
	let northChat: CrossedChat | null = null;

	// A Teams user's 1:1 with the linked guest, whose first message crosses into a portal room.
	const crossChat = async (
		{ bridge, teams }: PlatformOrganization,
		guest: LinkedGuest,
		text: string
	): Promise<CrossedChat & { readonly delivered: readonly (number | null)[] }> => {
		const teamsUserId = await bridge.simulator.addUser(
			teams.home.id,
			`colleague@${teams.home.emailDomain}`,
			'Member',
			[],
			'Colleague'
		);
		const chat = await bridge.simulator.createChat('oneOnOne', [teamsUserId, guest.teamsUserId]);
		const posted = await bridge.simulator.postMessage(chat.id, teamsUserId, `<p>${text}</p>`);
		const room = await joinPortalRoom(guest);
		const [received] = await waitForContents(guest, room, 1);
		expect(received?.content['body']).toBe(text);
		return {
			guest,
			room,
			chatId: chat.id,
			teamsUserId,
			delivered: posted.deliveries.map(({ status }) => status)
		};
	};
	const countHandled = (organization: PlatformOrganization): number =>
		platform.findBridgeLogLines(organization.bridge.id, 'notification handled').length;

	beforeAll(async () => {
		for (const _id of organizationIds) synapses.push(await startOrganizationSynapse());
		const [northSynapse, southSynapse] = synapses as [OrganizationSynapse, OrganizationSynapse];
		workplace = await startFakeWorkplace(
			new Map([
				['org-north', { chartVersion: CHART_VERSION, synapse: northSynapse }],
				['org-south', { chartVersion: CHART_VERSION, synapse: southSynapse }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		north = await startPlatformOrganization(platform, workplace, 'org-north', northSynapse, 'ana');
		south = await startPlatformOrganization(platform, workplace, 'org-south', southSynapse, 'ben');
	}, 600_000);

	afterEach(async () => {
		for (const { bridge } of [north, south]) await hideIssuedTokens(bridge);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		for (const synapse of synapses) await synapse.remove();
		expect(failures).toEqual([]);
	});

	it('serves the bridges’ public paths and the sign-in callback, and nothing else', async () => {
		const bridgeUrl = `${platform.publicUrl}/bridges/${north.bridge.id}`;
		const statuses = await Promise.all(
			[
				fetch(`${platform.publicUrl}/api/bridges`, {
					headers: { authorization: `Bearer ${platform.adminToken}` }
				}),
				fetch(`${platform.publicUrl}/health/ready`),
				fetch(`${platform.publicUrl}/metrics`),
				fetch(`${bridgeUrl}/_matrix/app/v1/ping`, { method: 'POST', body: '{}' }),
				fetch(`${bridgeUrl}/_matrix/app/v1/transactions/1`, { method: 'PUT', body: '{}' }),
				fetch(`${bridgeUrl}/health/ready`),
				// The bridge's own callback: the platform serves one for every bridge.
				fetch(`${bridgeUrl}/signin/callback?state=anything&code=anything`)
			].map(async (answer) => (await answer).status)
		);
		// Paths as they are written, which fetch would resolve first: encoded dot segments that
		// would leave the public paths, and paths a URL does not read.
		const raw = await Promise.all(
			[
				`/bridges/${north.bridge.id}/signin/%2e%2e/_matrix/app/v1/ping`,
				`/bridges/${north.bridge.id}//[`,
				`/bridges/${north.bridge.id}//a:b/x`,
				// The bridge's own callback, spelled as its router reads it.
				`/bridges/${north.bridge.id}/signin/%63allback?state=anything&code=anything`
			].map((path) => sendRawGet(platform.publicUrl, path))
		);
		const signInPage = await visit(`${bridgeUrl}/signin/${UNKNOWN_SIGN_IN_TOKEN}`);
		const filePage = await visit(`${bridgeUrl}/files/no-such-secret`);
		const unknownCallback = await visit(
			`${platform.publicUrl}/signin/callback?state=anything&code=anything`
		);
		const stoppedCallback = await visit(
			`${platform.publicUrl}/signin/callback?state=0123456789ab.anything&code=anything`
		);

		expect(statuses).toEqual([404, 404, 404, 404, 404, 404, 404]);
		expect(raw).toEqual([404, 404, 404, 404]);
		// The bridge's own pages, which the public listener forwarded.
		expect(signInPage.status).toBe(404);
		expect(signInPage.html).toContain('Adresse de connexion inconnue');
		expect(filePage.status).toBe(404);
		expect(filePage.html).toContain('Fichier introuvable');
		expect(unknownCallback.status).toBe(404);
		expect(unknownCallback.html).toContain('Connexion inconnue');
		expect(stoppedCallback.status).toBe(503);
		expect(stoppedCallback.html).toContain('Passerelle indisponible');
	});

	it("answers a browser that reaches no bridge in the language it prefers among the seven, and forwards a bridge's page in it", async () => {
		const unknownCallback = `${platform.publicUrl}/signin/callback?state=anything&code=anything`;
		const stoppedCallback = `${platform.publicUrl}/signin/callback?state=0123456789ab.anything&code=anything`;
		const bridgeSignIn = `${platform.publicUrl}/bridges/${north.bridge.id}/signin/${UNKNOWN_SIGN_IN_TOKEN}`;

		const answers = await Promise.all(
			LANGUAGE_CHOICES.map(async ([acceptLanguage, language]) => {
				const headers = { 'accept-language': acceptLanguage };
				return {
					acceptLanguage,
					language,
					unknown: await visit(unknownCallback, headers),
					stopped: await visit(stoppedCallback, headers),
					forwarded: await visit(bridgeSignIn, headers)
				};
			})
		);

		for (const { acceptLanguage, language, unknown, stopped, forwarded } of answers) {
			expect(unknown.status, acceptLanguage).toBe(404);
			expect(unknown.html, acceptLanguage).toContain(
				`<h1>${UNKNOWN_CALLBACK_TITLES[language]}</h1>`
			);
			expect(stopped.status, acceptLanguage).toBe(503);
			expect(stopped.html, acceptLanguage).toContain(`<h1>${STOPPED_BRIDGE_TITLES[language]}</h1>`);
			expect(forwarded.status, acceptLanguage).toBe(404);
			expect(forwarded.html, acceptLanguage).toContain(
				`<h1>${UNKNOWN_SIGN_IN_URL_TITLES[language]}</h1>`
			);
			for (const page of [unknown, stopped, forwarded]) {
				expectPageInLanguage(page, language, acceptLanguage);
			}
		}
	});

	it('shows its own pages and those of a bridge that it forwards with one stylesheet, at the width of the screen, under a policy that lets a browser use nothing else, the bridge’s in a sandbox of its own', async () => {
		const bridgeUrl = `${platform.publicUrl}/bridges/${north.bridge.id}`;
		const own = await visit(`${platform.publicUrl}/signin/callback?state=anything&code=anything`);
		const stopped = await visit(
			`${platform.publicUrl}/signin/callback?state=0123456789ab.anything&code=anything`
		);
		const signIn = await visit(`${bridgeUrl}/signin/${UNKNOWN_SIGN_IN_TOKEN}`);
		const file = await visit(`${bridgeUrl}/files/no-such-secret`);

		for (const { html } of [own, stopped, signIn, file]) {
			expect(html).toContain(VIEWPORT_ELEMENT);
			expect(readStylesheet(html)).toBe(readStylesheet(own.html));
		}
		for (const { html, headers } of [own, stopped]) {
			expect(headers.get('content-security-policy')).toBe(makePagePolicy(html));
		}
		for (const { html, headers } of [signIn, file]) {
			expect(headers.get('content-security-policy')).toBe(`sandbox; ${makePagePolicy(html)}`);
			expect(headers.getSetCookie()).toEqual([]);
		}
	});

	it("links a guest account through the bridge bot's sign-in URL and the shared callback, and messages cross both ways, Graph's validations and notifications coming through the public listener", async () => {
		const { bridge, teams, entry } = north;
		const user = await bridge.registerInternalUser(entry);
		const teamsUserId = await bridge.simulator.addUser(teams.partner.id, entry.email, 'Guest');
		const { roomId, urls } = await requestSignInUrls(bridge, user);
		const signInUrl = urls.get(teams.partner.name) ?? '';

		const callback = await startSignIn(bridge, signInUrl, entry.email);
		const page = await completeSignIn(bridge, callback);

		expect(signInUrl.startsWith(`${platform.publicUrl}/bridges/${bridge.id}/signin/`)).toBe(true);
		expect(`${callback.origin}${callback.pathname}`).toBe(`${platform.publicUrl}/signin/callback`);
		expect(callback.searchParams.get('state')?.startsWith(`${bridge.id}.`)).toBe(true);
		expect(page.status).toBe(200);
		await waitForBotMessage(bridge, user, roomId, /^Liaison établie avec Fabrikam/);
		const subscription = await waitForValue(
			async () =>
				(await bridge.simulator.listSubscriptions()).find(
					(candidate) => candidate.userId === teamsUserId && candidate.validations > 0
				) ?? null,
			'the subscription, validated'
		);
		expect(subscription.notificationUrl).toBe(
			`${platform.publicUrl}/bridges/${bridge.id}/graph/notifications`
		);
		expect(subscription.lifecycleNotificationUrl).toBe(
			`${platform.publicUrl}/bridges/${bridge.id}/graph/lifecycle`
		);
		await waitForValue(
			async () =>
				platform
					.findBridgeLogLines(bridge.id, 'catch-up read')
					.some((line) => line['reason'] === 'linking')
					? true
					: null,
			"the catch-up of the link's chats"
		);
		const crossed = await crossChat(
			north,
			{ user, teamsUserId, roomId },
			`Bonjour Ana ${platform.logGuard.makeCanary()}`
		);
		const answer = `Bonjour à vous ${platform.logGuard.makeCanary()}`;
		await user.matrix.sendText(crossed.room.roomId, answer);
		const sent = await waitForValue(
			async () =>
				(await bridge.simulator.listMessages(crossed.chatId)).find(
					({ fromId }) => fromId === teamsUserId
				) ?? null,
			"the internal user's message in Teams"
		);

		expect(crossed.delivered).toEqual([202]);
		expect(sent.body.content).toContain(answer);
		northChat = crossed;
	}, 300_000);

	it("keeps two organizations' bridges apart: neither's internal users, rooms nor notifications reach the other", async () => {
		if (northChat === null) throw new Error('The chat did not cross');
		const ben = await linkGuest(platform, south.bridge, south.entry, south.teams.partner);

		const northPosted = await north.bridge.simulator.postMessage(
			northChat.chatId,
			northChat.teamsUserId,
			`<p>Pour Ana seulement ${platform.logGuard.makeCanary()}</p>`
		);
		await waitForContents(northChat.guest, northChat.room, 2);
		await sleep(SETTLING_MS);
		const handledInSouth = countHandled(south);
		const handledInNorth = countHandled(north);
		const southChat = await crossChat(
			south,
			ben,
			`Pour Ben seulement ${platform.logGuard.makeCanary()}`
		);
		await sleep(SETTLING_MS);

		expect(northPosted.deliveries.map(({ status }) => status)).toEqual([202]);
		expect(southChat.delivered).toEqual([202]);
		// Each bridge handled its own notifications and got none of the other's.
		expect(handledInSouth).toBe(0);
		expect(handledInNorth).toBeGreaterThan(0);
		expect(countHandled(north)).toBe(handledInNorth);
		for (const organization of [north, south]) {
			expect(platform.findBridgeLogLines(organization.bridge.id, 'notification dropped')).toEqual(
				[]
			);
		}
		// Each internal user was invited to their own portal room alone, which they joined.
		expect(await northChat.guest.user.matrix.fetchInvites()).toEqual([]);
		expect(await ben.user.matrix.fetchInvites()).toEqual([]);
		const subscriptions = await south.bridge.simulator.listSubscriptions();
		expect(
			subscriptions.map(({ userId, notificationUrl }) => ({ userId, notificationUrl }))
		).toEqual([
			{
				userId: ben.teamsUserId,
				notificationUrl: `${platform.publicUrl}/bridges/${south.bridge.id}/graph/notifications`
			}
		]);
	}, 300_000);
});

// A GET whose path goes as it is written, which fetch would resolve first.
function sendRawGet(baseUrl: string, path: string): Promise<number> {
	const { hostname, port } = new URL(baseUrl);
	return new Promise((resolve, reject) => {
		const sent = httpRequest({ host: hostname, port, path, method: 'GET' }, (answer) => {
			answer.resume();
			resolve(answer.statusCode ?? 0);
		});
		sent.on('error', reject);
		sent.end();
	});
}
