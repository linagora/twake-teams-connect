import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { TestMatrixUser, type Invite, type TimelineMessage } from './harness/matrix-user.js';
import { fetchMetric, fetchNotificationCount } from './harness/metrics.js';
import { dumpDatabase } from './harness/postgres.js';
import type { GraphRead } from './harness/simulator.js';
import { isLive, useStack, type Stack } from './harness/stack.js';
import {
	linkPartnerGuest,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';
import { SERVER_NAME } from './harness/synapse.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Short enough to wait for a stuck pass of the inbox worker.
const STUCK_SECONDS = 1;
// Three of the inbox worker's polls, one second apart.
const THREE_POLLS_MS = 3_000;

// A Teams user without a link, in the home tenant.
interface TeamsUser {
	readonly id: string;
	readonly displayName: string;
}

describe('a 1:1 portal room', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'frank', 'gina', 'hugo', 'iris'],
		env: { WORKER_STUCK_SECONDS: String(STUCK_SECONDS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('opens when a Teams user without a link writes to a linked internal user: their ghost invites them to a direct chat, where the message shows once, as plain text', async () => {
		const alice = await linkGuestWithSubscription(stack(), 'alice');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, alice.teamsUserId]);
		const word = stack().logGuard.makeCanary();

		await stack().simulator.postMessage(
			chat.id,
			grace.id,
			'<p>Bonjour <b>Alice</b>,</p><p>voici la liste :<br>ligne deux</p>' +
				'<ul><li>un</li><li>deux</li></ul><ol><li>premier</li><li>second</li></ol>' +
				`<p>Le lien : <a href="https://example.org/doc">la doc</a> ${word}</p>` +
				'<pre>si (a) {\n  b();\n}</pre>' +
				'<p>Merci <emoji id="1f600_grinningface" alt="😀" title="Grinning face"></emoji></p>'
		);
		const invite = await waitForInvite(alice);
		await alice.user.matrix.joinRoom(invite.roomId);
		const messages = await waitForMessages(alice, invite);

		const ghost = `@teams_${grace.id}:${SERVER_NAME}`;
		expect(invite).toEqual({ roomId: invite.roomId, inviter: ghost, isDirect: true });
		expect(await alice.user.matrix.fetchDisplayName(ghost)).toBe(`${grace.displayName} (Teams)`);
		const members = await alice.user.matrix.fetchMembers(invite.roomId);
		expect(members.map(({ userId, membership }) => ({ userId, membership }))).toEqual(
			expect.arrayContaining([
				{ userId: ghost, membership: 'join' },
				{ userId: alice.user.matrix.userId, membership: 'join' }
			])
		);
		expect(members).toHaveLength(2);
		expect(messages).toEqual([
			{
				eventId: messages[0]?.eventId,
				sender: ghost,
				msgtype: 'm.text',
				body: [
					'Bonjour Alice,',
					'voici la liste :',
					'ligne deux',
					'• un',
					'• deux',
					'1. premier',
					'2. second',
					`Le lien : la doc (https://example.org/doc) ${word}`,
					'si (a) {',
					'  b();',
					'}',
					'Merci 😀'
				].join('\n')
			}
		]);
		const dump = await dumpDatabase(stack().databaseUrl);
		expect(dump).not.toContain(word);
		expect(dump).not.toContain(grace.displayName);
	});

	it('posts nothing more for a notification Graph repeats, or for a system event', async () => {
		const bob = await linkGuestWithSubscription(stack(), 'bob');
		const heidi = await addTeamsUser(stack(), 'Heidi');
		const chat = await stack().simulator.createChat('oneOnOne', [heidi.id, bob.teamsUserId]);
		const posted = await stack().simulator.postMessage(
			chat.id,
			heidi.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const invite = await waitForInvite(bob);
		await bob.user.matrix.joinRoom(invite.roomId);
		await waitForMessages(bob, invite);
		const { metricsUrl } = stack().bridge;
		const duplicates = await fetchNotificationCount(metricsUrl, 'duplicate');
		const systemEvents = await fetchNotificationCount(metricsUrl, 'system_event');

		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		await stack().simulator.postSystemEvent(chat.id, 'chatRenamedEventMessageDetail');
		await waitUntil(
			async () =>
				(await fetchNotificationCount(metricsUrl, 'duplicate')) === duplicates + 1 &&
				(await fetchNotificationCount(metricsUrl, 'system_event')) === systemEvents + 1,
			'the repeated notification and the system event to be handled'
		);

		expect(await bob.user.matrix.fetchMessages(invite.roomId, invite.inviter)).toHaveLength(1);
		expect(await fetchNotificationCount(metricsUrl, 'relayed')).toBeGreaterThanOrEqual(1);
	});

	it("keeps a chat's messages in its one portal room, in the order they were written, under a ghost that already exists", async () => {
		const gina = await linkGuestWithSubscription(stack(), 'gina');
		const kevin = await addTeamsUser(stack(), 'Kevin');
		// As after a restart: the ghost exists, and registering it again answers M_USER_IN_USE.
		const ghost = await TestMatrixUser.registerGhost(
			stack().homeserverUrl,
			stack().appserviceToken,
			`teams_${kevin.id}`
		);
		const chat = await stack().simulator.createChat('oneOnOne', [kevin.id, gina.teamsUserId]);
		const words = [
			stack().logGuard.makeCanary(),
			stack().logGuard.makeCanary(),
			stack().logGuard.makeCanary()
		];

		for (const word of words) {
			await stack().simulator.postMessage(chat.id, kevin.id, `<p>${word}</p>`);
		}
		const invite = await waitForInvite(gina);
		await gina.user.matrix.joinRoom(invite.roomId);
		const messages = await waitForMessages(gina, invite, words.length);

		expect(invite.inviter).toBe(ghost.userId);
		expect(messages.map((message) => message.body)).toEqual(words);
		expect(await gina.user.matrix.fetchDisplayName(ghost.userId)).toBe(
			`${kevin.displayName} (Teams)`
		);
		expect(await gina.user.matrix.fetchInvites()).toEqual([]);
	});

	it('leaves a group chat to a later lot: its messages count as unsupported and open no portal room', async () => {
		const hugo = await linkGuestWithSubscription(stack(), 'hugo');
		const mia = await addTeamsUser(stack(), 'Mia');
		const noah = await addTeamsUser(stack(), 'Noah');
		const { metricsUrl } = stack().bridge;
		const unsupported = await fetchNotificationCount(metricsUrl, 'unsupported');

		const chat = await stack().simulator.createChat('group', [mia.id, noah.id, hugo.teamsUserId]);
		await stack().simulator.postMessage(chat.id, mia.id, `<p>${stack().logGuard.makeCanary()}</p>`);
		await waitUntil(
			async () => (await fetchNotificationCount(metricsUrl, 'unsupported')) === unsupported + 1,
			'the message of the group chat to count as unsupported'
		);

		expect(await hugo.user.matrix.fetchInvites()).toEqual([]);
	});

	it('keeps a 1:1 between two linked internal users off the bridge', async () => {
		const carol = await linkGuestWithSubscription(stack(), 'carol');
		const dave = await linkGuestWithSubscription(stack(), 'dave');
		const { metricsUrl } = stack().bridge;
		const offBridge = await fetchNotificationCount(metricsUrl, 'not_bridged');

		const chat = await stack().simulator.createChat('oneOnOne', [
			carol.teamsUserId,
			dave.teamsUserId
		]);
		await stack().simulator.postMessage(
			chat.id,
			carol.teamsUserId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		// The subscription of each link reports the message.
		await waitUntil(
			async () => (await fetchNotificationCount(metricsUrl, 'not_bridged')) === offBridge + 2,
			'both notifications of the message to stay off the bridge'
		);

		expect(await carol.user.matrix.fetchInvites()).toEqual([]);
		expect(await dave.user.matrix.fetchInvites()).toEqual([]);
	});

	it('reads only the message each notification names, and nothing on a timer', async () => {
		const erin = await linkGuestWithSubscription(stack(), 'erin');
		const ivan = await addTeamsUser(stack(), 'Ivan');
		const chat = await stack().simulator.createChat('oneOnOne', [ivan.id, erin.teamsUserId]);
		const posted = await stack().simulator.postMessage(
			chat.id,
			ivan.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const invite = await waitForInvite(erin);
		await erin.user.matrix.joinRoom(invite.roomId);
		await waitForMessages(erin, invite);

		const reads = await fetchReads(stack(), chat.id);
		await sleep(THREE_POLLS_MS);

		expect(reads).toEqual([
			{ operation: 'readMessage', chatId: chat.id, messageId: chat.messageId },
			{ operation: 'readMessage', chatId: chat.id, messageId: posted.messageId },
			{ operation: 'listMembers', chatId: chat.id, messageId: null }
		]);
		expect(await fetchReads(stack(), chat.id)).toEqual(reads);
	});

	it('is not live while a pass of the inbox worker runs too long, and shows the inbox depth meanwhile', async () => {
		const frank = await linkGuestWithSubscription(stack(), 'frank');
		const judy = await addTeamsUser(stack(), 'Judy');
		const chat = await stack().simulator.createChat('oneOnOne', [judy.id, frank.teamsUserId]);
		const { httpUrl, metricsUrl } = stack().bridge;

		await stack().simulator.setDelay(3 * STUCK_SECONDS * 1_000);
		try {
			await stack().simulator.postMessage(
				chat.id,
				judy.id,
				`<p>${stack().logGuard.makeCanary()}</p>`
			);
			await waitUntil(async () => !(await isLive(httpUrl)), 'the bridge not to be live');
			expect(await fetchMetric(metricsUrl, 'teams_connect_inbox_pending')).toBeGreaterThanOrEqual(
				1
			);
		} finally {
			await stack().simulator.setDelay(0);
		}

		await waitUntil(() => isLive(httpUrl), 'the bridge to be live again');
		const invite = await waitForInvite(frank);
		await frank.user.matrix.joinRoom(invite.roomId);
		await waitForMessages(frank, invite);
		await waitUntil(
			async () => (await fetchMetric(metricsUrl, 'teams_connect_inbox_pending')) === 0,
			'the inbox to be empty'
		);
	});

	it('finds that Synapse answers a transaction id a ghost sends again with the event it already sent', async () => {
		const ghost = await TestMatrixUser.registerGhost(
			stack().homeserverUrl,
			stack().appserviceToken,
			`teams_${randomUUID()}`
		);
		const roomId = await ghost.createRoom([]);
		const transactionId = randomUUID();

		const first = await ghost.sendText(roomId, 'once', transactionId);
		const second = await ghost.sendText(roomId, 'once', transactionId);

		expect(second).toBe(first);
		expect(await ghost.fetchMessages(roomId, ghost.userId)).toHaveLength(1);
	});
});

async function linkGuestWithSubscription(stack: Stack, name: string): Promise<LinkedGuest> {
	const guest = await linkPartnerGuest(stack, name);
	await waitForSubscription(stack, guest.teamsUserId);
	return guest;
}

// The display name is a canary: logs and the database never hold it.
async function addTeamsUser(stack: Stack, name: string): Promise<TeamsUser> {
	const { home } = stack.teams;
	const displayName = `${name} ${stack.logGuard.makeCanary()}`;
	const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@${home.emailDomain}`;
	const id = await stack.simulator.addUser(home.id, email, 'Member', [], displayName);
	return { id, displayName };
}

async function waitForInvite(guest: LinkedGuest): Promise<Invite> {
	return waitForValue(
		async () => (await guest.user.matrix.fetchInvites())[0] ?? null,
		'an invite to a portal room'
	);
}

// The messages of the portal room's ghost, once there are as many as expected.
async function waitForMessages(
	guest: LinkedGuest,
	invite: Invite,
	expected = 1
): Promise<TimelineMessage[]> {
	return waitForValue(async () => {
		const messages = await guest.user.matrix.fetchMessages(invite.roomId, invite.inviter);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) in the portal room`);
}

async function fetchReads(stack: Stack, chatId: string): Promise<GraphRead[]> {
	return (await stack.simulator.listReads()).filter((read) => read.chatId === chatId);
}
