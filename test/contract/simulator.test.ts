import { randomUUID } from 'node:crypto';

import { makeSimulatorAdapter } from '../../src/product/simulator/adapter.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeToken } from '../harness/bridge-process.js';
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
	const email = 'alice@contoso.test';
	microsoft.addUser(home.id, { email, type: 'Member' });
	microsoft.addUser(partner.id, { email, type: 'Guest' });
	const makeAdapter = (clientSecret: string): ReturnType<typeof makeSimulatorAdapter> =>
		makeSimulatorAdapter({
			microsoft,
			publicUrl: 'http://simulator.test',
			client: { clientId: app.clientId, clientSecret }
		});

	return {
		adapter: makeAdapter(app.clientSecret),
		adapterWithWrongSecret: makeAdapter(makeToken()),
		redirectUri: app.redirectUri,
		licensed: { tenantId: home.id, email, type: 'Member' },
		guest: { tenantId: partner.id, email, type: 'Guest' },
		signIn: async (url, signInEmail) => {
			const request = new URL(url);
			const tenantId = request.pathname.split('/')[1] ?? '';
			const outcome = microsoft.signIn(tenantId, request.searchParams, signInEmail);
			if (!outcome.ok) throw new Error(`The simulated sign-in failed: ${outcome.problem}`);
			return new URL(outcome.redirectTo);
		}
	};
});
