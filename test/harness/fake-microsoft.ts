import { randomUUID, X509Certificate } from 'node:crypto';

import { makeCodeChallenge, SIGN_IN_SCOPES } from '../../src/product/port.js';
import { SimulatedChats } from '../../src/product/simulator/chats.js';
import { SimulatedGraph } from '../../src/product/simulator/graph.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeSimulatorServer } from '../../src/product/simulator/server.js';
import { makeSubmissionUrl, readForm, visit } from './browser.js';
import { makeToken } from './bridge-process.js';
import { makeTestCertificate, type TestCertificate } from './certificates.js';
import { findFreePort, type ServiceEnv } from './service-process.js';
import { SimulatorControl } from './simulator.js';

// LINAGORA's onboarding app as Microsoft knows it, with the certificate its credential is: the
// platform signs its token requests with the private key, which a test hides as a canary.
export interface FakeOnboardingApp extends TestCertificate {
	readonly clientId: string;
}

const ONBOARDING_APP_NAME = 'Twake Teams Connect onboarding';

// Microsoft as a platform that connects tenants reaches it: its sign-in and consent pages, its
// token endpoint and Graph's organization, which the Teams simulator plays over HTTP. Its tenants and
// their administrators come from its control surface, and the platform's redirect URIs join the app
// registration as the platform's script adds them.
export interface FakeMicrosoft {
	// Where Microsoft's sign-in is, and Graph.
	readonly authorityUrl: string;
	readonly graphUrl: string;
	// The app registration it knows: the platform's, whose secret is a canary.
	readonly clientId: string;
	readonly clientSecret: string;
	readonly control: SimulatorControl;
	// The settings that point a platform at it, with the app registration it knows: the onboarding
	// app's too where the fake plays it, which a platform without them does not use.
	readonly platformSettings: ServiceEnv;
	// The onboarding app, where the fake plays it.
	readonly onboardingApp: FakeOnboardingApp | null;
	// A person's link, as the bridge makes it: an account signs in to the bridge's app, whose app registration
	// is this fake's, and the bridge keeps the refresh token that the sign-in gives.
	linkAsBridge(tenantId: string, address: string): Promise<BridgeLink>;
	// The bridge's refresh of a link's access for the permissions it asks for apart, the files', the
	// photos' or the edits': it gives an access where the tenant consented to them, which a session's grant
	// does, and `consent_required` where not, the link's refresh token left to serve.
	refreshAsBridge(link: BridgeLink, scopes: readonly string[]): Promise<BridgeRefresh>;
	// The status that Graph answers to a read of a profile photo with this access, and whether the access
	// reads files: what a refresh for the photos', or the files', permission gave.
	readPhotoAsBridge(accessToken: string, userId: string): Promise<number>;
	canReadFilesAsBridge(accessToken: string): boolean;
	// What a refresh for the edits' permission gave: whether the access edits and deletes, and the status
	// that Graph answers to the edit of a message the account wrote, with the text as a paragraph, and to
	// its deletion: 204 with that access, 403 with the access of the sign-in's permissions.
	canEditAsBridge(accessToken: string): boolean;
	editAsBridge(
		accessToken: string,
		chatId: string,
		messageId: string,
		text: string
	): Promise<number>;
	deleteAsBridge(accessToken: string, chatId: string, messageId: string): Promise<number>;
	// Runs once, before Graph answers the next read of the organization, which holds that answer
	// until the action is done: what another request does while the platform waits for Microsoft.
	beforeNextOrganization(action: () => Promise<void>): void;
	// The next request to the token endpoint, or to Graph's organization, gets a 503, as a Microsoft
	// that is too busy answers, and the one after it is answered as usual.
	failNextRequestTo(endpoint: 'token' | 'organization'): void;
	close(): Promise<void>;
}

// A link of an account to the bridge's app: the tenant it is in, and the refresh token that the bridge keeps,
// which each refresh replaces.
export interface BridgeLink {
	readonly tenantId: string;
	refreshToken: string;
}

export type BridgeRefresh =
	| { readonly ok: true; readonly accessToken: string }
	| { readonly ok: false; readonly error: string };

export interface FakeMicrosoftOptions {
	// Whether Microsoft knows LINAGORA's onboarding app, which the platform then signs a tenant admin
	// in with. Off by default: a platform whose settings name no onboarding app connects tenants as it
	// did before.
	readonly onboardingApp?: boolean;
	// Whether the onboarding app's tokens carry every permission that their account consented to for
	// the app before, as Entra's do. Off by default, as the platform's sessions never meet it: each
	// deletes the app's enterprise application at its end.
	readonly onboardingCarriesConsents?: boolean;
}

