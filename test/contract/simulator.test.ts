import { randomUUID } from 'node:crypto';

import { makeSimulatorAdapter } from '../../src/product/simulator/adapter.js';
import { SimulatedGraph } from '../../src/product/simulator/graph.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeToken } from '../harness/bridge-process.js';
import { startReceiver } from './receiver.js';
import { describeTeamsAdapterContract } from './teams-adapter.js';

describeTeamsAdapterContract('the simulator', async () => {
	const app = {
		clientId: randomUUID(),
		clientSecret: makeToken(),
		redirectUri: 'http://127.0.0.1:9/signin/callback'
	};
	const home = { id: randomUUID(), name: 'Contoso' };
	const partner = { id: randomUUID(), name: 'Fabrikam' };
	const microsoft = new SimulatedMicrosoft(app, [home, partner]);
	const graph = new SimulatedGraph(microsoft);
	const email = 'alice@contoso.test';
	const withoutEvents = 'bob@contoso.test';
	microsoft.addUser(home.id, { email, type: 'Member', lacks: [] });
	microsoft.addUser(partner.id, { email, type: 'Guest', lacks: [] });
	microsoft.addUser(partner.id, { email: withoutEvents, type: 'Guest', lacks: ['receiveEvents'] });
	const makeAdapter = (clientSecret: string): ReturnType<typeof makeSimulatorAdapter> =>
		makeSimulatorAdapter({
			microsoft,
			graph,
			publicUrl: 'http://simulator.test',
			client: { clientId: app.clientId, clientSecret }
		});
	const receiver = await startReceiver();

	return {
		adapter: makeAdapter(app.clientSecret),
		adapterWithWrongSecret: makeAdapter(makeToken()),
		redirectUri: app.redirectUri,
		licensed: { tenantId: home.id, email, type: 'Member' },
		guest: { tenantId: partner.id, email, type: 'Guest' },
		withoutReceiveEvents: { tenantId: partner.id, email: withoutEvents, type: 'Guest' },
		notificationUrl: receiver.notificationUrl,
		lifecycleNotificationUrl: receiver.lifecycleNotificationUrl,
		refusingUrl: receiver.refusingUrl,
		signIn: async (url, signInEmail) => {
			const request = new URL(url);
			const tenantId = request.pathname.split('/')[1] ?? '';
			const outcome = microsoft.signIn(tenantId, request.searchParams, signInEmail);
			if (!outcome.ok) throw new Error(`The simulated sign-in failed: ${outcome.problem}`);
			return new URL(outcome.redirectTo);
		},
		close: () => receiver.close()
	};
});
