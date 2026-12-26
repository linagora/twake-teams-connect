import { afterEach, describe, expect, it } from 'vitest';

import { makeAddedAnswer, makeAlreadyAnswer } from './harness/add-answers.js';
import {
	LONG_WAIT_MS,
	openGroup,
	sendToBot,
	waitForBotAnswers,
	waitForTeamsMember
} from './harness/add-groups.js';
import { hideIssuedTokens } from './harness/linking.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	registerGhostOf,
	waitForJoined
} from './harness/portal-rooms.js';
import { getHomeserverProxy, useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// Graph takes four additions a minute to a chat, "a sustained limit of approximately 83 percent of
// the listed value" over a longer window (Microsoft Graph service-specific throttling limits,
// updated 2026-11-19, read 2026-12-24): one each 18.1 seconds. The clocks of the test and of the
// bridge, and the polls, may part the two additions by a little less.
const ADDITION_SPACING_MS = 18_100;
const PACE_SLACK_MS = 1_000;
// Three additions at the pace of a chat's, with what the test sets up before and checks after.
const THREE_ADDITIONS_TIMEOUT_MS = 150_000;

describe('the additions the add command makes, in the queue of a chat’s member changes', () => {
	const stack = useStack({
		internalUsers: ['abel', 'beth', 'carl', 'dora'],
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		getHomeserverProxy(stack()).setRoomFault('none');
	});

	it('keeps the pace of the chat’s additions between two adds typed close together, and answers each once its person is in, in the order they were typed', async () => {
		const abel = await linkGuestWithSubscription(stack(), 'abel');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const quentin = await addTeamsUser(stack(), 'Quentin', partner);
		const group = await openGroup(stack(), abel, [nora], 'Équipe');

		const before = await sendToBot(stack(), abel.user, abel.roomId, `add ${paul.email}`);
		await abel.user.matrix.sendText(abel.roomId, `add ${quentin.email}`);
		const paulAddedAt = await waitForTeamsMember(stack(), group.chatId, paul.id);
		const quentinAddedAt = await waitForTeamsMember(stack(), group.chatId, quentin.id);
		const answers = await waitForBotAnswers(stack(), abel.user, abel.roomId, before, 2);

		expect(quentinAddedAt - paulAddedAt).toBeGreaterThanOrEqual(
			ADDITION_SPACING_MS - PACE_SLACK_MS
		);
		expect(answers).toEqual([
			makeAddedAnswer(paul.email, 'Équipe'),
			makeAddedAnswer(quentin.email, 'Équipe')
		]);
	});

	it('adds a person once when the same address is typed twice close together, and tells the second add that the person is in the group already', async () => {
		const beth = await linkGuestWithSubscription(stack(), 'beth');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), beth, [nora], 'Équipe');

		const before = await sendToBot(stack(), beth.user, beth.roomId, `add ${paul.email}`);
		await beth.user.matrix.sendText(beth.roomId, `add ${paul.email}`);
		const answers = await waitForBotAnswers(stack(), beth.user, beth.roomId, before, 2);

		expect(answers).toEqual([
			makeAddedAnswer(paul.email, 'Équipe'),
			makeAlreadyAnswer(paul.email, 'Équipe')
		]);
		const [chat] = await stack().simulator.listChatsOf(paul.id);
		expect(chat?.id).toBe(group.chatId);
		expect(chat?.memberIds.filter((id) => id === paul.id)).toHaveLength(1);
	});

	it(
		'queues an add behind the invitations of the same chat, which keep their order and their pace with it',
		async () => {
			const carl = await linkGuestWithSubscription(stack(), 'carl');
			const { partner } = stack().teams;
			const nora = await addTeamsUser(stack(), 'Nora', partner);
			const paul = await addTeamsUser(stack(), 'Paul', partner);
			const quentin = await addTeamsUser(stack(), 'Quentin', partner);
			const rose = await addTeamsUser(stack(), 'Rose', partner);
			const group = await openGroup(stack(), carl, [nora], 'Équipe');
			const paulGhost = await registerGhostOf(stack(), paul.id);
			const quentinGhost = await registerGhostOf(stack(), quentin.id);

			// The first invitation goes at once, and the second waits for the pace.
			await carl.user.matrix.inviteUser(group.roomId, paulGhost.userId);
			await carl.user.matrix.inviteUser(group.roomId, quentinGhost.userId);
			const before = await sendToBot(stack(), carl.user, carl.roomId, `add ${rose.email}`);
			const paulAddedAt = await waitForTeamsMember(stack(), group.chatId, paul.id);
			const quentinAddedAt = await waitForTeamsMember(stack(), group.chatId, quentin.id);
			const roseAddedAt = await waitForTeamsMember(stack(), group.chatId, rose.id);
			const [answer] = await waitForBotAnswers(stack(), carl.user, carl.roomId, before, 1);

			expect(quentinAddedAt - paulAddedAt).toBeGreaterThanOrEqual(
				ADDITION_SPACING_MS - PACE_SLACK_MS
			);
			expect(roseAddedAt - quentinAddedAt).toBeGreaterThanOrEqual(
				ADDITION_SPACING_MS - PACE_SLACK_MS
			);
			expect(answer).toBe(makeAddedAnswer(rose.email, 'Équipe'));
			// The invitations stand, as an invite that Teams took does.
			for (const ghost of [paulGhost, quentinGhost]) {
				await waitUntil(
					async () =>
						['invite', 'join'].includes(
							(await carl.user.matrix.fetchMembership(group.roomId, ghost.userId)) ?? ''
						),
					'the invited ghost in the room',
					{ timeoutMs: LONG_WAIT_MS }
				);
			}
		},
		THREE_ADDITIONS_TIMEOUT_MS
	);

	it('answers once the bridge starts again when the homeserver let it add the person in Teams but not change the room, and the room then follows', async () => {
		const dora = await linkGuestWithSubscription(stack(), 'dora');
		const { partner } = stack().teams;
		const nora = await addTeamsUser(stack(), 'Nora', partner);
		const paul = await addTeamsUser(stack(), 'Paul', partner);
		const group = await openGroup(stack(), dora, [nora], 'Équipe');
		// The homeserver is unavailable for the group's room: the room follows nothing, and the answer
		// cannot name the group, which the bridge reads in the room.
		getHomeserverProxy(stack()).setRoomFault({ roomId: group.roomId });
		const before = await sendToBot(stack(), dora.user, dora.roomId, `add ${paul.email}`);
		await waitForTeamsMember(stack(), group.chatId, paul.id);

		expect(await stack().stopBridge()).toBe(0);
		getHomeserverProxy(stack()).setRoomFault('none');
		await stack().startBridgeAgain();

		const [answer] = await waitForBotAnswers(stack(), dora.user, dora.roomId, before, 1);
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Équipe'));
		const members = await waitForJoined(() => dora.user.matrix.fetchMembers(group.roomId), 4, [
			nora,
			paul
		]);
		expect(members.filter(({ membership }) => membership === 'join')).toHaveLength(4);
	});
});
