import { randomUUID } from 'node:crypto';

import { SimulatedChats } from '../../src/product/simulator/chats.js';
import { SimulatedGraph } from '../../src/product/simulator/graph.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeSimulatorServer } from '../../src/product/simulator/server.js';
import { makeToken } from './bridge-process.js';
import { findFreePort, type ServiceEnv } from './service-process.js';
import { SimulatorControl } from './simulator.js';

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
	// The settings that point a platform at it, with the app registration it knows.
	readonly platformSettings: ServiceEnv;
	// Runs once, before Graph answers the next read of the organization, which holds that answer
	// until the action is done: what another request does while the platform waits for Microsoft.
	beforeNextOrganization(action: () => Promise<void>): void;
	// The next request to the token endpoint, or to Graph's organization, gets a 503, as a Microsoft
	// that is too busy answers, and the one after it is answered as usual.
	failNextRequestTo(endpoint: 'token' | 'organization'): void;
	close(): Promise<void>;
}

export async function startFakeMicrosoft(): Promise<FakeMicrosoft> {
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
			BRIDGE_MICROSOFT_CLIENT_SECRET: clientSecret
		},
		beforeNextOrganization: (action) => {
			beforeOrganization = action;
		},
		failNextRequestTo: (endpoint) => {
			failures.add(endpoint);
		},
		close: () => server.close()
	};
}
