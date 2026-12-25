import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
	GROUP_NO_LINK_ANSWER,
	LINK_BROKEN_ANSWER,
	makeGroupAllLinkedAnswer,
	makeGroupOpenedAnswer,
	makeGroupOpenedNoRoomAnswer,
	makeGroupUnknownAnswer,
	makeGroupUnsupportedAnswer,
	makeLinkBrokenAnswer,
	makeOpenedAnswer,
	makeUnsupportedAnswer
} from './harness/chat-answers.js';
import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	linkAccount,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { waitForLogLines } from './harness/log-lines.js';
import {
	addTeamsUser,
	findGhostId,
	linkGuestWithSubscription,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForJoined,
	waitForMessages,
	waitForTeamsMessages
} from './harness/portal-rooms.js';
import type { CreatedChat } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import {
	linkBothAccounts,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';

// Starts a Teams chat of the asker's guest account and the others', where the first of the others
// writes, and waits for each link to read its members, which records the people the link sees. A
// chat of linked people alone is not bridged, so that nothing else shows it.
async function startChatSeenByLinks(
	stack: Stack,
	asker: LinkedGuest,
	others: readonly [LinkedGuest, ...LinkedGuest[]]
): Promise<CreatedChat> {
	const members = [asker, ...others];
	const chat = await stack.simulator.createChat(
		members.length === 2 ? 'oneOnOne' : 'group',
		members.map(({ teamsUserId }) => teamsUserId)
	);
	const posted = await stack.simulator.postMessage(
		chat.id,
		others[0].teamsUserId,
		`<p>${stack.logGuard.makeCanary()}</p>`
	);
	await waitForLogLines(stack, posted.messageId, 'notification handled', members.length);
	return chat;
}

// An internal user's account in the home tenant, linked, with its subscription.
async function linkHomeAccount(
	stack: Stack,
	name: string,
	type: 'Member' | 'Guest'
): Promise<LinkedGuest> {
	const user = await stack.registerInternalUser(name);
	const teamsUserId = await stack.simulator.addUser(stack.teams.home.id, user.entry.email, type);
	const roomId = await linkAccount(stack, user, stack.teams.home.name);
	await waitForSubscription(stack, teamsUserId);
	return { user, teamsUserId, roomId };
}

describe('the chat command with several addresses', () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'beth',
			'carl',
			'dora',
			'emil',
			'flora',
			'gus',
			'hana',
			'ivo',
			'jill',
			'kurt',
			'lena',
			'mona',
			'nils',
			'otto',
			'pam',
			'quin',
			'rita',
			'sven',
			'tess',
			'ugo',
			'vera',
			'wes',
			'xena',
			'yara'
		]
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it('opens a Teams group chat with the people the addresses name, and its portal room, where the internal user writes to all of them, the guest account taking the role guest and the others the role owner', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'abel');
		const { partner } = stack().teams;
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const fay = await addTeamsUser(stack(), 'Fay', partner);
		const text = stack().logGuard.makeCanary();

		const answer = await askBot(
			stack(),
			guest.user,
			guest.roomId,
			`chat ${erin.email} ${fay.email}`
		);
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const members = await waitForJoined(() => guest.user.matrix.fetchMembers(invite.roomId), 4, [
			erin,
			fay
		]);
		await guest.user.matrix.sendText(invite.roomId, text);

		expect(answer).toBe(makeGroupOpenedAnswer([erin.email, fay.email]));
		expect(invite).toMatchObject({ inviter: stack().botUserId, isDirect: false });
		expect(await guest.user.matrix.fetchRoomName(invite.roomId)).toBe(
			`${erin.displayName}, ${fay.displayName}`
		);
		expect(members.map(({ userId }) => userId).sort()).toEqual(
			[
				stack().botUserId,
				findGhostId(members, erin),
				findGhostId(members, fay),
				guest.user.matrix.userId
			].sort()
		);
		const chats = await stack().simulator.listChatsOf(erin.id);
		const [chat] = chats;
		expect(chats).toHaveLength(1);
		expect(chat).toMatchObject({ chatType: 'group', topic: null, guestIds: [guest.teamsUserId] });
		expect([...(chat?.memberIds ?? [])].sort()).toEqual(
			[guest.teamsUserId, erin.id, fay.id].sort()
		);
		const sent = await waitForTeamsMessages(
			stack().simulator,
			chat?.id ?? '',
			[guest.teamsUserId],
			1
		);
		expect(sent.map(({ body }) => body)).toEqual([{ contentType: 'text', content: text }]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('gives the role guest in the group chat to a guest of the tenant whom the internal user saw, and the role owner to the others', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'beth');
		const { partner } = stack().teams;
		// A guest of the partner tenant whom no domain of it covers: only a chat they shared with the
		// internal user tells the bridge who they are.
		const paula = `paula-${randomUUID().slice(0, 8)}@example.org`;
		const paulaId = await stack().simulator.addUser(partner.id, paula, 'Guest', []);
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const seen = await stack().simulator.createChat('oneOnOne', [paulaId, guest.teamsUserId]);
		await stack().simulator.postMessage(
			seen.id,
			paulaId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForMessages(guest, await waitForInvite(guest));

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${paula} ${erin.email}`);

		expect(answer).toBe(makeGroupOpenedAnswer([paula, erin.email]));
		const [chat] = await stack().simulator.listChatsOf(erin.id);
		expect(chat?.chatType).toBe('group');
		expect([...(chat?.guestIds ?? [])].sort()).toEqual([guest.teamsUserId, paulaId].sort());
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the chat, naming the address, when no link reaches one of them, and creates nothing', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'carl');
		const erin = await addTeamsUser(stack(), 'Erin', stack().teams.partner);
		// No domain of a partner tenant covers this address, and no chat showed it to a link.
		const olga = `olga-${randomUUID().slice(0, 8)}@example.org`;

		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${erin.email} ${olga}`);

		expect(answer).toBe(makeUnsupportedAnswer(olga));
		expect(await stack().simulator.listChatsOf(erin.id)).toEqual([]);
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('says why it cannot open the chat when each address is reached by a link but no single link reaches them all, and creates nothing', async () => {
		const dora = await stack().registerInternalUser('dora');
		const { home, partner } = stack().teams;
		const links = await linkBothAccounts(stack(), dora);
		// The licensed account saw Grace, who wrote to it; the guest account reaches Erin by her
		// address's domain.
		const grace = await addTeamsUser(stack(), 'Grace', home);
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const chat = await stack().simulator.createChat('oneOnOne', [
			grace.id,
			links.licensed.teamsUserId
		]);
		await stack().simulator.postMessage(
			chat.id,
			grace.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForMessages(links.licensed, await waitForInvite(links.licensed));

		const answer = await askBot(
			stack(),
			dora,
			links.guest.roomId,
			`chat ${grace.email} ${erin.email}`
		);

		expect(answer).toBe(GROUP_NO_LINK_ANSWER);
		expect(await stack().simulator.listChatsOf(erin.id)).toEqual([]);
		expect((await stack().simulator.listChatsOf(grace.id)).map(({ id }) => id)).toEqual([chat.id]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('does not open a second group chat when the members of the first cannot be read yet, and opens its portal room at the next attempt', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'emil');
		const { partner } = stack().teams;
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const fay = await addTeamsUser(stack(), 'Fay', partner);
		await stack().simulator.scriptFaults('listMembers', [{ kind: 'unsent' }]);

		const answer = await askBot(
			stack(),
			guest.user,
			guest.roomId,
			`chat ${erin.email} ${fay.email}`
		);

		expect(answer).toBe(makeGroupOpenedAnswer([erin.email, fay.email]));
		const postponed = parseLogLines(stack().bridge.process).find(
			(line) => line['msg'] === 'chat request postponed'
		);
		expect(postponed).toMatchObject({ reason: 'members TRANSIENT', attempts: 1 });
		expect(await stack().simulator.listChatsOf(erin.id)).toHaveLength(1);
		expect((await waitForInvite(guest)).isDirect).toBe(false);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that Teams did not confirm the creation of the group chat, and does not create it again', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'flora');
		const { partner } = stack().teams;
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const fay = await addTeamsUser(stack(), 'Fay', partner);
		await stack().simulator.scriptFaults('createGroupChat', [{ kind: 'unanswered' }]);

		const answer = await askBot(
			stack(),
			guest.user,
			guest.roomId,
			`chat ${erin.email} ${fay.email}`
		);

		expect(answer).toBe(makeGroupUnknownAnswer([erin.email, fay.email]));
		expect(await stack().simulator.listChatsOf(erin.id)).toHaveLength(1);
		expect(await guest.user.matrix.fetchInvites()).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that it cannot open the group chat when Teams refuses the account, and creates nothing', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'gus');
		const { partner } = stack().teams;
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const fay = await addTeamsUser(stack(), 'Fay', partner);
		await stack().simulator.scriptFaults('createGroupChat', [{ kind: 'forbidden' }]);

		const answer = await askBot(
			stack(),
			guest.user,
			guest.roomId,
			`chat ${erin.email} ${fay.email}`
		);

		expect(answer).toBe(makeGroupUnsupportedAnswer([erin.email, fay.email]));
		expect(await stack().simulator.listChatsOf(erin.id)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that the link is broken, naming the addresses, when Teams refuses the access token to create the group chat', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'hana');
		const { partner } = stack().teams;
		const erin = await addTeamsUser(stack(), 'Erin', partner);
		const fay = await addTeamsUser(stack(), 'Fay', partner);
		await stack().simulator.scriptFaults('createGroupChat', [{ kind: 'unauthorized' }]);

		await guest.user.matrix.sendText(guest.roomId, `chat ${erin.email} ${fay.email}`);
		const answer = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_ANSWER);

		expect(answer.body).toBe(makeLinkBrokenAnswer([erin.email, fay.email], partner.name));
		expect(await stack().simulator.listChatsOf(erin.id)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('takes the same address typed twice for one person, and opens a 1:1', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ivo');
		const erin = await addTeamsUser(stack(), 'Erin', stack().teams.partner);

		const answer = await askBot(
			stack(),
			guest.user,
			guest.roomId,
			`chat ${erin.email} ${erin.email.toUpperCase()}`
		);

		expect(answer).toBe(makeOpenedAnswer(erin.email));
		const chats = await stack().simulator.listChatsOf(erin.id);
		expect(chats.map(({ chatType }) => chatType)).toEqual(['oneOnOne']);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("says at once that the people are all on Twake Chat when each has a link that the internal user's link saw, naming them, and creates no chat in Teams", async () => {
		const jill = await linkGuestWithSubscription(stack(), 'jill');
		const kurt = await linkGuestWithSubscription(stack(), 'kurt');
		const lena = await linkGuestWithSubscription(stack(), 'lena');
		const seen = await startChatSeenByLinks(stack(), jill, [kurt, lena]);
		const emails = [kurt.user.entry.email, lena.user.entry.email];

		const answer = await askBot(stack(), jill.user, jill.roomId, `chat ${emails.join(' ')}`);

		expect(answer).toBe(makeGroupAllLinkedAnswer(emails));
		const chats = await stack().simulator.listChatsOf(kurt.teamsUserId);
		expect(chats.map(({ id }) => id)).toEqual([seen.id]);
		expect(await jill.user.matrix.fetchInvites()).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('counts a person whose link is broken as on Twake Chat, since their account there is the same, and creates no chat in Teams', async () => {
		const wes = await linkGuestWithSubscription(stack(), 'wes');
		const xena = await linkGuestWithSubscription(stack(), 'xena');
		const yara = await linkGuestWithSubscription(stack(), 'yara');
		const seen = await startChatSeenByLinks(stack(), wes, [xena, yara]);
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(xena.teamsUserId);
		// The notification of this message meets the refused refresh, which breaks the link.
		await stack().simulator.postMessage(
			seen.id,
			yara.teamsUserId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForBotMessage(stack(), xena.user, xena.roomId, LINK_BROKEN_NOTICE);
		const emails = [xena.user.entry.email, yara.user.entry.email];

		const answer = await askBot(stack(), wes.user, wes.roomId, `chat ${emails.join(' ')}`);

		expect(answer).toBe(makeGroupAllLinkedAnswer(emails));
		const chats = await stack().simulator.listChatsOf(yara.teamsUserId);
		expect(chats.map(({ id }) => id)).toEqual([seen.id]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("does not count a person whose link is in another tenant, whose account in the link's tenant has none, and opens the group chat and its portal room as before", async () => {
		const otto = await linkGuestWithSubscription(stack(), 'otto');
		const quin = await linkGuestWithSubscription(stack(), 'quin');
		// Pam linked her licensed account in the home tenant. Her guest account in the partner tenant,
		// the one that the chat would hold, has no link.
		const pam = await linkHomeAccount(stack(), 'pam', 'Member');
		const pamGuestId = await stack().simulator.addUser(
			stack().teams.partner.id,
			pam.user.entry.email,
			'Guest'
		);
		await startChatSeenByLinks(stack(), otto, [quin]);
		const chatWithPam = await stack().simulator.createChat('oneOnOne', [
			otto.teamsUserId,
			pamGuestId
		]);
		const posted = await stack().simulator.postMessage(
			chatWithPam.id,
			pamGuestId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForLogLines(stack(), posted.messageId, 'notification handled', 1);
		const emails = [pam.user.entry.email, quin.user.entry.email];

		const answer = await askBot(stack(), otto.user, otto.roomId, `chat ${emails.join(' ')}`);

		expect(answer).toBe(makeGroupOpenedAnswer(emails));
		const chats = await stack().simulator.listChatsOf(pamGuestId);
		expect(chats.filter(({ chatType }) => chatType === 'group')).toHaveLength(1);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('opens the group chat and its portal room as before when one of the people has a link and another has none', async () => {
		const mona = await linkGuestWithSubscription(stack(), 'mona');
		const nils = await linkGuestWithSubscription(stack(), 'nils');
		await startChatSeenByLinks(stack(), mona, [nils]);
		const zoe = await addTeamsUser(stack(), 'Zoe', stack().teams.partner);
		const emails = [nils.user.entry.email, zoe.email];

		const answer = await askBot(stack(), mona.user, mona.roomId, `chat ${emails.join(' ')}`);

		expect(answer).toBe(makeGroupOpenedAnswer(emails));
		const chats = await stack().simulator.listChatsOf(zoe.id);
		expect(chats.map(({ chatType }) => chatType)).toEqual(['group']);
		expect((await waitForInvite(mona)).isDirect).toBe(false);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("keeps opening a 1:1 for one address, even of a person who has a link that the internal user's link saw", async () => {
		const ugo = await linkGuestWithSubscription(stack(), 'ugo');
		const vera = await linkGuestWithSubscription(stack(), 'vera');
		const seen = await startChatSeenByLinks(stack(), ugo, [vera]);

		const answer = await askBot(stack(), ugo.user, ugo.roomId, `chat ${vera.user.entry.email}`);

		expect(answer).toBe(makeOpenedAnswer(vera.user.entry.email));
		const chats = await stack().simulator.listChatsOf(vera.teamsUserId);
		expect(chats.map(({ id }) => id)).toEqual([seen.id]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers that Teams opened the chat and that no room is bridged to it, not a failure, when the people turn out to have a link only once Teams lists its members', async () => {
		// A guest account reaches the addresses of its tenant's domains though no chat showed it who they
		// are: here the home tenant's, whose people are internal users with a link.
		const rita = await linkHomeAccount(stack(), 'rita', 'Guest');
		const sven = await linkHomeAccount(stack(), 'sven', 'Member');
		const tess = await linkHomeAccount(stack(), 'tess', 'Member');
		const emails = [sven.user.entry.email, tess.user.entry.email];

		const answer = await askBot(stack(), rita.user, rita.roomId, `chat ${emails.join(' ')}`);

		expect(answer).toBe(makeGroupOpenedNoRoomAnswer(emails));
		const chats = await stack().simulator.listChatsOf(sven.teamsUserId);
		expect(chats.map(({ chatType }) => chatType)).toEqual(['group']);
		expect(await rita.user.matrix.fetchInvites()).toEqual([]);
		// An answer, not the error that a failure logs.
		const answered = parseLogLines(stack().bridge.process).find(
			(line) => line['msg'] === 'chat request answered' && line['outcome'] === 'no_room'
		);
		expect(answered).toMatchObject({ level: 'info', reason: 'no member without a link' });
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});
});
