import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, linkAccount } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { waitForLogLine } from './harness/log-lines.js';
import { fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForRedacted
} from './harness/portal-rooms.js';
import { ageChatIds, ageSubscriptionRenewal, skipRoomChanges } from './harness/postgres.js';
import { useStack, type Stack } from './harness/stack.js';
import { linkPartnerGuest, waitForSubscription } from './harness/subscriptions.js';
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
		// The room opens first: the history it opens with would show a message notified later.
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.dropNextNotifications(1);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Perdu en route</p>');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bien reçu</p>');
		const contents = await waitForContents(guest, room, 3);
		const reads = await countChatListings(stack());
		await waitUntil(
			async () => (await countChatListings(stack())) > reads,
			'a reconciliation once both messages came'
		);
		const later = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(contents.map(({ content }) => content['body']).sort()).toEqual([
			'Bien reçu',
			'Bonjour',
			'Perdu en route'
		]);
		expect(later).toHaveLength(3);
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

	it('leave out a message written before the link that the history of its room does not show, even one Teams modified after it', async () => {
		const user = await stack().registerInternalUser('cara');
		const { partner } = stack().teams;
		const teamsUserId = await stack().simulator.addUser(partner.id, user.entry.email, 'Guest');
		const teamsUser = await addTeamsUser(stack(), 'Dora');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, teamsUserId]);
		// The history a room opens with goes back thirty days.
		const longAgo = new Date(Date.now() - 40 * DAY_MS);
		const older = await stack().simulator.postMessageAt(
			chat.id,
			teamsUser.id,
			'<p>Il y a longtemps</p>',
			longAgo
		);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Avant</p>');
		const roomId = await linkAccount(stack(), user, partner.name);
		const guest = { user, teamsUserId, roomId };
		await waitForSubscription(stack(), teamsUserId);
		// The link's read opens the chat's portal room with its history (#38).
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.dropNextNotifications(2);
		await stack().simulator.editMessage(chat.id, older.messageId, '<p>Toujours là</p>');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Après</p>');
		const contents = await waitForContents(guest, room, 2);
		await waitForChatReads(stack(), chat.id, 2);
		const later = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		const stored = parseLogLines(stack().bridge.process).filter(
			(line) => line['msg'] === 'inbox item stored' && line['messageId'] === older.messageId
		);

		expect(contents.map(({ content }) => content['body'])).toEqual(['Avant', 'Après']);
		expect(later).toHaveLength(2);
		expect(stored).toEqual([]);
	});
});

