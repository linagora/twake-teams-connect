import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';

import {
	isCertificateClient,
	jsonSetting,
	loadConfidentialClient,
	port,
	setting,
	type ConfidentialClient
} from '../../src/config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../../src/infra/logger.js';
import { makeGraphAdapter } from '../../src/product/graph/adapter.js';
import type {
	ChatMember,
	LinkAccess,
	LinkedAccount,
	TeamsAdapter,
	TeamsUser,
	TeamsUserType
} from '../../src/product/port.js';
import { startCallbackServer } from '../harness/sign-in-callback.js';
import { makeReceiverUrls, startReceiver } from './receiver.js';
import {
	authorize,
	connect,
	describeTeamsAdapterContract,
	type ContractAccount,
	type ContractChat,
	type ContractImage,
	type ContractSignIn,
	type ContractTarget
} from './teams-adapter.js';

// The contract suite against Graph, run by hand with accounts of the test tenant, from the
// settings docs/setup-m365.md lists. A person signs each account in when its sign-in page opens.

const GRAPH_URL = 'https://graph.microsoft.com/v1.0';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

// The app registration's settings, MICROSOFT_CLIENT_ID and a client secret or a certificate with
// its private key, are the bridge's (loadConfidentialClient).
const settingsSchema = z.object({
	CONTRACT_TENANT_ID: setting(z.guid()),
	CONTRACT_GUEST_EMAIL: setting(z.email()),
	CONTRACT_LICENSED_EMAIL: setting(z.email()),
	CONTRACT_WRITER_EMAIL: setting(z.email()),
	// A partner of another tenant, whom the test tenant lets its accounts name in a chat: the group
	// chat cases that name one run once both settings are given.
	CONTRACT_OTHER_PARTNER_TENANT_ID: setting(z.guid().optional()),
	CONTRACT_OTHER_PARTNER_ID: setting(z.guid().optional()),
	// An access token of the writer that carries Chat.ReadWrite, for the cases that change a chat's
	// topic: they run once it is given.
	CONTRACT_TOPIC_ACCESS_TOKEN: setting(z.string().min(1).optional()),
	// An access token of the guest account that carries Chat.ReadWrite, for the cases that edit and
	// delete its messages (run R18, 2026-12-25): they run once it is given, a person getting one right
	// before the run, as it expires within the hour.
	CONTRACT_EDIT_ACCESS_TOKEN: setting(z.string().min(1).optional()),
	CONTRACT_RECEIVER_URL: setting(z.url({ protocol: /^https$/ })),
	CONTRACT_RECEIVER_PORT: setting(port.optional()),
	CONTRACT_CALLBACK_PORT: setting(port.default(8765)),
	CONTRACT_BROWSER_COMMAND: setting(jsonSetting(z.array(z.string().min(1)).min(1)).optional())
});

const createdSchema = z.object({ id: z.string().min(1) });
const messagesPageSchema = z.object({
	value: z.array(z.object({ id: z.string(), eventDetail: z.unknown() })),
	'@odata.nextLink': z.string().optional()
});
const displayNameSchema = z.object({ displayName: z.string() });
const graphErrorSchema = z.object({ error: z.object({ code: z.string() }) });

