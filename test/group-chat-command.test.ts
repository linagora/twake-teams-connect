import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
	GROUP_NO_LINK_ANSWER,
	LINK_BROKEN_ANSWER,
	makeGroupOpenedAnswer,
	makeGroupUnknownAnswer,
	makeGroupUnsupportedAnswer,
	makeLinkBrokenAnswer,
	makeOpenedAnswer,
	makeUnsupportedAnswer
} from './harness/chat-answers.js';
import { askBot, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import {
	addTeamsUser,
	findGhostId,
	linkGuestWithSubscription,
	waitForInvite,
	waitForJoined,
	waitForMessages,
	waitForTeamsMessages
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { linkBothAccounts } from './harness/subscriptions.js';

describe('the chat command with several addresses', () => {
	const stack = useStack({
		internalUsers: ['abel', 'beth', 'carl', 'dora', 'emil', 'flora', 'gus', 'hana', 'ivo']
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
});
