import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, linkAccount } from './harness/linking.js';
import { fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	startChat,
	waitForContents
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitForSubscription } from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

// Short enough for a test to see several reconciliations of a link, where the default waits a day.
const RECONCILIATION_SECONDS = 2;

describe('messages whose change notification Graph never sent', () => {
	const stack = useStack({
		internalUsers: ['ana', 'bea', 'cara'],
		env: { RECONCILIATION_SECONDS: String(RECONCILIATION_SECONDS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('reach the portal room once, through the reconciliation that reads the chats changed since the last one, beside a message notified meanwhile', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ana', 'Bruno');

		await stack().simulator.dropNextNotifications(1);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Perdu en route</p>');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bien reçu</p>');
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 2);
		const reads = await countChatListings(stack());
		await waitUntil(
			async () => (await countChatListings(stack())) > reads,
			'a reconciliation once both messages came'
		);
		const later = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(contents.map(({ content }) => content['body']).sort()).toEqual([
			'Bien reçu',
			'Perdu en route'
		]);
		expect(later).toHaveLength(2);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_catch_ups_total', {
				reason: 'reconciliation',
				outcome: 'read'
			})
		).toBeGreaterThan(0);
		expect(
			await fetchMetric(stack().bridge.metricsUrl, 'teams_connect_caught_up_total', {
				outcome: 'relayed'
			})
		).toBeGreaterThan(0);
	});

	it('reach the portal room once when their notification comes after the reconciliation relayed them', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'bea', 'Carla');

		await stack().simulator.holdNextNotifications(1);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>En retard</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const duplicates = await countDuplicateNotifications(stack());
		const deliveries = await stack().simulator.releaseHeldNotifications();
		await waitUntil(
			async () => (await countDuplicateNotifications(stack())) > duplicates,
			'the late notification handled'
		);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(deliveries.map(({ status }) => status)).toEqual([202]);
		expect(contents.map(({ content }) => content['body'])).toEqual(['En retard']);
	});

	it('leave out a message written before the link, even one Teams modified after it', async () => {
		const user = await stack().registerInternalUser('cara');
		const { partner } = stack().teams;
		const teamsUserId = await stack().simulator.addUser(partner.id, user.entry.email, 'Guest');
		const teamsUser = await addTeamsUser(stack(), 'Dora');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, teamsUserId]);
		const earlier = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Avant</p>');
		const roomId = await linkAccount(stack(), user, partner.name);
		const guest = { user, teamsUserId, roomId };
		await waitForSubscription(stack(), teamsUserId);

		await stack().simulator.dropNextNotifications(2);
		await stack().simulator.updateMessage(chat.id, earlier.messageId, '<p>Avant, modifié</p>');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Après</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const reads = await countChatListings(stack());
		await waitUntil(
			async () => (await countChatListings(stack())) > reads,
			'a reconciliation once the later message came'
		);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(contents.map(({ content }) => content['body'])).toEqual(['Après']);
	});
});

async function countDuplicateNotifications(running: Stack): Promise<number> {
	const counted = await fetchMetric(
		running.bridge.metricsUrl,
		'teams_connect_notifications_total',
		{
			outcome: 'duplicate'
		}
	);
	return counted ?? 0;
}

// How many times the bridge listed a link's chats since a date, as only a catch-up does.
async function countChatListings(running: Stack): Promise<number> {
	const reads = await running.simulator.listReads();
	return reads.filter(({ operation }) => operation === 'listChatsSince').length;
}