describe('an edit and a deletion whose change notification Graph never sent', () => {
	const stack = useStack({
		internalUsers: ['gina', 'hugo', 'iris'],
		env: { RECONCILIATION_SECONDS: String(RECONCILIATION_SECONDS) }
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('reach the portal room of a chat without a newer message, each once', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gina', 'Irma');
		const { simulator } = stack();
		const edited = await simulator.postMessage(chat.id, teamsUser.id, '<p>À corriger</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const deleted = await simulator.postMessage(chat.id, teamsUser.id, '<p>À retirer</p>');
		const shown = await waitForContents(guest, room, 2);
		// The catch-up reads the chats whose last message came after its cursor: this one's did not.
		await waitForCatchUps(stack(), 2);

		await simulator.dropNextNotifications(2);
		await simulator.editMessage(chat.id, edited.messageId, '<p>Corrigé</p>');
		await simulator.deleteMessage(chat.id, deleted.messageId);
		const redacted = await waitForRedacted(guest, room, 1);
		const contents = await waitForContents(guest, room, 3);
		await waitForChatReads(stack(), chat.id, 2);
		const later = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		const lines = parseLogLines(stack().bridge.process);
		const { linkId } = lines.find((line) => line['messageId'] === deleted.messageId) ?? {};
		const roomReads = lines.filter(
			(line) => line['msg'] === 'portal rooms read' && line['linkId'] === linkId
		);

		expect(sumField(roomReads, 'deleted')).toBe(1);
		expect(sumField(roomReads, 'changes')).toBe(2);
		expect(redacted.map(({ eventId }) => eventId)).toEqual([shown[1]?.eventId]);
		expect(contents[2]?.content).toMatchObject({
			'm.new_content': { body: 'Corrigé' },
			'm.relates_to': { rel_type: 'm.replace', event_id: shown[0]?.eventId }
		});
		expect(later).toHaveLength(3);
	});

	it('reach the portal room the day after one when Teams failed to list the messages of its chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'iris', 'Karl');
		const { simulator } = stack();
		const posted = await simulator.postMessage(chat.id, teamsUser.id, '<p>À retirer</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		await waitForCatchUps(stack(), 2);

		await simulator.dropNextNotifications(1);
		await simulator.scriptFaults('listMessagesModified', [{ kind: 'unsent' }]);
		await simulator.deleteMessage(chat.id, posted.messageId);
		const redacted = await waitForRedacted(guest, room, 1);

		expect(redacted.map(({ eventId }) => eventId)).toEqual([shown?.eventId]);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'portal room left unread'
			)
		).toHaveLength(1);
	});

	it('reach the portal room for the messages of the history it opened with', async () => {
		const user = await stack().registerInternalUser('hugo');
		const { partner } = stack().teams;
		const { simulator } = stack();
		const teamsUserId = await simulator.addUser(partner.id, user.entry.email, 'Guest');
		const teamsUser = await addTeamsUser(stack(), 'Jade');
		const chat = await simulator.createChat('oneOnOne', [teamsUser.id, teamsUserId]);
		const edited = await simulator.postMessage(chat.id, teamsUser.id, '<p>À corriger</p>');
		const deleted = await simulator.postMessage(chat.id, teamsUser.id, '<p>À retirer</p>');
		const roomId = await linkAccount(stack(), user, partner.name);
		const guest = { user, teamsUserId, roomId };
		await waitForSubscription(stack(), teamsUserId);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 2);

		await simulator.dropNextNotifications(2);
		await simulator.editMessage(chat.id, edited.messageId, '<p>Corrigé</p>');
		await simulator.deleteMessage(chat.id, deleted.messageId);
		const redacted = await waitForRedacted(guest, room, 1);
		const contents = await waitForContents(guest, room, 3);

		expect(redacted.map(({ eventId }) => eventId)).toEqual([shown[1]?.eventId]);
		expect(contents[2]?.content).toMatchObject({
			'm.new_content': { body: 'Corrigé' },
			'm.relates_to': { rel_type: 'm.replace', event_id: shown[0]?.eventId }
		});
	});
});

