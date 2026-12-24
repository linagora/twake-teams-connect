import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { MICROSOFT_ASKS } from './harness/languages.js';
import {
	askBot,
	fetchBotInvites,
	hideIssuedTokens,
	joinBotChat,
	linkAccount,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { forgetBotDirectChat } from './harness/postgres.js';
import { getHomeserverProxy, useStack, type InternalUser, type Stack } from './harness/stack.js';
import { toAllowlistSetting, toTenantSetting } from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

// What the bridge bot's first message to an internal user begins with.
const FIRST_MESSAGE = /^Bonjour/;
// What its message begins with when the allowlist names a tenant it did not name for the user.
const TENANT_ADDED = /^Votre accès à la passerelle Teams a changé/;
// The bridge's log line at the end of each pass in which the bot looks for who to write to first.
const CHECKED = 'bridge bot first messages checked';

// The first pass of the stack's current bridge process, once it ended.
function waitForPass(stack: Stack): Promise<LogLine> {
	return waitForValue(
		async () => parseLogLines(stack.bridge.process).find((line) => line['msg'] === CHECKED) ?? null,
		"the bridge bot's pass to look for who to write to first"
	);
}

// Stops the stack's bridge and starts it again, with the settings given over the stack's.
async function startBridgeAgain(
	stack: Stack,
	overrides: Record<string, string> = {}
): Promise<void> {
	expect(await stack.stopBridge()).toBe(0);
	await stack.startBridgeAgain(overrides);
}

describe('the bridge bot writing first', () => {
	// Short enough to wait for, long enough for any sign-in the tests complete.
	const SIGN_IN_TIMEOUT_SECONDS = 3;
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'ivan', 'judy'],
		env: { SIGN_IN_TIMEOUT_SECONDS: String(SIGN_IN_TIMEOUT_SECONDS) }
	});

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('writes first, when the bridge starts, to an allowlisted account that exists, in an unencrypted chat, with the sign-in URL of each tenant, which link the account and confirm it there when opened later', async () => {
		const alice = await stack().registerInternalUser('alice');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, alice.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, alice.entry.email, 'Guest');

		await startBridgeAgain(stack());

		const roomId = await joinBotChat(stack(), alice);
		const first = await waitForBotMessage(stack(), alice, roomId, FIRST_MESSAGE);
		expect(first.msgtype).toBe('m.notice');
		expect(first.body).toMatch(/agit dans Teams en votre nom/);
		const urls = readSignInUrls(stack(), first.body);
		expect([...urls.keys()]).toEqual([home.name, partner.name]);
		expect(first.body?.split('\n').at(-2)).toBe(MICROSOFT_ASKS.fr);
		expect(first.body?.split('\n').at(-1)).toMatch(/^Ces adresses de connexion restent valables/);
		expect(await alice.matrix.fetchMessages(roomId, stack().botUserId)).toHaveLength(1);
		expect(await alice.matrix.fetchState(roomId, 'm.room.encryption')).toBeNull();

		await sleep(SIGN_IN_TIMEOUT_SECONDS * 1_000 + 500);
		const callback = await signIn(stack(), urls.get(partner.name) ?? '', alice.entry.email);

		expect(callback.status).toBe(200);
		const confirmation = await waitForBotMessage(stack(), alice, roomId, /^Liaison établie/);
		expect(confirmation.body).toBe(
			`Liaison établie avec ${partner.name} : la passerelle agit dans Teams par votre compte invité ${alice.entry.email}.`
		);
	});

	it('writes once: a restart sends nothing again, to a user who joined the chat or to one who has not', async () => {
		const bob = await stack().registerInternalUser('bob');
		const carol = await stack().registerInternalUser('carol');
		await startBridgeAgain(stack());
		const bobRoomId = await joinBotChat(stack(), bob);
		await waitForBotMessage(stack(), bob, bobRoomId, FIRST_MESSAGE);
		const carolInvite = await waitForValue(
			async () => (await fetchBotInvites(stack(), carol))[0] ?? null,
			"the bridge bot's invite to Carol"
		);

		await startBridgeAgain(stack());

		expect(await waitForPass(stack())).toMatchObject({ written: 0 });
		expect(await fetchBotInvites(stack(), bob)).toEqual([]);
		expect(await bob.matrix.fetchMessages(bobRoomId, stack().botUserId)).toHaveLength(1);
		expect((await fetchBotInvites(stack(), carol)).map(({ roomId }) => roomId)).toEqual([
			carolInvite.roomId
		]);
	});

	it('writes the first message, once, in the chat of a user who already talks to the bot, and tells them that they are on the allowlist now when they asked to link before', async () => {
		const dave = await stack().registerInternalUser('dave');
		const { home, partner } = stack().teams;
		const ownRoomId = await stack().openDirectChat(dave.matrix);
		await startBridgeAgain(stack(), {
			ALLOWLIST: JSON.stringify(
				stack()
					.teams.allowlist.filter(({ name }) => name !== 'dave')
					.map(toAllowlistSetting)
			)
		});
		expect(await askBot(stack(), dave, ownRoomId, 'link')).toMatch(
			/pas sur la liste d’autorisation/
		);

		await startBridgeAgain(stack());

		const first = await waitForBotMessage(stack(), dave, ownRoomId, FIRST_MESSAGE);
		expect(first.body).toMatch(/Vous êtes sur la liste d’autorisation/);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([home.name, partner.name]);
		expect(await fetchBotInvites(stack(), dave)).toEqual([]);

		await startBridgeAgain(stack());

		expect(await waitForPass(stack())).toMatchObject({ written: 0 });
		const messages = await dave.matrix.fetchMessages(ownRoomId, stack().botUserId);
		expect(messages.filter(({ body }) => FIRST_MESSAGE.test(body ?? ''))).toHaveLength(1);
	});

	it('writes nothing to a user who linked their accounts already', async () => {
		const ivan = await stack().registerInternalUser('ivan');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, ivan.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, ivan.entry.email, 'Guest');
		const roomIds = [
			await linkAccount(stack(), ivan, home.name),
			await linkAccount(stack(), ivan, partner.name)
		];

		await startBridgeAgain(stack());

		expect(await waitForPass(stack())).toMatchObject({ written: 0 });
		expect(await fetchBotInvites(stack(), ivan)).toEqual([]);
		for (const roomId of roomIds) {
			const messages = await ivan.matrix.fetchMessages(roomId, stack().botUserId);
			expect(
				messages.filter(
					({ body }) => FIRST_MESSAGE.test(body ?? '') || TENANT_ADDED.test(body ?? '')
				)
			).toEqual([]);
		}
	});

	it('writes the sign-in URL of the tenants a user did not link, and of no other, in the chat where they linked the others', async () => {
		const judy = await stack().registerInternalUser('judy');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, judy.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, judy.entry.email, 'Guest');
		const roomId = await linkAccount(stack(), judy, home.name);

		await startBridgeAgain(stack());

		const first = await waitForBotMessage(stack(), judy, roomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([partner.name]);
		expect(await fetchBotInvites(stack(), judy)).toEqual([]);
	});
});