describeTeamsAdapterContract('Graph', async () => {
	const settings = settingsSchema.parse(process.env);
	const loaded = loadConfidentialClient(process.env);
	if (!loaded.ok) {
		const problems = loaded.invalid.map(({ key, problem }) => `${key}: ${problem}`).join('; ');
		throw new Error(`The app registration's settings are invalid: ${problems}`);
	}
	const client = loaded.value;
	const tenantId = settings.CONTRACT_TENANT_ID;
	const makeAdapter = (app: ConfidentialClient): TeamsAdapter =>
		makeGraphAdapter({
			client: app,
			logger: makeLogger(BRIDGE_SERVICE_NAME, 'warn', process.stderr.fd)
		});
	const adapter = makeAdapter(client);
	// The run starts its own receiver when given a port, for the public URL to reach.
	const receiver =
		settings.CONTRACT_RECEIVER_PORT === undefined
			? null
			: await startReceiver(settings.CONTRACT_RECEIVER_PORT);
	const callbacks = await startCallbackServer(settings.CONTRACT_CALLBACK_PORT);
	// The app registration holds http://localhost/signin/callback: Entra ignores the port of a
	// localhost redirect URI (Redirect URI best practices, 2026-12-05).
	const redirectUri = `http://localhost:${settings.CONTRACT_CALLBACK_PORT}/signin/callback`;
	const signInTarget: ContractSignIn = {
		adapter,
		redirectUri,
		signIn: async (url, email) => {
			const state = new URL(url).searchParams.get('state');
			if (state === null) throw new Error('The sign-in URL holds no state');
			const redirect = callbacks.waitForReturn({
				state,
				path: '/signin/callback',
				timeoutMs: SIGN_IN_TIMEOUT_MS
			});
			openSignInPage(settings.CONTRACT_BROWSER_COMMAND, url, email);
			const back = await redirect;
			if (back.kind !== 'returned') throw new Error('No sign-in came back in time');
			// The redirect URI's address, with the query Microsoft's page gave the browser.
			return new URL(`${redirectUri}?${back.params.toString()}`);
		}
	};
	const writer = await signInWriter(signInTarget, {
		tenantId,
		email: settings.CONTRACT_WRITER_EMAIL,
		type: 'Member'
	});

	return {
		...signInTarget,
		...makeReceiverUrls(settings.CONTRACT_RECEIVER_URL),
		adapterWithWrongCredential: makeAdapter(makeClientWithWrongCredential(client)),
		licensed: { tenantId, email: settings.CONTRACT_LICENSED_EMAIL, type: 'Member' },
		guest: { tenantId, email: settings.CONTRACT_GUEST_EMAIL, type: 'Guest' },
		// The writer, a member, whose address is their user principal name. Teams keeps a 1:1 once
		// opened: once another test, or an earlier run, opened theirs with the guest account, the run
		// sees Teams give it back rather than open it.
		partner: { email: settings.CONTRACT_WRITER_EMAIL, teamsUserId: writer.member.teamsUserId },
		withoutCreateChat: null,
		withoutReceiveEvents: null,
		withoutListMembers: null,
		withoutSendMessage: null,
		withoutMemberChanges: null,
		withoutFileConsent: null,
		withoutPhotoConsent: null,
		withoutEditConsent: null,
		editAccess:
			settings.CONTRACT_EDIT_ACCESS_TOKEN === undefined
				? null
				: { accessToken: settings.CONTRACT_EDIT_ACCESS_TOKEN },
		// The writer, to whom the tenant admin gave a photo, a JPEG, for run R12 on 2026-12-14
		// (docs/research/2026-12-07-beyond-plain-text.md, section 10): a run whose writer has none
		// fails NOT_FOUND here.
		photographed: { user: writer.member, contentType: 'image/jpeg' },
		withoutPhoto: null,
		partnerOfAnotherTenant: makePartnerOfAnotherTenant(settings),
		revocable: null,
		scriptFaults: null,
		makeOneOnOneChat: (account, type) => makeOneOnOneChat(writer, account, type),
		// The run's writer opens no group chat: the three cases that read one the writer opened need
		// people of two tenants, which an account of a second tenant brings (Lot 4). The cases of #20
		// open theirs through the adapter.
		makeGroupChat: null,
		changeTopic: makeTopicChanger(settings.CONTRACT_TOPIC_ACCESS_TOKEN, writer),
		postAnotherMessage: async (chat) =>
			postMessage(await writer.fetchAccess(), chat.chatId, `Hello again from ${randomUUID()}`),
		postImageMessage: async (chat, image) =>
			postImageMessage(await writer.fetchAccess(), chat.chatId, image),
		postFileMessage: null,
		postReply: async (chat, quotedMessageIds, text) =>
			postReply(await writer.fetchAccess(), chat.chatId, quotedMessageIds, text),
		addReaction: async (chat, messageId, reactionType) =>
			addReaction(await writer.fetchAccess(), chat.chatId, messageId, reactionType),
		close: async () => {
			await callbacks.close();
			await receiver?.close();
		}
	};
});

// The partner of another tenant that the two settings name, or none: one without the other is a
// mistake of the run's settings.
function makePartnerOfAnotherTenant(settings: z.output<typeof settingsSchema>): TeamsUser | null {
	const tenantId = settings.CONTRACT_OTHER_PARTNER_TENANT_ID;
	const teamsUserId = settings.CONTRACT_OTHER_PARTNER_ID;
	if (tenantId === undefined && teamsUserId === undefined) return null;
	if (tenantId === undefined || teamsUserId === undefined) {
		throw new Error('CONTRACT_OTHER_PARTNER_TENANT_ID and CONTRACT_OTHER_PARTNER_ID go together');
	}
	return { tenantId, teamsUserId };
}

