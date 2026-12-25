import { randomUUID } from 'node:crypto';

import type { ChatMember } from '../../src/product/port.js';
import { makeSimulatorAdapter } from '../../src/product/simulator/adapter.js';
import { SimulatedChats } from '../../src/product/simulator/chats.js';
import { SimulatedGraph } from '../../src/product/simulator/graph.js';
import { SimulatedMicrosoft } from '../../src/product/simulator/microsoft.js';
import { makeToken } from '../harness/bridge-process.js';
import { startReceiver } from './receiver.js';
import { CONTRACT_IMAGE, describeTeamsAdapterContract } from './teams-adapter.js';

describeTeamsAdapterContract('the simulator', async () => {
	const app = {
		clientId: randomUUID(),
		clientSecret: makeToken(),
		redirectUri: 'http://127.0.0.1:9/signin/callback'
	};
	const home = { id: randomUUID(), name: 'Contoso' };
	const partner = { id: randomUUID(), name: 'Fabrikam' };
	// A tenant whose tenant admin consented neither to the bridge reading files, nor to it reading
	// photos, nor to it editing and deleting messages.
	const withoutConsents = { id: randomUUID(), name: 'Northwind' };
	const microsoft = new SimulatedMicrosoft(
		{
			clientId: app.clientId,
			credential: { secret: app.clientSecret },
			redirectUri: app.redirectUri,
			authorityUrl: 'http://127.0.0.1:9'
		},
		[home, partner, withoutConsents]
	);
	microsoft.setFileConsent(home.id, true);
	microsoft.setFileConsent(partner.id, true);
	microsoft.setPhotoConsent(home.id, true);
	microsoft.setPhotoConsent(partner.id, true);
	microsoft.setEditConsent(home.id, true);
	microsoft.setEditConsent(partner.id, true);
	const graph = new SimulatedGraph(microsoft);
	const chats = new SimulatedChats(microsoft, graph);
	const email = 'alice@contoso.test';
	const withoutEvents = 'bob@contoso.test';
	const withoutMembers = 'carol@contoso.test';
	const withoutSending = 'dan@contoso.test';
	const displayName = 'Alice';
	microsoft.addUser(home.id, { email, type: 'Member', displayName, lacks: [] });
	microsoft.addUser(partner.id, { email, type: 'Guest', displayName, lacks: [] });
	const erin = microsoft.addUser(partner.id, {
		email: 'erin@fabrikam.test',
		type: 'Member',
		displayName: 'Erin',
		lacks: []
	});
	if (erin === null) throw new Error('The simulator refused the partner');
	const withoutChatCreation = 'frank@fabrikam.test';
	microsoft.addUser(partner.id, {
		email: withoutChatCreation,
		type: 'Guest',
		displayName: 'Frank',
		lacks: ['resolveIdentity', 'createChat']
	});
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
	microsoft.addUser(partner.id, {
		email: withoutSending,
		type: 'Guest',
		displayName: 'Dan',
		lacks: ['sendMessage']
	});
	const withoutMemberChanges = 'mallory@contoso.test';
	microsoft.addUser(partner.id, {
		email: withoutMemberChanges,
		type: 'Guest',
		displayName: 'Mallory',
		lacks: ['addMember', 'removeMember']
	});
	microsoft.addUser(withoutConsents.id, { email, type: 'Guest', displayName, lacks: [] });
	const revocableEmail = 'heidi@contoso.test';
	const revocable = microsoft.addUser(home.id, {
		email: revocableEmail,
		type: 'Member',
		displayName: 'Heidi',
		lacks: []
	});
	if (revocable === null) throw new Error('The simulator refused the revocable account');
	// A member of the guest account's tenant, to whom the tenant gave a profile photo.
	const photographed = microsoft.addUser(partner.id, {
		email: `${randomUUID()}@fabrikam.test`,
		type: 'Member',
		displayName: 'Ivan',
		lacks: []
	});
	if (photographed === null) throw new Error('The simulator refused the photographed member');
	microsoft.setPhoto(photographed.id, CONTRACT_IMAGE);
	// A member of the guest account's tenant without a profile photo.
	const unphotographed = microsoft.addUser(partner.id, {
		email: `${randomUUID()}@fabrikam.test`,
		type: 'Member',
		displayName: 'Judy',
		lacks: []
	});
	if (unphotographed === null) throw new Error('The simulator refused the member without a photo');
	// A partner of a third tenant, other than the licensed account's and the guest account's.
	const otherTenantPartner = microsoft.addUser(withoutConsents.id, {
		email: `${randomUUID()}@northwind.test`,
		type: 'Member',
		displayName: 'Oscar',
		lacks: []
	});
	if (otherTenantPartner === null)
		throw new Error('The simulator refused the other tenant partner');
	const makeAdapter = (clientSecret: string): ReturnType<typeof makeSimulatorAdapter> =>
		makeSimulatorAdapter({
			microsoft,
			graph,
			chats,
			publicUrl: 'http://simulator.test',
			client: { clientId: app.clientId, clientSecret }
		});
	const receiver = await startReceiver();
	// A member writes the text in the chat, in HTML as the Teams client does; the message's id.
	const postMessage = async (chatId: string, senderId: string, text: string): Promise<string> => {
		const posted = await chats.postMessage(chatId, senderId, `<p>${text}</p>`);
		if (posted === null) throw new Error('The simulator refused the message');
		return posted.message.id;
	};
	// A new member of the tenant, as a chat's member list shows them.
	const addChatMember = (tenant: { id: string; name: string }, name: string): ChatMember => {
		const user = microsoft.addUser(tenant.id, {
			email: `${randomUUID()}@${tenant.name.toLowerCase()}.test`,
			type: 'Member',
			displayName: name,
			lacks: []
		});
		if (user === null) throw new Error('The simulator refused the chat member');
		return {
			tenantId: tenant.id,
			teamsUserId: user.id,
			displayName: user.displayName,
			email: user.email,
			roles: ['owner']
		};
	};

	return {
		adapter: makeAdapter(app.clientSecret),
		adapterWithWrongCredential: makeAdapter(makeToken()),
		redirectUri: app.redirectUri,
		licensed: { tenantId: home.id, email, type: 'Member' },
		guest: { tenantId: partner.id, email, type: 'Guest' },
		partner: { email: erin.email, teamsUserId: erin.id },
		withoutCreateChat: { tenantId: partner.id, email: withoutChatCreation, type: 'Guest' },
		withoutReceiveEvents: { tenantId: partner.id, email: withoutEvents, type: 'Guest' },
		withoutListMembers: { tenantId: partner.id, email: withoutMembers, type: 'Guest' },
		withoutSendMessage: { tenantId: partner.id, email: withoutSending, type: 'Guest' },
		withoutMemberChanges: { tenantId: partner.id, email: withoutMemberChanges, type: 'Guest' },
		withoutFileConsent: { tenantId: withoutConsents.id, email, type: 'Guest' },
		withoutPhotoConsent: { tenantId: withoutConsents.id, email, type: 'Guest' },
		withoutEditConsent: { tenantId: withoutConsents.id, email, type: 'Guest' },
		editAccess: 'refresh',
		photographed: {
			user: { tenantId: partner.id, teamsUserId: photographed.id },
			contentType: CONTRACT_IMAGE.contentType
		},
		withoutPhoto: { tenantId: partner.id, teamsUserId: unphotographed.id },
		partnerOfAnotherTenant: { tenantId: withoutConsents.id, teamsUserId: otherTenantPartner.id },
		revocable: {
			account: { tenantId: home.id, email: revocableEmail, type: 'Member' },
			revokeSessions: async () => {
				microsoft.revokeRefreshTokens(revocable.id);
			}
		},
		scriptFaults: (operation, faults) => microsoft.scriptFaults(operation, faults),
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
			if (created === null) throw new Error('The simulator refused the chat');
			const messageText = `Hello from ${randomUUID()}`;
			return {
				chatId: created.chat.id,
				other: {
					tenantId: home.id,
					teamsUserId: other.id,
					displayName: other.displayName,
					email: other.email,
					roles: ['owner']
				},
				messageId: await postMessage(created.chat.id, other.id, messageText),
				messageText,
				systemEventId: created.creation.message.id
			};
		},
		makeGroupChat: async (account, topic) => {
			// The member of the account's tenant writes; the other keeps their own tenant's id in the
			// chat, as Graph gives a partner of another tenant (#14).
			const tenants = [home, partner];
			const own = tenants.find(({ id }) => id === account.tenantId) ?? home;
			const another = own === home ? partner : home;
			const [writer, external] = [
				addChatMember(own, 'Ada Lovelace'),
				addChatMember(another, 'Grace Hopper')
			];
			const created = await chats.createChat(
				'group',
				[writer.teamsUserId, external.teamsUserId, account.teamsUserId],
				topic
			);
			if (created === null) throw new Error('The simulator refused the group chat');
			const messageText = `Hello all from ${randomUUID()}`;
			return {
				chatId: created.chat.id,
				topic,
				others: [writer, external],
				messageId: await postMessage(created.chat.id, writer.teamsUserId, messageText),
				messageText
			};
		},
		changeTopic: async (chatId, topic) => {
			const changed = await chats.changeTopic(chatId, topic);
			if (changed === null) throw new Error('The simulator refused the topic');
		},
		postAnotherMessage: (chat) =>
			postMessage(chat.chatId, chat.other.teamsUserId, `Hello again from ${randomUUID()}`),
		postImageMessage: async (chat, image) => {
			const posted = await chats.postMessage(
				chat.chatId,
				chat.other.teamsUserId,
				`<p>An image from ${randomUUID()}</p>`,
				{ images: [{ ...image, id: null, isReadable: true }] }
			);
			if (posted === null) throw new Error('The simulator refused the message');
			return posted.message.id;
		},
		postFileMessage: async (chat, file) => {
			const posted = await chats.postMessage(
				chat.chatId,
				chat.other.teamsUserId,
				`<p>A file from ${randomUUID()}</p>`,
				{ files: [file] }
			);
			if (posted === null) throw new Error('The simulator refused the message');
			return posted.message.id;
		},
		postReply: async (chat, quotedMessageIds, text) => {
			const posted = await chats.postMessage(
				chat.chatId,
				chat.other.teamsUserId,
				`<p>${text}</p>`,
				{
					quotedMessageIds
				}
			);
			if (posted === null) throw new Error('The simulator refused the reply');
			return posted.message.id;
		},
		addReaction: async (chat, messageId, reactionType) => {
			const changed = await chats.addReaction(
				chat.chatId,
				messageId,
				chat.other.teamsUserId,
				reactionType
			);
			if (changed === null) throw new Error('The simulator refused the reaction');
		},
		close: () => receiver.close()
	};
});
