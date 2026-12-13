import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens, linkAccount } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import type { RoomMember } from './harness/matrix-user.js';
import { fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	waitForContents,
	waitForInvite
} from './harness/portal-rooms.js';
import type { ChatMessage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import {
	addPartnerGuest,
	waitForLinkCatchUp,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const HISTORY_METRIC = 'teams_connect_history_messages_total';

// A GIF of one pixel, pasted in a Teams message.
const GIF_IMAGE = {
	contentType: 'image/gif',
	bytes: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
};

// The link of the guest account, once its first subscription's catch-up read its chats: what the
// chats held before then reaches Matrix only as their history.
async function linkGuest(stack: Stack, guest: Omit<LinkedGuest, 'roomId'>): Promise<LinkedGuest> {
	const roomId = await linkAccount(stack, guest.user, stack.teams.partner.name);
	await waitForSubscription(stack, guest.teamsUserId);
	await waitForLinkCatchUp(stack, guest.teamsUserId);
	return { ...guest, roomId };
}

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

describe('the history a portal room opens with', () => {
	const stack = useStack({
		internalUsers: ['ada', 'ben', 'cleo', 'dora', 'emma', 'fanny', 'gaby']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("shows a 1:1's earlier messages before the message that opens its portal room, oldest first, each at its Teams time, and lists them once", async () => {
		const unlinked = await addPartnerGuest(stack(), 'ada');
		const hugo = await addTeamsUser(stack(), 'Hugo');
		const chat = await stack().simulator.createChat('oneOnOne', [hugo.id, unlinked.teamsUserId]);
		const earlier = [
			`Premier ${stack().logGuard.makeCanary()}`,
			`Second ${stack().logGuard.makeCanary()}`
		];
		const first = await stack().simulator.postMessage(chat.id, hugo.id, `<p>${earlier[0]}</p>`);
		// What the internal user wrote in Teams waits for #7, and a deleted message stays out.
		await stack().simulator.postMessage(chat.id, unlinked.teamsUserId, '<p>De Ada</p>');
		const removed = await stack().simulator.postMessage(chat.id, hugo.id, '<p>Retiré</p>');
		await stack().simulator.deleteMessage(chat.id, removed.messageId);
		const second = await stack().simulator.postMessage(chat.id, hugo.id, `<p>${earlier[1]}</p>`);
		const guest = await linkGuest(stack(), unlinked);
		const { metricsUrl } = stack().bridge;
		const relayedBefore =
			(await fetchMetric(metricsUrl, HISTORY_METRIC, { outcome: 'relayed' })) ?? 0;

		const opening = `Nouveau ${stack().logGuard.makeCanary()}`;
		await stack().simulator.postMessage(chat.id, hugo.id, `<p>${opening}</p>`);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 3);
		await stack().simulator.postMessage(chat.id, hugo.id, '<p>Ensuite</p>');
		const later = await waitForContents(guest, room, 4);

		expect(shown.map(({ content }) => content['body'])).toEqual([...earlier, opening]);
		const times = await fetchTeamsTimes(stack(), chat.id);
		expect(shown.slice(0, 2).map(({ sentAt }) => sentAt)).toEqual([
			times.get(first.messageId),
			times.get(second.messageId)
		]);
		expect(later.map(({ content }) => content['body'])).toEqual([...earlier, opening, 'Ensuite']);
		expect(await countHistoryReads(stack(), chat.id)).toBe(1);
		expect(await fetchMetric(metricsUrl, HISTORY_METRIC, { outcome: 'relayed' })).toBe(
			relayedBefore + 2
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a group chat's earlier messages each under its writer's ghost, before the message that opens the portal room", async () => {
		const unlinked = await addPartnerGuest(stack(), 'ben');
		const ines = await addTeamsUser(stack(), 'Ines');
		const jules = await addTeamsUser(stack(), 'Jules');
		const chat = await stack().simulator.createChat(
			'group',
			[ines.id, jules.id, unlinked.teamsUserId],
			'Équipe'
		);
		const asked = await stack().simulator.postMessage(chat.id, ines.id, '<p>Une question</p>');
		await stack().simulator.postReply(chat.id, jules.id, [asked.messageId], '<p>La réponse</p>');
		const guest = await linkGuest(stack(), unlinked);

		await stack().simulator.postMessage(chat.id, ines.id, '<p>Merci</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const messages = await waitForValue(async () => {
			const listed = await guest.user.matrix.fetchRoomMessages(invite.roomId);
			return listed.length >= 3 ? listed : null;
		}, 'three messages in the group portal room');
		const members = await guest.user.matrix.fetchMembers(invite.roomId);
		const replies = await guest.user.matrix.fetchMessageContents(
			invite.roomId,
			findGhostId(members, jules.displayName)
		);

		expect(messages.map(({ sender, body }) => [sender, body])).toEqual([
			[findGhostId(members, ines.displayName), 'Une question'],
			[findGhostId(members, jules.displayName), 'La réponse'],
			[findGhostId(members, ines.displayName), 'Merci']
		]);
		expect(replies[0]?.content['m.relates_to']).toEqual({
			'm.in_reply_to': { event_id: messages[0]?.eventId }
		});
	});

	it('holds the message that opens a portal room back while Teams throttles the listing of its history, then shows both in order', async () => {
		const unlinked = await addPartnerGuest(stack(), 'cleo');
		const karl = await addTeamsUser(stack(), 'Karl');
		const chat = await stack().simulator.createChat('oneOnOne', [karl.id, unlinked.teamsUserId]);
		await stack().simulator.postMessage(chat.id, karl.id, '<p>Avant</p>');
		const guest = await linkGuest(stack(), unlinked);
		await stack().simulator.scriptFaults('listRecentMessages', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await stack().simulator.postMessage(chat.id, karl.id, '<p>Maintenant</p>');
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
		const unlinked = await addPartnerGuest(stack(), 'dora');
		const { partner } = stack().teams;
		const email = `lou-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		const louName = `Lou ${stack().logGuard.makeCanary()}`;
		const lou = await stack().simulator.addUser(partner.id, email, 'Member', [], louName);
		const chat = await stack().simulator.createChat('oneOnOne', [lou, unlinked.teamsUserId]);
		await stack().simulator.postMessage(chat.id, lou, '<p>Ancien</p>');
		const guest = await linkGuest(stack(), unlinked);

		await askBot(stack(), guest.user, guest.roomId, `chat ${email}`);
		const room = await joinPortalRoom(guest);
		await stack().simulator.postMessage(chat.id, lou, '<p>Récent</p>');
		const shown = await waitForContents(guest, room, 1);

		expect(shown.map(({ content }) => content['body'])).toEqual(['Récent']);
		expect(await countHistoryReads(stack(), chat.id)).toBe(0);
	});

	it('goes on with the history after Teams throttled the read of an image amid it, and posts no message twice', async () => {
		const unlinked = await addPartnerGuest(stack(), 'emma');
		const lise = await addTeamsUser(stack(), 'Lise');
		const chat = await stack().simulator.createChat('oneOnOne', [lise.id, unlinked.teamsUserId]);
		await stack().simulator.postMessage(chat.id, lise.id, '<p>Premier</p>');
		await stack().simulator.postMessage(chat.id, lise.id, '<p>Photo</p>', [GIF_IMAGE]);
		const guest = await linkGuest(stack(), unlinked);
		await stack().simulator.scriptFaults('readImage', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await stack().simulator.postMessage(chat.id, lise.id, '<p>Maintenant</p>');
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
		const unlinked = await addPartnerGuest(stack(), 'fanny');
		const marc = await addTeamsUser(stack(), 'Marc');
		const chat = await stack().simulator.createChat('oneOnOne', [marc.id, unlinked.teamsUserId]);
		await stack().simulator.postMessage(chat.id, marc.id, '<p>Premier</p>');
		await stack().simulator.postMessage(chat.id, marc.id, '<p>Photo</p>', [GIF_IMAGE]);
		const guest = await linkGuest(stack(), unlinked);
		await stack().simulator.scriptFaults('readImage', [
			{ kind: 'rate_limited', retryAfterSeconds: 4 }
		]);

		await stack().simulator.postMessage(chat.id, marc.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const answer = await guest.user.matrix.sendText(room.roomId, 'Ma réponse');
		await waitForContents(guest, room, 2);
		const messages = await guest.user.matrix.fetchRoomMessages(room.roomId);

		expect(messages.map(({ eventId, body }) => (eventId === answer ? 'answer' : body))).toEqual([
			'Premier',
			'answer',
			'Maintenant'
		]);
	});

	it('shows at most the twenty latest messages of the history', async () => {
		const unlinked = await addPartnerGuest(stack(), 'gaby');
		const nino = await addTeamsUser(stack(), 'Nino');
		const chat = await stack().simulator.createChat('oneOnOne', [nino.id, unlinked.teamsUserId]);
		const earlier = Array.from({ length: 21 }, (_, index) => `Message ${String(index + 1)}`);
		for (const text of earlier) {
			await stack().simulator.postMessage(chat.id, nino.id, `<p>${text}</p>`);
		}
		const guest = await linkGuest(stack(), unlinked);

		await stack().simulator.postMessage(chat.id, nino.id, '<p>Maintenant</p>');
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 21);

		expect(shown.map(({ content }) => content['body'])).toEqual([
			...earlier.slice(1),
			'Maintenant'
		]);
	});
});
