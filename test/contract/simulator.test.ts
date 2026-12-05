import { randomUUID } from 'node:crypto';

import { makeSimulatorAdapter } from '../../src/product/simulator/adapter.js';
import { SimulatedChats } from '../../src/product/simulator/chats.js';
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
	const chats = new SimulatedChats(microsoft, graph);
	const email = 'alice@contoso.test';
	const withoutEvents = 'bob@contoso.test';
	const withoutMembers = 'carol@contoso.test';
	const displayName = 'Alice';
	microsoft.addUser(home.id, { email, type: 'Member', displayName, lacks: [] });
	microsoft.addUser(partner.id, { email, type: 'Guest', displayName, lacks: [] });
	microsoft.addUser(partner.id, {
		email: withoutEvents,
		type: 'Guest',
		displayName: 'Bob',
		lacks: ['receiveEvents']
	});
	microsoft.addUser(partner.id, {
		email: withoutMembers,
		type: 'Guest',
		displayName: 'Carol',
		lacks: ['listMembers']
	});
	const makeAdapter = (clientSecret: string): ReturnType<typeof makeSimulatorAdapter> =>
		makeSimulatorAdapter({
			microsoft,
			graph,
			chats,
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
		withoutListMembers: { tenantId: partner.id, email: withoutMembers, type: 'Guest' },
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
		makeOneOnOneChat: async (account) => {
			const other = microsoft.addUser(home.id, {
				email: `${randomUUID()}@contoso.test`,
				type: 'Member',
				displayName: 'Grace Hopper',
				lacks: []
			});
			if (other === null) throw new Error('The simulator refused the chat partner');
			const created = await chats.createChat('oneOnOne', [other.id, account.teamsUserId]);
			const messageText = `Hello from ${randomUUID()}`;
			const posted =
				created === null
					? null
					: await chats.postMessage(created.chat.id, other.id, `<p>${messageText}</p>`);
			if (created === null || posted === null) throw new Error('The simulator refused the chat');
			return {
				chatId: created.chat.id,
				other: { tenantId: home.id, teamsUserId: other.id, displayName: other.displayName },
				messageId: posted.message.id,
				messageText,
				systemEventId: created.creation.message.id
			};
		},
		close: () => receiver.close()
	};
});
