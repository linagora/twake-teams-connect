import { randomUUID, X509Certificate } from 'node:crypto';

import { SimulatedChats } from '../../src/product/simulator/chats.js';
import { SimulatedGraph } from '../../src/product/simulator/graph.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeSimulatorServer } from '../../src/product/simulator/server.js';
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
	// Runs once, before Graph answers the next read of the organization, which holds that answer
	// until the action is done: what another request does while the platform waits for Microsoft.
	beforeNextOrganization(action: () => Promise<void>): void;
	// The next request to the token endpoint, or to Graph's organization, gets a 503, as a Microsoft
	// that is too busy answers, and the one after it is answered as usual.
	failNextRequestTo(endpoint: 'token' | 'organization'): void;
	close(): Promise<void>;
}

export interface FakeMicrosoftOptions {
	// Whether Microsoft knows LINAGORA's onboarding app, which the platform then signs a tenant admin
	// in with. Off by default: a platform whose settings name no onboarding app connects tenants as it
	// did before.
	readonly onboardingApp?: boolean;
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
			displayName: ONBOARDING_APP_NAME
		});
	}
	const graph = new SimulatedGraph(microsoft);
	const server = makeSimulatorServer(microsoft, graph, new SimulatedChats(microsoft, graph));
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
		beforeNextOrganization: (action) => {
			beforeOrganization = action;
		},
		failNextRequestTo: (endpoint) => {
			failures.add(endpoint);
		},
		close: () => server.close()
	};
}