// The same app with a credential it does not hold: another client secret, or its certificate with
// another private key, whose signature the certificate does not verify. The run checks that Entra
// refuses it.
function makeClientWithWrongCredential(client: ConfidentialClient): ConfidentialClient {
	if (!isCertificateClient(client)) {
		return { clientId: client.clientId, clientSecret: randomBytes(32).toString('base64url') };
	}
	const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
	return {
		clientId: client.clientId,
		credential: { certificate: client.credential.certificate, privateKey }
	};
}

// A licensed account that stays on Teams: it plays the Teams user who opens the 1:1 chats and
// writes in them.
interface Writer {
	readonly member: ChatMember;
	fetchAccess(): Promise<LinkAccess>;
}

async function signInWriter(target: ContractSignIn, account: ContractAccount): Promise<Writer> {
	const connected = await connect(
		target.adapter,
		target,
		account,
		await authorize(target, account)
	);
	if (!connected.ok) throw new Error(`The writer did not connect: ${connected.failure}`);
	const link: LinkedAccount = {
		tenantId: account.tenantId,
		teamsUserId: connected.value.account.id
	};
	let refreshToken = connected.value.refreshToken;
	const fetchAccess = async (): Promise<LinkAccess> => {
		const refreshed = await target.adapter.refreshAccess(link, refreshToken);
		if (!refreshed.ok) throw new Error(`The writer's refresh failed: ${refreshed.failure}`);
		refreshToken = refreshed.value.refreshToken;
		return refreshed.value.access;
	};
	const { displayName } = displayNameSchema.parse(
		await fetchGraphJson(await fetchAccess(), 'GET', '/me?$select=displayName')
	);
	// The writer opens each 1:1 as its owner.
	const member: ChatMember = {
		...link,
		displayName,
		email: connected.value.account.email,
		roles: ['owner']
	};
	return { member, fetchAccess };
}

// The writer opens the 1:1 with the account and writes in it. "If a one-on-one chat already
// exists, this operation returns the existing chat", and "In-tenant guest users must be assigned
// the guest role" (Create chat, updated 2025-12-03, read 2026-12-05). Creating a chat leaves a
// system event in it (feasibility study, §8.4): the oldest one of the chat.
async function makeOneOnOneChat(
	writer: Writer,
	account: LinkedAccount,
	type: TeamsUserType
): Promise<ContractChat> {
	const access = await writer.fetchAccess();
	const toMember = (userId: string, role: 'owner' | 'guest'): object => ({
		'@odata.type': '#microsoft.graph.aadUserConversationMember',
		roles: [role],
		'user@odata.bind': `${GRAPH_URL}/users('${userId}')`
	});
	const chat = createdSchema.parse(
		await fetchGraphJson(access, 'POST', '/chats', {
			chatType: 'oneOnOne',
			members: [
				toMember(writer.member.teamsUserId, 'owner'),
				toMember(account.teamsUserId, type === 'Guest' ? 'guest' : 'owner')
			]
		})
	);
	const messageText = `Hello from ${randomUUID()}`;
	const messageId = await postMessage(access, chat.id, messageText);
	return {
		chatId: chat.id,
		other: writer.member,
		messageId,
		messageText,
		systemEventId: await fetchOldestSystemEventId(
			access,
			`/chats/${encodeURIComponent(chat.id)}/messages?$top=50`
		)
	};
}

// The writer, a member of the group chats the cases open, changes a chat's topic: Update chat's topic
// "can only be set for a chat with a chatType value of group", and the operation answers 200 with the
// chat (updated 2025-07-23, read 2026-12-24). Its delegated permission, Chat.ReadWrite, is outside
// the sign-in's scopes, so the run gets an access token that carries it, which expires within the
// hour. The page says nothing of how a topic is taken away: the run sends null, and a refusal tells.
function makeTopicChanger(
	accessToken: string | undefined,
	writer: Writer
): ContractTarget['changeTopic'] {
	if (accessToken === undefined) return null;
	const access: LinkAccess = {
		tenantId: writer.member.tenantId,
		teamsUserId: writer.member.teamsUserId,
		accessToken
	};
	return async (chatId, topic) => {
		await fetchGraphJson(access, 'PATCH', `/chats/${encodeURIComponent(chatId)}`, { topic });
	};
}

// The writer writes the text in the chat, in HTML as the Teams client does; the message's id.
async function postMessage(access: LinkAccess, chatId: string, text: string): Promise<string> {
	const posted = createdSchema.parse(
		await fetchGraphJson(access, 'POST', `/chats/${encodeURIComponent(chatId)}/messages`, {
			body: { contentType: 'html', content: `<p>${text}</p>` }
		})
	);
	return posted.id;
}

