import { afterEach, describe, expect, it } from 'vitest';

import { renderNotice } from '../src/notices.js';
import { MICROSOFT_ASKS, READY_SIGN_IN_URLS_STARTS } from './harness/languages.js';
import {
	askBot,
	hideIssuedTokens,
	joinBotChat,
	readSignInUrls,
	signIn,
	submitSignIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import {
	getHomeserverProxy,
	getTwakeChat,
	hideTwakeChatTokens,
	useStack,
	type InternalUser,
	type Stack
} from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// What the bridge bot writes to a person whose account in a tenant is not ready (#386): the platform
// names the tenants being prepared for each person in `preparing`, an optional key of the entry of the
// allowlist, which the bridge reads as it starts. The texts are the bridge's, in French.

const FIRST_MESSAGE = /^Bonjour/;
const TENANT_ADDED = /^Votre accès à la passerelle Teams a changé/;
const READY = READY_SIGN_IN_URLS_STARTS.fr;
const READY_FOR_ONE =
	'Votre accès au tenant suivant est prêt. Pour lier votre compte Teams, ouvrez son adresse de connexion et connectez-vous :';
// The bridge's log line at the end of each pass in which the bot looks for who to write to first.
const CHECKED = 'bridge bot first messages checked';

// What the bot tells once, in a message of its own or at the end of the first, and what it answers
// where it gives no sign-in URL of tenants whose access is being prepared.
function announcedOne(tenant: string): string {
	return `Votre accès au tenant ${tenant} est en cours de préparation : je vous écrirai de nouveau, avec son adresse de connexion, dès qu’il sera prêt.`;
}

function announcedTwo(first: string, second: string): string {
	return `Votre accès aux tenants ${first} et ${second} est en cours de préparation : je vous écrirai de nouveau, avec leurs adresses de connexion, dès que chacun sera prêt.`;
}

function unavailableOne(tenant: string): string {
	return `Votre accès au tenant ${tenant} est en cours de préparation : son adresse de connexion n’est pas encore disponible.`;
}

function unavailableTwo(first: string, second: string): string {
	return `Votre accès aux tenants ${first} et ${second} est en cours de préparation : leurs adresses de connexion ne sont pas encore disponibles.`;
}

// What the bot answers to a request for a chat with an address of a tenant whose access is being
// prepared, where no link of the person reaches it.
function chatWaits(email: string, tenant: string): string {
	return `La passerelle ne peut pas encore ouvrir de discussion Teams avec ${email} : votre accès au tenant ${tenant}, celui de cette adresse, est en cours de préparation.`;
}

// A message that reads exactly like this text, whatever the characters it holds.
function exactly(text: string): RegExp {
	return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u');
}

// The first pass of the stack's current bridge process, once it ended.
function waitForPass(stack: Stack): Promise<LogLine> {
	return waitForValue(
		async () => parseLogLines(stack.bridge.process).find((line) => line['msg'] === CHECKED) ?? null,
		"the bridge bot's pass to look for who to write to first"
	);
}

describe('the bridge bot when the access to a tenant is being prepared', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'grace', 'heidi', 'ivan']
	});

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// Starts the bridge again with this allowlist, as the platform does when a setup made accounts ready.
	async function startAgainWith(allowlist: readonly object[]): Promise<void> {
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ ALLOWLIST: JSON.stringify(allowlist) });
	}
	// The user's entry, naming these tenants, and these as being prepared when it says so.
	function entryOf(
		user: InternalUser,
		tenantNames: readonly string[],
		preparing: readonly string[] | null = null
	): object {
		return {
			...toAllowlistSetting(user.entry),
			tenants: tenantNames,
			...(preparing === null ? {} : { preparing })
		};
	}
	// A user whose Teams accounts exist in the simulator, as the sign-in of each URL needs.
	async function registerWithAccounts(name: string): Promise<InternalUser> {
		const user = await stack().registerInternalUser(name);
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, user.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, user.entry.email, 'Guest');
		return user;
	}
	// What the bot wrote the user in the room that starts like this.
	async function countMessages(
		user: InternalUser,
		roomId: string,
		pattern: RegExp
	): Promise<number> {
		const messages = await user.matrix.fetchMessages(roomId, stack().botUserId);
		return messages.filter(({ body }) => pattern.test(body ?? '')).length;
	}

	it('gives the first message the sign-in URL of the tenant whose account is ready and says, once, that the access to the other is being prepared, and says so in its answers to link, status and chat', async () => {
		const alice = await registerWithAccounts('alice');
		const { home, partner } = stack().teams;
		await startAgainWith([entryOf(alice, [home.name, partner.name], [partner.name])]);

		const roomId = await joinBotChat(stack(), alice);
		const first = await waitForBotMessage(stack(), alice, roomId, FIRST_MESSAGE);

		const urls = readSignInUrls(stack(), first.body);
		const lines = (first.body ?? '').split('\n');
		expect([...urls.keys()]).toEqual([home.name]);
		expect(lines.at(-3)).toBe(MICROSOFT_ASKS.fr);
		expect(lines.at(-2)).toMatch(/^Cette adresse de connexion reste valable/);
		expect(lines.at(-1)).toBe(announcedOne(partner.name));
		const answer = await askBot(stack(), alice, roomId, 'link');
		expect([...readSignInUrls(stack(), answer).keys()]).toEqual([home.name]);
		expect(answer.split('\n').at(-1)).toBe(unavailableOne(partner.name));
		expect(await askBot(stack(), alice, roomId, 'status')).toBe(
			[
				'État de vos liaisons :',
				`• ${home.name} : aucune`,
				`• ${partner.name} : aucune pour l’instant, votre accès est en cours de préparation`
			].join('\n')
		);
		expect(await askBot(stack(), alice, roomId, `chat colleague@${partner.emailDomain}`)).toBe(
			`Vous n’avez aucune liaison. ${unavailableOne(partner.name)}`
		);
		// The tenant that is ready links, and the chat with an address of the other waits for it.
		await signIn(stack(), urls.get(home.name) ?? '', alice.entry.email);
		await waitForBotMessage(stack(), alice, roomId, /^Liaison établie avec Contoso/);
		const waiting = `colleague@${partner.emailDomain}`;
		expect(await askBot(stack(), alice, roomId, `chat ${waiting}`)).toBe(
			chatWaits(waiting, partner.name)
		);
		expect(await askBot(stack(), alice, roomId, 'link')).toBe(unavailableOne(partner.name));
		// Where the request holds an address that no tenant of theirs reaches too, the answer is about the
		// address of the tenant being prepared, whichever address comes first.
		const stranger = 'stranger@elsewhere.test';
		for (const addresses of [
			[waiting, stranger],
			[stranger, waiting]
		]) {
			expect(await askBot(stack(), alice, roomId, `chat ${addresses.join(' ')}`)).toBe(
				chatWaits(waiting, partner.name)
			);
		}
		// Among several addresses of such tenants, the one that sorts first, whatever the order typed.
		const earlier = `a-colleague@${partner.emailDomain}`;
		for (const addresses of [
			[waiting, stranger, earlier],
			[earlier, stranger, waiting]
		]) {
			expect(await askBot(stack(), alice, roomId, `chat ${addresses.join(' ')}`)).toBe(
				chatWaits(earlier, partner.name)
			);
		}
		// Without such an address, the answer is the one an address no tenant reaches always got.
		expect(await askBot(stack(), alice, roomId, `chat ${stranger}`)).toMatch(
			/^La passerelle ne peut pas ouvrir de discussion Teams avec stranger@elsewhere\.test depuis Twake Chat/
		);
	});

	it('gives the first message no URL where the access to every tenant is being prepared, and writes the URL of each tenant once, in a message of its own, as its account is ready', async () => {
		const bob = await registerWithAccounts('bob');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(bob, names, names)]);
		const roomId = await joinBotChat(stack(), bob);
		const first = await waitForBotMessage(stack(), bob, roomId, FIRST_MESSAGE);
		const lines = (first.body ?? '').split('\n');
		expect(first.body).not.toContain('/signin/');
		expect(lines).toHaveLength(3);
		expect(lines[1]).toBe(announcedTwo(home.name, partner.name));
		expect(lines[2]).toBe('Envoyez help pour voir les commandes.');
		expect(await askBot(stack(), bob, roomId, 'link')).toBe(
			unavailableTwo(home.name, partner.name)
		);

		await startAgainWith([entryOf(bob, names, [partner.name])]);

		const ready = await waitForBotMessage(stack(), bob, roomId, READY);
		const urls = readSignInUrls(stack(), ready.body);
		expect([...urls.keys()]).toEqual([home.name]);
		expect(ready.body?.split('\n')[0]).toBe(READY_FOR_ONE);
		expect(ready.body?.split('\n').at(-1)).toBe(MICROSOFT_ASKS.fr);
		await signIn(stack(), urls.get(home.name) ?? '', bob.entry.email);
		await waitForBotMessage(stack(), bob, roomId, /^Liaison établie avec Contoso/);

		await startAgainWith([entryOf(bob, names, [])]);

		const second = await waitForBotMessage(stack(), bob, roomId, READY, 2);
		const secondUrls = readSignInUrls(stack(), second.body);
		expect([...secondUrls.keys()]).toEqual([partner.name]);
		await signIn(stack(), secondUrls.get(partner.name) ?? '', bob.entry.email);
		await waitForBotMessage(stack(), bob, roomId, /^Liaison établie avec Fabrikam/);
		expect(await countMessages(bob, roomId, FIRST_MESSAGE)).toBe(1);
		expect(await countMessages(bob, roomId, READY)).toBe(2);
	});

	it('writes each message once: a restart, with the tenant still being prepared or ready, writes nothing again', async () => {
		const carol = await registerWithAccounts('carol');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(carol, names, [partner.name])]);
		const roomId = await joinBotChat(stack(), carol);
		await waitForBotMessage(stack(), carol, roomId, FIRST_MESSAGE);

		await startAgainWith([entryOf(carol, names, [partner.name])]);

		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		await startAgainWith([entryOf(carol, names, [])]);
		const ready = await waitForBotMessage(stack(), carol, roomId, READY);
		// The first message offered the home tenant, which was ready: only the other comes now.
		expect([...readSignInUrls(stack(), ready.body).keys()]).toEqual([partner.name]);
		await startAgainWith([entryOf(carol, names, [])]);
		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		await startAgainWith([entryOf(carol, names, [partner.name])]);
		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		expect(await countMessages(carol, roomId, FIRST_MESSAGE)).toBe(1);
		expect(await countMessages(carol, roomId, READY)).toBe(1);
	});

	it('writes nothing more to a person it offered a tenant before the account stopped being ready, and tells in its answers that the access is being prepared', async () => {
		const dave = await registerWithAccounts('dave');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(dave, names)]);
		const roomId = await joinBotChat(stack(), dave);
		const first = await waitForBotMessage(stack(), dave, roomId, FIRST_MESSAGE);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual(names);

		await startAgainWith([entryOf(dave, names, [partner.name])]);

		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		const answer = await askBot(stack(), dave, roomId, 'link');
		expect([...readSignInUrls(stack(), answer).keys()]).toEqual([home.name]);
		expect(answer.split('\n').at(-1)).toBe(unavailableOne(partner.name));
		expect(await askBot(stack(), dave, roomId, 'status')).toContain(
			`• ${partner.name} : aucune pour l’instant, votre accès est en cours de préparation`
		);
		await startAgainWith([entryOf(dave, names)]);
		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		expect([
			...readSignInUrls(stack(), await askBot(stack(), dave, roomId, 'link')).keys()
		]).toEqual(names);
		expect(await countMessages(dave, roomId, FIRST_MESSAGE)).toBe(1);
	});

	it('leaves the URL of an earlier offer as it was: it opens the sign-in, which Microsoft refuses an account that is not assigned and takes where it works, and the link it makes ends what status says of the access', async () => {
		const ivan = await stack().registerInternalUser('ivan');
		const { home, partner, clientId } = stack().teams;
		const names = [home.name, partner.name];
		await stack().simulator.addUser(home.id, ivan.entry.email, 'Member');
		const guestId = await stack().simulator.addUser(partner.id, ivan.entry.email, 'Guest');
		await startAgainWith([entryOf(ivan, names)]);
		const roomId = await joinBotChat(stack(), ivan);
		const first = await waitForBotMessage(stack(), ivan, roomId, FIRST_MESSAGE);
		const earlierUrl = readSignInUrls(stack(), first.body).get(partner.name) ?? '';
		await startAgainWith([entryOf(ivan, names, [partner.name])]);
		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		expect(await askBot(stack(), ivan, roomId, 'status')).toContain(
			`• ${partner.name} : aucune pour l’instant, votre accès est en cours de préparation`
		);

		// The URL still opens Microsoft's sign-in, which the simulator refuses an account that is not
		// assigned, as an app that requires assignment does (what the real page says is not known). The
		// simulator keeps its tenants' apps and assignments out of its state file, so that they are set
		// after the last start of the bridge.
		await stack().simulator.consentIndividually(partner.id, clientId, 1);
		await stack().simulator.requireAssignmentByHand(partner.id, clientId, true);
		const refused = await submitSignIn(earlierUrl, ivan.entry.email);
		expect(refused.status).toBe(400);
		expect(refused.html).toContain('not assigned');
		expect(await askBot(stack(), ivan, roomId, 'status')).toContain('en cours de préparation');
		// Once the account is assigned, whoever did it, the same URL signs in and links, and the tenant
		// is no longer called being prepared, whatever the allowlist still says.
		await stack().simulator.assignByHand(partner.id, clientId, guestId);
		const callback = await signIn(stack(), earlierUrl, ivan.entry.email);
		expect(callback.status).toBe(200);
		await waitForBotMessage(stack(), ivan, roomId, /^Liaison établie avec Fabrikam/);
		const status = await askBot(stack(), ivan, roomId, 'status');
		expect(status).toContain(`• ${partner.name} : active (compte invité)`);
		expect(status).not.toContain('préparation');
	});

	it('never calls a tenant with a link being prepared, in its answers or in what it writes', async () => {
		const erin = await registerWithAccounts('erin');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(erin, names)]);
		const roomId = await joinBotChat(stack(), erin);
		const first = await waitForBotMessage(stack(), erin, roomId, FIRST_MESSAGE);
		const urls = readSignInUrls(stack(), first.body);
		for (const name of names) {
			await signIn(stack(), urls.get(name) ?? '', erin.entry.email);
		}
		await waitForBotMessage(stack(), erin, roomId, /^Liaison établie avec Fabrikam/);

		await startAgainWith([entryOf(erin, names, names)]);

		expect(await waitForPass(stack())).toMatchObject({ written: 0, nothing: 1 });
		expect(await askBot(stack(), erin, roomId, 'link')).toBe(
			'Chacun de vos tenants a déjà une liaison active : envoyez status pour les voir.'
		);
		const status = await askBot(stack(), erin, roomId, 'status');
		expect(status).not.toContain('préparation');
		expect(status).toContain(`• ${partner.name} : active (compte invité)`);
	});

	it('writes, once, in a message of its own, that the access to a tenant named since is being prepared, then that it is ready, as it writes of a tenant added', async () => {
		const frank = await registerWithAccounts('frank');
		const { home, partner } = stack().teams;
		await startAgainWith([entryOf(frank, [home.name])]);
		const roomId = await joinBotChat(stack(), frank);
		await waitForBotMessage(stack(), frank, roomId, FIRST_MESSAGE);

		await startAgainWith([entryOf(frank, [home.name, partner.name], [partner.name])]);

		const told = await waitForBotMessage(
			stack(),
			frank,
			roomId,
			exactly(announcedOne(partner.name))
		);
		expect(told.body).toBe(announcedOne(partner.name));
		expect(await countMessages(frank, roomId, TENANT_ADDED)).toBe(0);

		await startAgainWith([entryOf(frank, [home.name, partner.name])]);

		const ready = await waitForBotMessage(stack(), frank, roomId, READY);
		expect([...readSignInUrls(stack(), ready.body).keys()]).toEqual([partner.name]);
		expect(await countMessages(frank, roomId, TENANT_ADDED)).toBe(0);
	});

	it('tells again, as the allowlist names them again, a person whom it told that the access to a tenant was being prepared', async () => {
		const grace = await registerWithAccounts('grace');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(grace, names, [partner.name])]);
		const roomId = await joinBotChat(stack(), grace);
		await waitForBotMessage(stack(), grace, roomId, FIRST_MESSAGE);
		await startAgainWith([]);

		await startAgainWith([entryOf(grace, names, [partner.name])]);

		await waitForBotMessage(stack(), grace, roomId, TENANT_ADDED);
		await waitForBotMessage(stack(), grace, roomId, exactly(announcedOne(partner.name)));
		expect(await countMessages(grace, roomId, FIRST_MESSAGE)).toBe(1);
	});

	it('writes as before to a person whose entry names no tenant being prepared, with the URL of each tenant', async () => {
		const heidi = await registerWithAccounts('heidi');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await startAgainWith([entryOf(heidi, names, [])]);

		const roomId = await joinBotChat(stack(), heidi);
		const first = await waitForBotMessage(stack(), heidi, roomId, FIRST_MESSAGE);

		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual(names);
		expect(first.body).not.toContain('préparation');
		const answer = await askBot(stack(), heidi, roomId, 'link');
		expect([...readSignInUrls(stack(), answer).keys()]).toEqual(names);
		expect(answer).not.toContain('préparation');
	});
});