// A retention rule erases a chat's oldest messages first, and no Microsoft page says whether Graph tells
// of it (#574).
describe('the oldest message of a portal room, once it has been there a day', () => {
	const stack = useStack({
		internalUsers: ['lena', 'marius', 'noe'],
		env: { RECONCILIATION_SECONDS: String(RECONCILIATION_SECONDS) }
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('is named in the log when Teams empties the chat without a word, and stays in the room', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'lena', 'Olga');
		const { simulator } = stack();
		const erased = await simulator.postMessage(chat.id, teamsUser.id, '<p>Effacé</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		// The system event of the chat's creation goes too: Teams then lists the chat without a last message.
		const messages = await simulator.listMessages(chat.id);
		await simulator.dropNextNotifications(messages.length);
		for (const { id } of messages) await simulator.eraseMessage(chat.id, id);
		await ageChatIds(stack().databaseUrl, chat.id, 2);
		const named = await waitForLogLine(stack(), erased.messageId, NOT_SERVED);
		await waitForChatReads(stack(), chat.id, 1);

		expect(named).toMatchObject({ roomId: room.roomId, answer: 'NOT_FOUND' });
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toEqual([]);
		expect(await sumRoomReads(stack(), erased.messageId, 'oldestGone')).toBeGreaterThan(0);
	});

	it('is named in the log when Teams serves it as deleted, though it listed no deletion', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'marius', 'Petra');
		const { simulator } = stack();
		const deleted = await simulator.postMessage(chat.id, teamsUser.id, '<p>Supprimé</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		// The catch-up reads the chats whose last message came after its cursor: this one's did not.
		await waitForCatchUps(stack(), 2);

		await simulator.dropNextNotifications(1);
		await skipRoomChanges(stack().databaseUrl, chat.id, 2 * RECONCILIATION_SECONDS);
		await simulator.deleteMessage(chat.id, deleted.messageId);
		await ageChatIds(stack().databaseUrl, chat.id, 2);
		const named = await waitForLogLine(stack(), deleted.messageId, NOT_SERVED);

		expect(named).toMatchObject({ roomId: room.roomId, answer: 'deleted' });
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toEqual([]);
	});

	it('is read again at each reading while Teams serves it, in a busy chat too, and no message that came later', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'noe', 'Quentin');
		const { simulator } = stack();
		const oldest = await simulator.postMessage(chat.id, teamsUser.id, '<p>Premier</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const later = await simulator.postMessage(chat.id, teamsUser.id, '<p>Second</p>');
		await waitForContents(guest, room, 2);
		// A message to come makes each reconciliation find a newer one: its catch-up then reads what changed
		// in the chat, which leaves the room's own reading nothing but the oldest message.
		await simulator.dropNextNotifications(1);
		const toCome = new Date(Date.now() + DAY_MS);
		await simulator.postMessageAt(chat.id, teamsUser.id, '<p>À venir</p>', toCome);
		await waitForChatReads(stack(), chat.id, 3);
		const readsOnFirstDay = await countMessageReads(stack(), oldest.messageId);

		await ageChatIds(stack().databaseUrl, chat.id, 2);
		await waitUntil(
			async () => (await countMessageReads(stack(), oldest.messageId)) >= readsOnFirstDay + 2,
			'two more reads of the oldest message'
		);

		// The read that its notification asked for.
		expect(readsOnFirstDay).toBe(1);
		expect(await countMessageReads(stack(), later.messageId)).toBe(1);
		expect(await sumRoomReads(stack(), oldest.messageId, 'oldestRead')).toBeGreaterThan(0);
		expect(await sumRoomReads(stack(), oldest.messageId, 'oldestGone')).toBe(0);
	});
});

describe('messages Graph could not notify while the bridge had no subscription, or was stopped', () => {
	const stack = useStack({ internalUsers: ['cleo', 'dina', 'emma'] });
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('reach the portal room through a catch-up once the subscription Graph removed is created again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cleo', 'Dario');
		const removed = await waitForSubscription(stack(), guest.teamsUserId);
		const resubscriptionReads = await countCatchUps(stack(), 'resubscription');

		await stack().simulator.dropNextNotifications(1);
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Perdu</p>');
		await stack().simulator.sendLifecycleEvent(removed.id, 'subscriptionRemoved');
		await waitForSubscription(stack(), guest.teamsUserId, removed.id);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		await waitForCatchUp(stack(), 'resubscription', resubscriptionReads);

		expect(posted.deliveries).toEqual([]);
		expect(contents.map(({ content }) => content['body'])).toEqual(['Perdu']);
		expect(await countCatchUps(stack(), 'resubscription')).toBe(resubscriptionReads + 1);
	});

	it('reach the portal room through the catch-up that follows the first subscription of a link, when they came before it', async () => {
		const linkingReads = await countCatchUps(stack(), 'linking');
		// Graph throttles the first creation for five seconds, so that the message comes after the
		// time of linking and before the link's first subscription.
		await stack().simulator.scriptFaults('createSubscription', [
			{ kind: 'rate_limited', retryAfterSeconds: 5 }
		]);
		const guest = await linkPartnerGuest(stack(), 'dina');
		const teamsUser = await addTeamsUser(stack(), 'Elio');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);

		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Trop tôt</p>');
		await waitForSubscription(stack(), guest.teamsUserId);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		await waitForCatchUp(stack(), 'linking', linkingReads);

		expect(posted.deliveries).toEqual([]);
		expect(contents.map(({ content }) => content['body'])).toEqual(['Trop tôt']);
	});

	it('reach the portal room through the catch-up a starting bridge asks for when the subscription went unrenewed for more than four hours', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'emma', 'Fanny');
		const restartReads = await countCatchUps(stack(), 'restart');

		await stack().simulator.dropNextNotifications(1);
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Arrêt</p>');
		// Second processes on the same database start as after a short stop, then a long one, and
		// leave the read to the first, which plays Teams.
		const shortStop = await startSecondProcess(stack());
		await ageSubscriptionRenewal(stack().databaseUrl, guest.teamsUserId, 5);
		const longStop = await startSecondProcess(stack());
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		await waitForCatchUp(stack(), 'restart', restartReads);
		// One read per request: a second one would come within a poll.
		await sleep(2 * POLL_MS);

		expect(shortStop.requests).toEqual([]);
		expect(longStop.requests).toEqual([expect.objectContaining({ reason: 'restart' })]);
		expect(posted.deliveries).toEqual([]);
		expect(contents.map(({ content }) => content['body'])).toEqual(['Arrêt']);
		expect(await countCatchUps(stack(), 'restart')).toBe(restartReads + 1);
	});
});

