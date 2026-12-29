import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { FRENCH_OPENING_NOTICE, type RoomMember } from './harness/matrix-user.js';
import { fetchCrossings, fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForInvite,
	waitForRoomMessages
} from './harness/portal-rooms.js';
import type { ChatMessage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

const HISTORY_METRIC = 'teams_connect_history_messages_total';

// A GIF of one pixel, pasted in a Teams message.
const GIF_IMAGE = {
	contentType: 'image/gif',
	bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
};

// When Teams created each of the chat's messages, by id, in milliseconds.
async function fetchTeamsTimes(stack: Stack, chatId: string): Promise<Map<string, number>> {
	const messages: readonly ChatMessage[] = await stack.simulator.listMessages(chatId);
	return new Map(messages.map(({ id, createdDateTime }) => [id, Date.parse(createdDateTime)]));
}

async function countHistoryReads(stack: Stack, chatId: string): Promise<number> {
	const reads = await stack.simulator.listReads();
	return reads.filter((read) => read.operation === 'listRecentMessages' && read.chatId === chatId)
		.length;
}

function findGhostId(members: readonly RoomMember[], displayName: string): string {
	const ghost = members.find((member) => member.displayName === `${displayName} (Teams)`);
	if (ghost === undefined) throw new Error('No ghost of the Teams user among the members');
	return ghost.userId;
}

// A chat, or a change of its messages, whose notification Graph loses, one for the guest account's
// subscription: what it brings reaches Matrix only as the history of the portal room a later
// message opens. Each test links the guest account before its chats exist, so that its read opens
// no room for them (#38).
async function withoutNotification<T extends object>(
	stack: Stack,
	act: () => Promise<T>
): Promise<T> {
	await stack.simulator.dropNextNotifications(1);
	return act();
}

describe('the history a portal room a Teams message opens shows', () => {
	const stack = useStack({
		internalUsers: ['ada', 'ben', 'cleo', 'dora', 'emma', 'fanny', 'gaby']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("shows a 1:1's earlier messages before the message that opens its portal room, oldest first, each at its Teams time and the internal user's under their own account, and lists them once", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ada');
		const hugo = await addTeamsUser(stack(), 'Hugo');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [hugo.id, guest.teamsUserId])
		);
		const earlier = [
			`Premier ${stack().logGuard.makeCanary()}`,
			`Second ${stack().logGuard.makeCanary()}`
		];
		const first = await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, hugo.id, `<p>${earlier[0]}</p>`)
		);
		// What the internal user wrote in Teams shows under their own account (#7), and a deleted
		// message stays out.
		const fromAda = await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, guest.teamsUserId, '<p>De Ada</p>')
		);
		const removed = await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, hugo.id, '<p>Retiré</p>')
		);
		await withoutNotification(stack(), () => simulator.deleteMessage(chat.id, removed.messageId));
		const second = await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, hugo.id, `<p>${earlier[1]}</p>`)
		);
		const { metricsUrl } = stack().bridge;
		const relayedBefore =
			(await fetchMetric(metricsUrl, HISTORY_METRIC, { outcome: 'relayed' })) ?? 0;
		const crossedBefore = await fetchCrossings(metricsUrl, 'teams_to_matrix');

		const opening = `Nouveau ${stack().logGuard.makeCanary()}`;
		await simulator.postMessage(chat.id, hugo.id, `<p>${opening}</p>`);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 3);
		await simulator.postMessage(chat.id, hugo.id, '<p>Ensuite</p>');
		const later = await waitForContents(guest, room, 4);

		expect(shown.map(({ content }) => content['body'])).toEqual([...earlier, opening]);
		const times = await fetchTeamsTimes(stack(), chat.id);
		expect(shown.slice(0, 2).map(({ sentAt }) => sentAt)).toEqual([
			times.get(first.messageId),
			times.get(second.messageId)
		]);
		expect(later.map(({ content }) => content['body'])).toEqual([...earlier, opening, 'Ensuite']);
		const own = await guest.user.matrix.fetchMessageContents(room.roomId, guest.user.matrix.userId);
		expect(own.map(({ content, sentAt }) => [content['body'], sentAt])).toEqual([
			['De Ada', times.get(fromAda.messageId)]
		]);
		expect(await countHistoryReads(stack(), chat.id)).toBe(1);
		expect(await fetchMetric(metricsUrl, HISTORY_METRIC, { outcome: 'relayed' })).toBe(
			relayedBefore + 3
		);
		// The two messages that came live have their crossing measured, and the history, posted before
		// the room opened, does not.
		await waitUntil(
			async () =>
				(await fetchCrossings(metricsUrl, 'teams_to_matrix')).count === crossedBefore.count + 2,
			'the crossings measured'
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a group chat's earlier messages each under its writer's ghost, before the message that opens the portal room", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ben');
		const ines = await addTeamsUser(stack(), 'Ines');
		const jules = await addTeamsUser(stack(), 'Jules');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('group', [ines.id, jules.id, guest.teamsUserId], 'Équipe')
		);
		const asked = await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, ines.id, '<p>Une question</p>')
		);
		await withoutNotification(stack(), () =>
			simulator.postReply(chat.id, jules.id, [asked.messageId], '<p>La réponse</p>')
		);

		await simulator.postMessage(chat.id, ines.id, '<p>Merci</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const messages = await waitForRoomMessages(guest, invite.roomId, 4);
		const members = await guest.user.matrix.fetchMembers(invite.roomId);
		const replies = await guest.user.matrix.fetchMessageContents(
			invite.roomId,
			findGhostId(members, jules.displayName)
		);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[stack().botUserId, FRENCH_OPENING_NOTICE],
			[findGhostId(members, ines.displayName), 'Une question'],
			[findGhostId(members, jules.displayName), 'La réponse'],
			[findGhostId(members, ines.displayName), 'Merci']
		]);
		expect(replies[0]?.content['m.relates_to']).toEqual({
			'm.in_reply_to': { event_id: messages[1]?.eventId }
		});
	});

	it('holds the message that opens a portal room back while Teams throttles the listing of its history, then shows both in order', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'cleo');
		const karl = await addTeamsUser(stack(), 'Karl');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [karl.id, guest.teamsUserId])
		);
		await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, karl.id, '<p>Avant</p>')
		);
		await simulator.scriptFaults('listRecentMessages', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await simulator.postMessage(chat.id, karl.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 2);

		expect(shown.map(({ content }) => content['body'])).toEqual(['Avant', 'Maintenant']);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) =>
					line['msg'] === 'notification postponed' && line['reason'] === 'history RATE_LIMITED'
			)
		).toHaveLength(1);
		expect(await countHistoryReads(stack(), chat.id)).toBe(1);
	});

	it('imports no history into a portal room the chat command opens, where the internal user writes first', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'dora');
		const { partner } = stack().teams;
		const { simulator } = stack();
		const email = `lou-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		const louName = `Lou ${stack().logGuard.makeCanary()}`;
		const lou = await simulator.addUser(partner.id, email, 'Member', [], louName);
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [lou, guest.teamsUserId])
		);
		await withoutNotification(stack(), () => simulator.postMessage(chat.id, lou, '<p>Ancien</p>'));

		await askBot(stack(), guest.user, guest.roomId, `chat ${email}`);
		const room = await joinPortalRoom(guest);
		await simulator.postMessage(chat.id, lou, '<p>Récent</p>');
		const shown = await waitForContents(guest, room, 1);

		expect(shown.map(({ content }) => content['body'])).toEqual(['Récent']);
		expect(await countHistoryReads(stack(), chat.id)).toBe(0);
	});

	it('goes on with the history after Teams throttled the read of an image amid it, and posts no message twice', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'emma');
		const lise = await addTeamsUser(stack(), 'Lise');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [lise.id, guest.teamsUserId])
		);
		await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, lise.id, '<p>Premier</p>')
		);
		await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, lise.id, '<p>Photo</p>', [GIF_IMAGE])
		);
		await simulator.scriptFaults('readImage', [{ kind: 'rate_limited', retryAfterSeconds: 1 }]);

		await simulator.postMessage(chat.id, lise.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 4);
		const shown = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(shown.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Premier'],
			['m.text', 'Photo'],
			['m.image', 'image-1.gif'],
			['m.text', 'Maintenant']
		]);
	});

	it('stops the history once the internal user writes in the portal room while the rest of it waits', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'fanny');
		const marc = await addTeamsUser(stack(), 'Marc');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [marc.id, guest.teamsUserId])
		);
		await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, marc.id, '<p>Premier</p>')
		);
		await withoutNotification(stack(), () =>
			simulator.postMessage(chat.id, marc.id, '<p>Photo</p>', [GIF_IMAGE])
		);
		await simulator.scriptFaults('readImage', [{ kind: 'rate_limited', retryAfterSeconds: 4 }]);

		await simulator.postMessage(chat.id, marc.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const answer = await guest.user.matrix.sendText(room.roomId, 'Ma réponse');
		await waitForContents(guest, room, 2);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ eventId, body }) => (eventId === answer ? 'answer' : body))).toEqual([
			FRENCH_OPENING_NOTICE,
			'Premier',
			'answer',
			'Maintenant'
		]);
	});

	it('shows at most the twenty latest messages of the history', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'gaby');
		const nino = await addTeamsUser(stack(), 'Nino');
		const { simulator } = stack();
		const chat = await withoutNotification(stack(), () =>
			simulator.createChat('oneOnOne', [nino.id, guest.teamsUserId])
		);
		const earlier = Array.from({ length: 21 }, (_, index) => `Message ${String(index + 1)}`);
		for (const text of earlier) {
			await withoutNotification(stack(), () =>
				simulator.postMessage(chat.id, nino.id, `<p>${text}</p>`)
			);
		}

		await simulator.postMessage(chat.id, nino.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 21);

		expect(shown.map(({ content }) => content['body'])).toEqual([
			...earlier.slice(1),
			'Maintenant'
		]);
	});
});