// The texts of the person's own language: a person who reads German is written to in German, on a
// bridge whose language is Italian.
describe('the bridge bot telling a person who reads German that the access to a tenant is being prepared', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['hanna'],
		env: { BRIDGE_LANGUAGE: 'it' }
	});
	hideTwakeChatTokens(stack);

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('says it in German in its first message and in its answers to link and status', async () => {
		const hanna = await stack().registerInternalUser('hanna');
		getTwakeChat(stack()).setLanguage(hanna.matrix.userId, 'de');
		const { home, partner } = stack().teams;
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({
			ALLOWLIST: JSON.stringify([
				{ ...toAllowlistSetting(hanna.entry), preparing: [home.name, partner.name] }
			])
		});

		const roomId = await joinBotChat(stack(), hanna);
		const first = await waitForBotMessage(stack(), hanna, roomId, /^Hallo, ich bin der Bridge-Bot/);

		const lines = (first.body ?? '').split('\n');
		expect(lines).toHaveLength(3);
		expect(lines[1]).toBe(
			`Ihr Zugriff auf die Mandanten ${home.name} und ${partner.name} wird vorbereitet: Sobald ein Zugriff bereit ist, schreibe ich Ihnen noch einmal und sende Ihnen die Anmelde-URL des jeweiligen Mandanten.`
		);
		expect(lines[2]).toBe('Senden Sie „help“, um die Befehle zu sehen.');
		expect(await askBot(stack(), hanna, roomId, 'link')).toBe(
			`Ihr Zugriff auf die Mandanten ${home.name} und ${partner.name} wird vorbereitet: Deren Anmelde-URLs sind noch nicht verfügbar.`
		);
		expect(await askBot(stack(), hanna, roomId, 'status')).toBe(
			[
				'Zustand Ihrer Verknüpfungen:',
				`• ${home.name}: noch keine, Ihr Zugriff wird vorbereitet`,
				`• ${partner.name}: noch keine, Ihr Zugriff wird vorbereitet`
			].join('\n')
		);
	});
});