export async function startFakeMicrosoft(
	options: FakeMicrosoftOptions = {}
): Promise<FakeMicrosoft> {
	const port = await findFreePort();
	const authorityUrl = `http://127.0.0.1:${port}`;
	const clientId = randomUUID();
	const clientSecret = makeToken();
	const microsoft = new SimulatedMicrosoft(
		{
			clientId,
			credential: { secret: clientSecret },
			// The redirect URI a bridge signs in with: the platform's bridges run their own simulators.
			redirectUri: `${authorityUrl}/signin/callback`,
			authorityUrl
		},
		[]
	);
	let onboardingApp: FakeOnboardingApp | null = null;
	if (options.onboardingApp === true) {
		const certificate = makeTestCertificate();
		onboardingApp = { ...certificate, clientId: randomUUID() };
		microsoft.registerOnboardingApp({
			clientId: onboardingApp.clientId,
			certificate: new X509Certificate(certificate.certificatePem),
			displayName: ONBOARDING_APP_NAME,
			carriesEarlierConsents: options.onboardingCarriesConsents === true
		});
	}
	const graph = new SimulatedGraph(microsoft);
	const chats = new SimulatedChats(microsoft, graph);
	const server = makeSimulatorServer(microsoft, graph, chats);
	let beforeOrganization: (() => Promise<void>) | null = null;
	const failures = new Set<string>();
	server.addHook('onRequest', async (request, reply) => {
		const { pathname } = new URL(request.url, authorityUrl);
		const endpoint = pathname.endsWith('/oauth2/v2.0/token')
			? 'token'
			: pathname.endsWith('/organization')
				? 'organization'
				: null;
		if (endpoint !== null && failures.delete(endpoint)) {
			await reply.code(503).send({ error: 'temporarily_unavailable' });
			return;
		}
		if (endpoint !== 'organization') return;
		const action = beforeOrganization;
		beforeOrganization = null;
		await action?.();
	});
	await server.listen({ host: '127.0.0.1', port });
	const graphUrl = `${authorityUrl}/v1.0`;
	return {
		authorityUrl,
		graphUrl,
		clientId,
		clientSecret,
		control: new SimulatorControl(authorityUrl),
		platformSettings: {
			MICROSOFT_AUTHORITY_URL: authorityUrl,
			MICROSOFT_GRAPH_URL: graphUrl,
			BRIDGE_MICROSOFT_CLIENT_ID: clientId,
			BRIDGE_MICROSOFT_CLIENT_SECRET: clientSecret,
			...(onboardingApp === null
				? {}
				: {
						ONBOARDING_MICROSOFT_CLIENT_ID: onboardingApp.clientId,
						ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: onboardingApp.certificatePem,
						ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: onboardingApp.privateKeyPem
					})
		},
		onboardingApp,
		linkAsBridge: async (tenantId, address) => {
			const verifier = `${randomUUID()}${randomUUID()}`;
			const redirectUri = `${authorityUrl}/signin/callback`;
			const url = new URL(`/${tenantId}/oauth2/v2.0/authorize`, authorityUrl);
			url.search = new URLSearchParams({
				client_id: clientId,
				response_type: 'code',
				redirect_uri: redirectUri,
				scope: SIGN_IN_SCOPES.join(' '),
				state: 'link',
				code_challenge: makeCodeChallenge(verifier),
				code_challenge_method: 'S256'
			}).toString();
			const form = readForm((await visit(url)).html, url);
			const answered = await visit(makeSubmissionUrl(form, { login: address }));
			const code = answered.location?.searchParams.get('code') ?? null;
			if (code === null)
				throw new Error(`The account did not sign in to the bridge's app: ${answered.status}`);
			const response = await fetch(`${authorityUrl}/${tenantId}/oauth2/v2.0/token`, {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: new URLSearchParams({
					grant_type: 'authorization_code',
					client_id: clientId,
					client_secret: clientSecret,
					code,
					redirect_uri: redirectUri,
					code_verifier: verifier,
					scope: SIGN_IN_SCOPES.join(' ')
				})
			});
			const tokens = (await response.json()) as { refresh_token?: string };
			if (tokens.refresh_token === undefined) throw new Error('The sign-in gave no refresh token');
			return { tenantId, refreshToken: tokens.refresh_token };
		},
		refreshAsBridge: async (link, scopes) => {
			const refreshed = await microsoft.refresh({
				clientId,
				clientSecret,
				refreshToken: link.refreshToken,
				scopes
			});
			if (!refreshed.ok) return { ok: false, error: refreshed.error };
			link.refreshToken = refreshed.refreshToken;
			return { ok: true, accessToken: refreshed.accessToken };
		},
		readPhotoAsBridge: async (accessToken, userId) =>
			(await chats.readPhoto(accessToken, userId)).status,
		canReadFilesAsBridge: (accessToken) => microsoft.hasFileAccess(accessToken),
		canEditAsBridge: (accessToken) => microsoft.hasEditAccess(accessToken),
		editAsBridge: async (accessToken, chatId, messageId, text) =>
			(
				await chats.editMessageAs(accessToken, chatId, messageId, {
					body: { contentType: 'html', content: `<p>${text}</p>` }
				})
			).status,
		deleteAsBridge: async (accessToken, chatId, messageId) =>
			(await chats.softDeleteAs(accessToken, chatId, messageId)).status,
		beforeNextOrganization: (action) => {
			beforeOrganization = action;
		},
		failNextRequestTo: (endpoint) => {
			failures.add(endpoint);
		},
		close: () => server.close()
	};
}
