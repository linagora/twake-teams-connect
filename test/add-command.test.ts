import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
	ADD_LINK_BROKEN_ANSWER,
	ADD_NO_GROUP,
	ADD_USAGE,
	makeAddedAnswer,
	makeAlreadyAnswer,
	makeFailedAnswer,
	makeLinkBrokenAnswer,
	makeRefusedAnswer,
	makeUnreachableAnswer
} from './harness/add-answers.js';
import { askBotSlowly, openGroup, startChatSeenByLinks } from './harness/add-groups.js';
import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { findLogLines } from './harness/log-lines.js';
import { dumpDatabase, findAddressHolders } from './harness/postgres.js';
import {
	addTeamsUser,
	findGhostId,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForInvite,
	waitForJoined,
	waitForTeamsMessages
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { linkBothAccounts } from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

// Few enough attempts for an addition that Teams keeps failing to reach its last within a test: each
// attempt waits for the pace of the chat's additions, 18.1 seconds after the call before.
const RETRY_ATTEMPTS = 2;

describe('the add command', () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'beth',
			'carl',
			'dora',
			'emil',
			'flora',
			'gina',
			'hugo',
			'ivo',
			'jade',
			'kai',
			'lena',
			'mona',
			'nils',
			'otto',
			'pam',
			'quin',
			'rita',
			'sven',
			'tess'
		],
		env: { TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("adds a person of the guest account's tenant, by their address, to the only group the internal user is in, answers once the person is in, naming the group, and the person's ghost joins the room", async () => {
		const abel = await linkGuestWithSubscription(stack(), 'abel');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), abel, [nora], 'Équipe');

		const answer = await askBot(stack(), abel.user, abel.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeAddedAnswer(paul.email, 'Équipe'));
		const [chat] = await stack().simulator.listChatsOf(paul.id);
		expect(chat?.id).toBe(group.chatId);
		expect([...(chat?.memberIds ?? [])].sort()).toEqual(
			[abel.teamsUserId, nora.id, paul.id].sort()
		);
		const members = await waitForJoined(() => abel.user.matrix.fetchMembers(group.roomId), 4, [
			nora,
			paul
		]);
		expect(members.map(({ userId }) => userId)).toContain(findGhostId(members, paul));
		// The command stayed in the direct chat: nothing of it reached the Teams chat.
		const messages = await stack().simulator.listMessages(group.chatId);
		expect(messages.filter(({ fromId }) => fromId === abel.teamsUserId)).toEqual([]);
		// The address stays in the database only while the request, the change or the answer waits.
		await waitUntil(
			async () => (await findAddressHolders(stack().databaseUrl, paul.email)).length === 0,
			'the address out of the add tables and the outbox'
		);
	});

	it('names the group by the name of its room, which holds the display names of its Teams users, and keeps that name out of the database and the logs', async () => {
		const sven = await linkGuestWithSubscription(stack(), 'sven');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		// A chat with no topic gives its room the display names of its Teams users, which are canaries.
		const group = await openGroup(stack(), sven, [nora], null);

		const answer = await askBot(stack(), sven.user, sven.roomId, `add ${paul.email}`);

		expect(group.name).toBe(nora.displayName);
		expect(answer).toBe(makeAddedAnswer(paul.email, nora.displayName));
		expect(await dumpDatabase(stack().databaseUrl)).not.toContain(nora.displayName);
	});

	it('adds a person whom the internal user’s licensed account saw, by their address, through that account, which is in the group’s chat', async () => {
		const dora = await stack().registerInternalUser('dora');
		const links = await linkBothAccounts(stack(), dora);
		const { home } = stack().teams;
		// Grace wrote to the licensed account, which saw her: it reaches her address, as a guest account
		// reaches the addresses of its tenant's domains.
		const grace = await addTeamsUser(stack(), 'Grace', home);
		const erin = await addTeamsUser(stack(), 'Erin', home);
		const seen = await stack().simulator.createChat('oneOnOne', [
			grace.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(
			seen.id,
			grace.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForInvite(links.licensed);
		const group = await openGroup(stack(), links.licensed, [erin], 'Direction');

		const answer = await askBot(stack(), dora, links.licensed.roomId, `add ${grace.email}`);

		expect(answer).toBe(makeAddedAnswer(grace.email, 'Direction'));
		const groups = (await stack().simulator.listChatsOf(grace.id)).filter(
			({ chatType }) => chatType === 'group'
		);
		expect(groups.map(({ id }) => id)).toEqual([group.chatId]);
	});

	it('answers at once, with no question, that no link reaches an address, whatever the number of groups the internal user is in', async () => {
		const carl = await linkGuestWithSubscription(stack(), 'carl');
		const nora = await addTeamsUser(stack(), 'Nora', stack().teams.partner);
		await openGroup(stack(), carl, [nora], 'Alpha');
		await openGroup(stack(), carl, [nora], 'Beta');
		// No domain of a partner tenant covers this address, and no chat showed it to a link.
		const olga = `olga-${randomUUID().slice(0, 8)}@example.org`;

		const answer = await askBot(stack(), carl.user, carl.roomId, `add ${olga}`);

		expect(answer).toBe(makeUnreachableAnswer(olga));
		await waitUntil(
			async () => (await findAddressHolders(stack().databaseUrl, olga)).length === 0,
			'the address out of the add tables and the outbox'
		);
	});

	it("answers that the account that would add the person finds no one at the address when the link that reaches the group's chat is not the one that saw them, and asks Teams to add nobody", async () => {
		const jade = await stack().registerInternalUser('jade');
		const links = await linkBothAccounts(stack(), jade);
		const { home, partner } = stack().teams;
		// The licensed account saw Grace, who wrote to it, and so a link of the internal user reaches
		// her address; the group is a chat of the guest account alone.
		const grace = await addTeamsUser(stack(), 'Grace', home);
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const seen = await stack().simulator.createChat('oneOnOne', [
			grace.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(
			seen.id,
			grace.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForInvite(links.licensed);
		const group = await openGroup(stack(), links.guest, [erin], 'Projet');
		// A call to Teams would meet this refusal, and be answered as one.
		await stack().simulator.scriptFaults('addMember', [{ kind: 'forbidden' }]);

		const answer = await askBot(stack(), jade, links.guest.roomId, `add ${grace.email}`);

		expect(answer).toBe(makeUnreachableAnswer(grace.email));
		const [chat] = await stack().simulator.listChatsOf(erin.id);
		expect(chat?.id).toBe(group.chatId);
		expect(chat?.memberIds).not.toContain(grace.id);
		// Some link of the internal user reaches the address, so that the command took the request: the
		// member change worker ended it, with the link that reaches the group's chat.
		const undone = findLogLines(stack(), 'roomId', group.roomId, 'member change undone');
		expect(undone).toHaveLength(1);
		expect(undone[0]).toMatchObject({
			outcome: 'unreachable',
			reason: 'address not reached by the link'
		});
	});

	it('answers that the person is in the group already when the chat lists their address, though the link that reaches the chat never saw them, and asks Teams to add nobody', async () => {
		const tess = await stack().registerInternalUser('tess');
		const links = await linkBothAccounts(stack(), tess);
		const { home, partner } = stack().teams;
		// The licensed account saw Grace, so that a link of the internal user reaches her address; Grace
		// is a member of the home tenant, whom the guest account's link records as no one it saw, and she
		// is in the guest account's group chat.
		const grace = await addTeamsUser(stack(), 'Grace', home);
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const seen = await stack().simulator.createChat('oneOnOne', [
			grace.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(
			seen.id,
			grace.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForInvite(links.licensed);
		const group = await openGroup(stack(), links.guest, [erin, grace], 'Projet');
		// A call to Teams would meet this refusal, and be answered as one.
		await stack().simulator.scriptFaults('addMember', [{ kind: 'forbidden' }]);

		const answer = await askBot(stack(), tess, links.guest.roomId, `add ${grace.email}`);

		expect(answer).toBe(makeAlreadyAnswer(grace.email, 'Projet'));
		const [chat] = await stack().simulator.listChatsOf(erin.id);
		expect(chat?.id).toBe(group.chatId);
		expect(chat?.memberIds).toHaveLength(3);
	});

	it('answers that the internal user is in no group when they are in a 1:1 only, and when they are in none', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'emil', 'Grace');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		await joinPortalRoom(guest);
		const paul = await addTeamsUser(stack(), 'Paul', stack().teams.partner);
		const flora = await linkGuestWithSubscription(stack(), 'flora');

		const inOneOnOne = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		const inNone = await askBot(stack(), flora.user, flora.roomId, `add ${paul.email}`);

		expect(inOneOnOne).toBe(ADD_NO_GROUP);
		expect(inNone).toBe(ADD_NO_GROUP);
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
	});

	it('answers that the person is in the group already, in whichever case their address is typed, and asks Teams to add nobody', async () => {
		const gina = await linkGuestWithSubscription(stack(), 'gina');
		const nora = await addTeamsUser(stack(), 'Nora', stack().teams.partner);
		const group = await openGroup(stack(), gina, [nora], 'Équipe');
		// A call to Teams would meet this refusal, and be answered as one.
		await stack().simulator.scriptFaults('addMember', [{ kind: 'forbidden' }]);
		const typed = nora.email.toUpperCase();

		const answer = await askBot(stack(), gina.user, gina.roomId, `add ${typed}`);

		expect(answer).toBe(makeAlreadyAnswer(typed, 'Équipe'));
		const [chat] = await stack().simulator.listChatsOf(nora.id);
		expect(chat?.id).toBe(group.chatId);
		expect(chat?.memberIds).toHaveLength(2);
	});

	it('answers that Teams refuses, and changes nothing in the room, when Teams finds no one at an address of the guest account’s tenant', async () => {
		const hugo = await linkGuestWithSubscription(stack(), 'hugo');
		const nora = await addTeamsUser(stack(), 'Nora', stack().teams.partner);
		const group = await openGroup(stack(), hugo, [nora], 'Équipe');
		const nobody = `nobody-${randomUUID().slice(0, 8)}@${stack().teams.partner.emailDomain}`;
		const before = await hugo.user.matrix.fetchMembers(group.roomId);

		const answer = await askBot(stack(), hugo.user, hugo.roomId, `add ${nobody}`);

		expect(answer).toBe(makeRefusedAnswer(nobody));
		const after = await hugo.user.matrix.fetchMembers(group.roomId);
		expect(after.map(({ userId, membership }) => [userId, membership]).sort()).toEqual(
			before.map(({ userId, membership }) => [userId, membership]).sort()
		);
		const [chat] = await stack().simulator.listChatsOf(nora.id);
		expect(chat?.memberIds).toHaveLength(2);
	});

	it('answers that Teams refuses, with no invitation to withdraw, when Teams refuses the account the addition', async () => {
		const ivo = await linkGuestWithSubscription(stack(), 'ivo');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), ivo, [nora], 'Équipe');
		await stack().simulator.scriptFaults('addMember', [{ kind: 'forbidden' }]);
		const before = await ivo.user.matrix.fetchMembers(group.roomId);

		const answer = await askBot(stack(), ivo.user, ivo.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeRefusedAnswer(paul.email));
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
		const after = await ivo.user.matrix.fetchMembers(group.roomId);
		expect(after.map(({ userId, membership }) => [userId, membership]).sort()).toEqual(
			before.map(({ userId, membership }) => [userId, membership]).sort()
		);
	});

	it('waits out the wait Teams asks for when it throttles the addition, and answers once the person is in', async () => {
		const kai = await linkGuestWithSubscription(stack(), 'kai');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), kai, [nora], 'Équipe');
		await stack().simulator.scriptFaults('addMember', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const answer = await askBotSlowly(stack(), kai.user, kai.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeAddedAnswer(paul.email, 'Équipe'));
		const postponed = findLogLines(stack(), 'roomId', group.roomId, 'member change postponed');
		expect(postponed).toHaveLength(1);
		expect(postponed[0]).toMatchObject({ reason: 'addMember RATE_LIMITED', attempts: 1 });
		const [chat] = await stack().simulator.listChatsOf(paul.id);
		expect(chat?.id).toBe(group.chatId);
	});

	it('answers that it failed, once the retries end, when the addition keeps failing before it reaches Teams, and adds nobody', async () => {
		const lena = await linkGuestWithSubscription(stack(), 'lena');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), lena, [nora], 'Équipe');
		await stack().simulator.scriptFaults(
			'addMember',
			Array.from({ length: RETRY_ATTEMPTS }, () => ({ kind: 'unsent' }) as const)
		);

		const answer = await askBotSlowly(stack(), lena.user, lena.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeFailedAnswer(paul.email));
		expect(findLogLines(stack(), 'roomId', group.roomId, 'member change postponed')).toHaveLength(
			RETRY_ATTEMPTS - 1
		);
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
	});

	it('answers that the person is added, not that they were there already, when Teams added them and the answer to the call was lost, and adds them once', async () => {
		const mona = await linkGuestWithSubscription(stack(), 'mona');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), mona, [nora], 'Équipe');
		await stack().simulator.scriptFaults('addMember', [{ kind: 'unanswered' }]);

		const answer = await askBotSlowly(stack(), mona.user, mona.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeAddedAnswer(paul.email, 'Équipe'));
		expect(findLogLines(stack(), 'roomId', group.roomId, 'member change postponed')).toHaveLength(
			1
		);
		const chats = await stack().simulator.listChatsOf(paul.id);
		expect(chats.map(({ id }) => id)).toEqual([group.chatId]);
		expect(chats[0]?.memberIds.filter((id) => id === paul.id)).toHaveLength(1);
	});

	it('answers that the link is broken, naming the address, when Microsoft refuses the account, and adds nobody', async () => {
		const nils = await linkGuestWithSubscription(stack(), 'nils');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		await openGroup(stack(), nils, [nora], 'Équipe');
		await stack().simulator.revokeRefreshTokens(nils.teamsUserId);

		await nils.user.matrix.sendText(nils.roomId, `add ${paul.email}`);
		const answer = await waitForBotMessage(stack(), nils.user, nils.roomId, ADD_LINK_BROKEN_ANSWER);

		expect(answer.body).toBe(makeLinkBrokenAnswer(paul.email));
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
	});

	it('answers its usage, and adds nobody, to an add with no address, with two, or with a text that is no address', async () => {
		const otto = await linkGuestWithSubscription(stack(), 'otto');
		const nora = await addTeamsUser(stack(), 'Nora', stack().teams.partner);
		await openGroup(stack(), otto, [nora], 'Équipe');

		const none = await askBot(stack(), otto.user, otto.roomId, 'add');
		const two = await askBot(
			stack(),
			otto.user,
			otto.roomId,
			'add one@example.org two@example.org'
		);
		const text = await askBot(stack(), otto.user, otto.roomId, 'add Paul');

		expect([none, two, text]).toEqual([ADD_USAGE, ADD_USAGE, ADD_USAGE]);
	});

	it('answers a user off the allowlist that they are not on it, and a user without a link that they have none', async () => {
		const stranger = await stack().registerUser('stranger');
		const strangerRoom = await stack().openDirectChat(stranger);
		const pam = await stack().registerInternalUser('pam');
		const pamRoom = await stack().openDirectChat(pam.matrix);

		const off = await askBot(
			stack(),
			{ matrix: stranger },
			strangerRoom,
			'add partner@example.org'
		);
		const unlinked = await askBot(stack(), pam, pamRoom, 'add partner@example.org');

		expect(off).toMatch(/^Votre compte n’est pas sur la liste d’autorisation/);
		expect(unlinked).toBe('Vous n’avez aucune liaison.');
	});

	it('sends the text of an add typed in a group’s room, and in a 1:1’s, to Teams as a message, and the bridge bot says nothing in either room', async () => {
		const quin = await linkGuestWithSubscription(stack(), 'quin');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const grace = await addTeamsUser(stack(), 'Grace', partner);
		const group = await openGroup(stack(), quin, [nora], 'Équipe');
		const oneOnOne = await stack().simulator.createChat('oneOnOne', [grace.id, quin.teamsUserId]);
		await stack().simulator.postMessage(oneOnOne.id, grace.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(quin);
		const noticesInGroup = await quin.user.matrix.fetchNotices(group.roomId, stack().botUserId);
		const noticesInOneOnOne = await quin.user.matrix.fetchNotices(room.roomId, stack().botUserId);
		const typed = `add ${stack().logGuard.makeCanary()}@example.org`;

		await quin.user.matrix.sendText(group.roomId, typed);
		await quin.user.matrix.sendText(room.roomId, typed);

		const inGroup = await waitForTeamsMessages(
			stack().simulator,
			group.chatId,
			[quin.teamsUserId],
			1
		);
		const inOneOnOne = await waitForTeamsMessages(
			stack().simulator,
			oneOnOne.id,
			[quin.teamsUserId],
			1
		);
		expect(inGroup.map(({ body }) => body)).toEqual([{ contentType: 'text', content: typed }]);
		expect(inOneOnOne.map(({ body }) => body)).toEqual([{ contentType: 'text', content: typed }]);
		expect(await quin.user.matrix.fetchNotices(group.roomId, stack().botUserId)).toEqual(
			noticesInGroup
		);
		expect(await quin.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual(
			noticesInOneOnOne
		);
	});

	it('adds a person who has a link to the group as the account the link saw, whom the room invites and joins in their name, with no ghost', async () => {
		const rita = await linkGuestWithSubscription(stack(), 'rita');
		const beth = await linkGuestWithSubscription(stack(), 'beth');
		const erin = await addTeamsUser(stack(), 'Erin', stack().teams.partner);
		// Rita's link saw Beth in a chat of linked people, which no room bridges.
		await startChatSeenByLinks(stack(), rita, [beth]);
		const group = await openGroup(stack(), rita, [erin], 'Équipe');
		const bethAddress = beth.user.entry.email;

		const answer = await askBot(stack(), rita.user, rita.roomId, `add ${bethAddress}`);

		expect(answer).toBe(makeAddedAnswer(bethAddress, 'Équipe'));
		await waitUntil(
			async () =>
				(await rita.user.matrix.fetchMembership(group.roomId, beth.user.matrix.userId)) === 'join',
			'the person with a link in the room'
		);
		const members = await rita.user.matrix.fetchMembers(group.roomId);
		// Erin's ghost is the room's only one: the person with a link has none.
		expect(
			members.filter(
				({ userId, membership }) => userId.startsWith('@teams_') && membership === 'join'
			)
		).toHaveLength(1);
		const [chat] = await stack().simulator.listChatsOf(erin.id);
		expect(chat?.memberIds).toContain(beth.teamsUserId);
	});
});