// The outbox renders a notice when it sends it, after a restart that came between its queueing and
// its sending: the person who reads "I will write to you again" reads what follows it.
describe('the bridge bot with a notice queued while the bridge starts again with the tenant ready', () => {
	const stack = useStack({ homeserverProxy: true, internalUsers: ['kate', 'lena'] });

	afterEach(async () => {
		getHomeserverProxy(stack()).setSendFault('none');
		await hideIssuedTokens(stack());
	});

	// Stops the bridge and starts it again with this allowlist.
	async function startAgainWith(allowlist: readonly object[]): Promise<void> {
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ ALLOWLIST: JSON.stringify(allowlist) });
	}
	// The sends of this message fail, as the homeserver's do when it is unavailable for now, until the
	// test lets them through: the outbox keeps the notice and tries again. Gives the number of sends
	// a fault befell before, which a later one passes.
	function holdSendsOf(body: string): number {
		const proxy = getHomeserverProxy(stack());
		const before = proxy.countFaultedSends();
		proxy.setSendFault({ body, times: 1_000, answer: 'server_error' });
		return before;
	}
	// Waits until the outbox met the fault, so that the notice is queued and waits.
	function waitForFaultedSend(before: number): Promise<void> {
		return waitUntil(
			async () => getHomeserverProxy(stack()).countFaultedSends() > before,
			'the outbox to try the notice and meet the fault'
		);
	}
	function entryOf(user: InternalUser, preparing: readonly string[]): object {
		return { ...toAllowlistSetting(user.entry), preparing };
	}

	it('gives the URL after the message of its own that says the access is being prepared, which the outbox sent once the bridge ran again', async () => {
		const kate = await stack().registerInternalUser('kate');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, kate.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, kate.entry.email, 'Guest');
		await startAgainWith([{ ...toAllowlistSetting(kate.entry), tenants: [home.name] }]);
		const roomId = await joinBotChat(stack(), kate);
		await waitForBotMessage(stack(), kate, roomId, FIRST_MESSAGE);
		const entry = { ...toAllowlistSetting(kate.entry), tenants: [home.name, partner.name] };
		const before = holdSendsOf(announcedOne(partner.name));
		await startAgainWith([{ ...entry, preparing: [partner.name] }]);
		await waitForFaultedSend(before);

		// The notice waits in the outbox as the bridge starts again with the tenant ready.
		await startAgainWith([{ ...entry, preparing: [] }]);
		getHomeserverProxy(stack()).setSendFault('none');

		const told = await waitForBotMessage(
			stack(),
			kate,
			roomId,
			exactly(announcedOne(partner.name))
		);
		const ready = await waitForBotMessage(stack(), kate, roomId, READY);
		const bodies = (await kate.matrix.fetchMessages(roomId, stack().botUserId)).map(
			({ body }) => body ?? ''
		);
		expect(bodies.indexOf(told.body ?? '')).toBeLessThan(bodies.indexOf(ready.body ?? ''));
		expect([...readSignInUrls(stack(), ready.body).keys()]).toEqual([partner.name]);
		expect(bodies.filter((body) => READY.test(body))).toHaveLength(1);
	});

	it('gives the URL after a first message that says the access is being prepared, which the outbox sent once the bridge ran again', async () => {
		const lena = await stack().registerInternalUser('lena');
		const { home, partner } = stack().teams;
		const names = [home.name, partner.name];
		await stack().simulator.addUser(home.id, lena.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, lena.entry.email, 'Guest');
		// With no tenant ready, the first message holds no URL, so that its text is known beforehand.
		const firstBody = renderNotice(
			{ kind: 'firstSignInUrls', urls: [], preparing: names },
			stack().bridgeLanguage
		);
		const before = holdSendsOf(firstBody);
		await startAgainWith([entryOf(lena, names)]);
		await waitForFaultedSend(before);

		// The first message waits in the outbox as the bridge starts again with the home tenant ready.
		await startAgainWith([entryOf(lena, [partner.name])]);
		getHomeserverProxy(stack()).setSendFault('none');

		const roomId = await joinBotChat(stack(), lena);
		const first = await waitForBotMessage(stack(), lena, roomId, FIRST_MESSAGE);
		const ready = await waitForBotMessage(stack(), lena, roomId, READY);
		expect(first.body).toBe(firstBody);
		const bodies = (await lena.matrix.fetchMessages(roomId, stack().botUserId)).map(
			({ body }) => body ?? ''
		);
		expect(bodies.indexOf(firstBody)).toBeLessThan(bodies.indexOf(ready.body ?? ''));
		expect([...readSignInUrls(stack(), ready.body).keys()]).toEqual([home.name]);
	});
});