// The writer pastes the image in a message, as Send chatMessage's Example 6 sends inline images: the
// body names a hosted content by a temporary id, which Graph replaces with the content's own (Send
// chatMessage in a channel or a chat, updated 2026-05-19, read 2026-12-06:
// docs/research/2026-12-06-media-both-ways.md, B.1); the message's id.
async function postImageMessage(
	access: LinkAccess,
	chatId: string,
	image: ContractImage
): Promise<string> {
	const posted = createdSchema.parse(
		await fetchGraphJson(access, 'POST', `/chats/${encodeURIComponent(chatId)}/messages`, {
			body: {
				contentType: 'html',
				content: `<p>An image from ${randomUUID()}</p><p><img src="../hostedContents/1/$value" width="${image.width}" height="${image.height}"></p>`
			},
			hostedContents: [
				{
					'@microsoft.graph.temporaryId': '1',
					contentBytes: Buffer.from(image.bytes).toString('base64'),
					contentType: image.contentType
				}
			]
		})
	);
	return posted.id;
}

// The writer replies with a quote of each of the messages, whose ids replyWithQuote takes as "List of
// message IDs in a chat that are replied to with a quote." (chatMessage: replyWithQuote, updated
// 2026-05-12, read 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, B.2); the reply's id.
async function postReply(
	access: LinkAccess,
	chatId: string,
	quotedMessageIds: readonly string[],
	text: string
): Promise<string> {
	const posted = createdSchema.parse(
		await fetchGraphJson(
			access,
			'POST',
			`/chats/${encodeURIComponent(chatId)}/messages/replyWithQuote`,
			{
				messageIds: quotedMessageIds,
				replyMessage: { body: { contentType: 'html', content: `<p>${text}</p>` } }
			}
		)
	);
	return posted.id;
}

// The writer reacts to the message: setReaction takes "the reactionType as unicode" and answers
// 204 No Content (chatMessage: setReaction, updated 2024-11-27, read 2026-12-07:
// docs/research/2026-12-07-beyond-plain-text.md, B.3).
async function addReaction(
	access: LinkAccess,
	chatId: string,
	messageId: string,
	reactionType: string
): Promise<void> {
	await fetchGraphJson(
		access,
		'POST',
		`/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/setReaction`,
		{ reactionType }
	);
}

// Graph lists a chat's messages newest first, page after page.
async function fetchOldestSystemEventId(access: LinkAccess, firstPath: string): Promise<string> {
	let found: string | null = null;
	let next: string | null = `${GRAPH_URL}${firstPath}`;
	while (next !== null) {
		const page = messagesPageSchema.parse(await fetchGraphJson(access, 'GET', next));
		const events = page.value.filter(
			({ eventDetail }) => eventDetail !== null && eventDetail !== undefined
		);
		found = events.at(-1)?.id ?? found;
		next = page['@odata.nextLink'] ?? null;
	}
	if (found === null) throw new Error('The chat holds no system event');
	return found;
}

// A Graph call of the target's own, which throws on any failure: the contract checks the adapter,
// not these calls. The error names Graph's code and request id, never what the answer holds.
async function fetchGraphJson(
	access: LinkAccess,
	method: 'GET' | 'POST' | 'PATCH',
	pathOrUrl: string,
	body?: object
): Promise<unknown> {
	const url = pathOrUrl.startsWith(GRAPH_URL) ? pathOrUrl : `${GRAPH_URL}${pathOrUrl}`;
	const response = await fetch(url, {
		method,
		headers: {
			authorization: `Bearer ${access.accessToken}`,
			...(body === undefined ? {} : { 'content-type': 'application/json' })
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) })
	});
	const answer = parseJson(await response.text());
	if (!response.ok) {
		const code = graphErrorSchema.safeParse(answer).data?.error.code ?? 'without a code';
		const requestId = response.headers.get('request-id') ?? 'none';
		throw new Error(
			`Graph answered ${method} with ${response.status} ${code}, request ${requestId}`
		);
	}
	return answer;
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

// Opening a browser is best effort, so nothing to return: without one, the run prints the page's
// address, and waits for the sign-in all the same.
function openSignInPage(command: readonly string[] | undefined, url: string, email: string): void {
	process.stderr.write(`Sign in as ${email}.\n`);
	if (command === undefined) {
		process.stderr.write(`${url}\n`);
		return;
	}
	const [program = '', ...args] = command;
	// The browser gets no credential of the app's, which the run's environment may hold.
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !key.startsWith('MICROSOFT_CLIENT_'))
	);
	execFile(program, [...args, url], { env }, (error) => {
		if (error !== null) process.stderr.write(`No browser opened: ${url}\n`);
	});
}