const DAY_MS = 24 * 60 * 60_000;
// The catch-up worker's poll.
const POLL_MS = 1_000;

// What the log says of the oldest message of a portal room that Teams serves no more, or as deleted.
const NOT_SERVED = 'oldest message of a portal room not served';

// The field summed over the readings of portal rooms by the link that a line of the message names.
async function sumRoomReads(running: Stack, messageId: string, field: string): Promise<number> {
	const lines = parseLogLines(running.bridge.process);
	const { linkId } = lines.find((line) => line['messageId'] === messageId) ?? {};
	const reads = lines.filter(
		(line) => line['msg'] === 'portal rooms read' && line['linkId'] === linkId
	);
	return sumField(reads, field);
}

// How many times the bridge read the message by its id.
async function countMessageReads(running: Stack, messageId: string): Promise<number> {
	const reads = await running.simulator.listReads();
	return reads.filter((read) => read.operation === 'readMessage' && read.messageId === messageId)
		.length;
}

// Waits for as many more reconciliations, of any link.
async function waitForCatchUps(running: Stack, count: number): Promise<void> {
	const before = await countCatchUps(running, 'reconciliation');
	await waitUntil(
		async () => (await countCatchUps(running, 'reconciliation')) >= before + count,
		`${count} more reconciliations`
	);
}

// Waits for as many more reads of what changed in the chat, as only a catch-up does.
async function waitForChatReads(running: Stack, chatId: string, count: number): Promise<void> {
	const countReads = async (): Promise<number> =>
		(await running.simulator.listReads()).filter(
			(read) => read.operation === 'listMessagesModified' && read.chatId === chatId
		).length;
	const before = await countReads();
	await waitUntil(
		async () => (await countReads()) >= before + count,
		`${count} more reads of what changed in the chat`
	);
}

// A second bridge process on the stack's database, stopped once it started its workers, with the
// catch-ups its start asked for.
async function startSecondProcess(running: Stack): Promise<{ readonly requests: LogLine[] }> {
	const started = await running.startExtraBridge({});
	await waitUntil(
		async () => parseLogLines(started.process).some((line) => line['msg'] === 'bridge started'),
		'the second process to start its workers'
	);
	expect(await started.process.stop()).toBe(0);
	const requests = parseLogLines(started.process).filter(
		(line) => line['msg'] === 'catch-up requested'
	);
	return { requests };
}

// The catch-ups the first bridge process read for the reason.
async function countCatchUps(running: Stack, reason: string): Promise<number> {
	const counted = await fetchMetric(running.bridge.metricsUrl, 'teams_connect_catch_ups_total', {
		reason,
		outcome: 'read'
	});
	return counted ?? 0;
}

// Its message reaches the portal room as soon as the read stored it, before the read ends and
// counts.
async function waitForCatchUp(running: Stack, reason: string, readsBefore: number): Promise<void> {
	await waitUntil(
		async () => (await countCatchUps(running, reason)) > readsBefore,
		`a catch-up read for ${reason}`
	);
}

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

// The sum of a count that some of the bridge's log lines give.
function sumField(lines: readonly LogLine[], field: string): number {
	return lines.reduce((sum, line) => sum + Number(line[field]), 0);
}

// How many times the bridge listed a link's chats since a date, as only a catch-up does.
async function countChatListings(running: Stack): Promise<number> {
	const reads = await running.simulator.listReads();
	return reads.filter(({ operation }) => operation === 'listChatsSince').length;
}