describe('the bridge bot looking again for Matrix accounts that did not exist', () => {
	// Short enough to wait for.
	const LOOKUP_SECONDS = 2;
	const stack = useStack({
		internalUsers: ['erin'],
		env: { MATRIX_ACCOUNT_LOOKUP_SECONDS: String(LOOKUP_SECONDS) }
	});

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('writes first to an allowlisted account that did not exist when it looked, once it does', async () => {
		expect(await waitForPass(stack())).toMatchObject({ absent: 1, written: 0 });

		const erin = await stack().registerInternalUser('erin');

		const roomId = await joinBotChat(stack(), erin);
		const first = await waitForBotMessage(stack(), erin, roomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([
			stack().teams.home.name,
			stack().teams.partner.name
		]);
	});
});

describe('the bridge bot when a pass runs out of time', () => {
	// A pass stops after half of WORKER_STUCK_SECONDS, a second, and a read of a profile takes more
	// than half of that: a pass gets to two users of four.
	const PROFILE_DELAY_MS = 600;
	const stack = useStack({
		internalUsers: ['leo', 'mia', 'ned', 'olga'],
		homeserverProxy: true,
		env: { WORKER_STUCK_SECONDS: '2', MATRIX_ACCOUNT_LOOKUP_SECONDS: '1' }
	});

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('goes on at its next pass with the users it left, so that the last of the allowlist is written to', async () => {
		// The pass of the bridge's start may still be running as the test slows the homeserver and makes
		// the last user's account: it would then reach that user without running out of time.
		await waitForPass(stack());
		getHomeserverProxy(stack()).setProfileDelay(PROFILE_DELAY_MS);
		const olga = await stack().registerInternalUser('olga');

		const roomId = await joinBotChat(stack(), olga);

		await waitForBotMessage(stack(), olga, roomId, FIRST_MESSAGE);
		const passes = parseLogLines(stack().bridge.process).filter((line) => line['msg'] === CHECKED);
		expect(passes.some((line) => Number(line['left']) > 0)).toBe(true);
	});
});

describe('the bridge bot telling a user their entry changed', () => {
	const stack = useStack({ internalUsers: ['frank', 'grace', 'hank', 'heidi'] });

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// Starts the bridge again with this allowlist, and with these tenants or the stack's.
	const startAgainWith = (allowlist: readonly object[], tenants: object | null = null) =>
		startBridgeAgain(stack(), {
			ALLOWLIST: JSON.stringify(allowlist),
			...(tenants === null ? {} : { TENANTS: JSON.stringify(tenants) })
		});
	// The user's entry, naming these tenants.
	const entryOf = (user: InternalUser, tenantNames: readonly string[]): object => ({
		...toAllowlistSetting(user.entry),
		tenants: tenantNames
	});
	const registerWithAccounts = async (name: string): Promise<InternalUser> => {
		const user = await stack().registerInternalUser(name);
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, user.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, user.entry.email, 'Guest');
		return user;
	};

	it('writes the sign-in URL of a tenant added to a user’s entry, and of no other, in the chat they have', async () => {
		const frank = await registerWithAccounts('frank');
		const { home, partner } = stack().teams;
		await startAgainWith([entryOf(frank, [home.name])]);
		const roomId = await joinBotChat(stack(), frank);
		const first = await waitForBotMessage(stack(), frank, roomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([home.name]);
		await signIn(
			stack(),
			readSignInUrls(stack(), first.body).get(home.name) ?? '',
			frank.entry.email
		);
		await waitForBotMessage(stack(), frank, roomId, /^Liaison établie avec Contoso/);

		await startAgainWith([entryOf(frank, [home.name, partner.name])]);

		const added = await waitForBotMessage(stack(), frank, roomId, TENANT_ADDED);
		const urls = readSignInUrls(stack(), added.body);
		expect([...urls.keys()]).toEqual([partner.name]);
		expect(await fetchBotInvites(stack(), frank)).toEqual([]);
		await signIn(stack(), urls.get(partner.name) ?? '', frank.entry.email);
		await waitForBotMessage(stack(), frank, roomId, /^Liaison établie avec Fabrikam/);
	});

	it('writes the sign-in URL of a tenant the bridge newly declares, which the user’s entry names', async () => {
		const grace = await registerWithAccounts('grace');
		const { home, partner } = stack().teams;
		await startAgainWith([entryOf(grace, [home.name])], {
			home: toTenantSetting(home),
			partners: []
		});
		const roomId = await joinBotChat(stack(), grace);
		await waitForBotMessage(stack(), grace, roomId, FIRST_MESSAGE);

		await startAgainWith([entryOf(grace, [home.name, partner.name])]);

		const added = await waitForBotMessage(stack(), grace, roomId, TENANT_ADDED);
		expect([...readSignInUrls(stack(), added.body).keys()]).toEqual([partner.name]);
	});

	it('writes the first message in the chat a user made, then the sign-in URL of a tenant added to their entry later', async () => {
		const hank = await registerWithAccounts('hank');
		const { home, partner } = stack().teams;
		const ownRoomId = await stack().openDirectChat(hank.matrix);
		await startAgainWith([entryOf(hank, [home.name])]);
		const first = await waitForBotMessage(stack(), hank, ownRoomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([home.name]);
		expect(await fetchBotInvites(stack(), hank)).toEqual([]);

		await startAgainWith([entryOf(hank, [home.name, partner.name])]);

		const added = await waitForBotMessage(stack(), hank, ownRoomId, TENANT_ADDED);
		expect([...readSignInUrls(stack(), added.body).keys()]).toEqual([partner.name]);
		expect(await fetchBotInvites(stack(), hank)).toEqual([]);
	});

	it('writes again, in the chat a user has, the sign-in URLs of a user removed from the allowlist and added again', async () => {
		const heidi = await registerWithAccounts('heidi');
		const { home, partner } = stack().teams;
		const entry = entryOf(heidi, [home.name, partner.name]);
		await startAgainWith([entry]);
		const roomId = await joinBotChat(stack(), heidi);
		const first = await waitForBotMessage(stack(), heidi, roomId, FIRST_MESSAGE);
		const firstUrls = readSignInUrls(stack(), first.body);
		await signIn(stack(), firstUrls.get(home.name) ?? '', heidi.entry.email);
		await waitForBotMessage(stack(), heidi, roomId, /^Liaison établie avec Contoso/);
		await startAgainWith([]);
		await waitForBotMessage(stack(), heidi, roomId, /^La liste d’autorisation/);

		await startAgainWith([entry]);

		const again = await waitForBotMessage(stack(), heidi, roomId, TENANT_ADDED);
		const urls = readSignInUrls(stack(), again.body);
		expect([...urls.keys()]).toEqual([home.name, partner.name]);
		expect(urls.get(home.name)).not.toBe(firstUrls.get(home.name));
		expect(await fetchBotInvites(stack(), heidi)).toEqual([]);
		await signIn(stack(), urls.get(home.name) ?? '', heidi.entry.email);
		await waitForBotMessage(stack(), heidi, roomId, /^Liaison établie avec Contoso/, 2);
	});
});

// Twake Chat's web client makes a direct chat end-to-end encrypted, which the bot cannot read: the
// check of #271 opens an unencrypted chat for its user, and says so there.
describe('the bridge bot writing to a user whose direct chat is encrypted', () => {
	const stack = useStack({ internalUsers: ['kim', 'lena'] });
	// What the check's notice says in the chat it opens.
	const CHAT_OPENED = /chiffrée/;

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('writes the first message in the unencrypted chat that the check opened, and none in the encrypted one', async () => {
		const kim = await stack().registerInternalUser('kim');
		const encryptedRoomId = await kim.matrix.createDirectChat(stack().botUserId, {
			encrypted: true
		});
		const openedRoomId = await joinBotChat(stack(), kim);
		await waitForBotMessage(stack(), kim, openedRoomId, CHAT_OPENED);

		await startBridgeAgain(stack());

		await waitForBotMessage(stack(), kim, openedRoomId, FIRST_MESSAGE);
		expect(await kim.matrix.fetchMessages(encryptedRoomId, stack().botUserId)).toEqual([]);
		expect(await fetchBotInvites(stack(), kim)).toEqual([]);
	});

	it('opens an unencrypted chat for a user whose latest chat is encrypted and no check opened another for, and writes the first message there', async () => {
		const lena = await stack().registerInternalUser('lena');
		const encryptedRoomId = await lena.matrix.createDirectChat(stack().botUserId, {
			encrypted: true
		});
		const checkedRoomId = await joinBotChat(stack(), lena);
		await waitForBotMessage(stack(), lena, checkedRoomId, CHAT_OPENED);
		// As a chat the bridge recorded before its checks leaves its user: the encrypted one, the
		// latest, with no check to open another.
		await forgetBotDirectChat(stack().databaseUrl, checkedRoomId);

		await startBridgeAgain(stack());

		const roomId = await joinBotChat(stack(), lena);
		expect(roomId).not.toBe(checkedRoomId);
		await waitForBotMessage(stack(), lena, roomId, FIRST_MESSAGE);
		await waitForBotMessage(stack(), lena, roomId, CHAT_OPENED);
		expect(await lena.matrix.fetchState(roomId, 'm.room.encryption')).toBeNull();
		expect(await lena.matrix.fetchMessages(encryptedRoomId, stack().botUserId)).toEqual([]);
	});
});
