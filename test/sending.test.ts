import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, linkAccount } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { TestMatrixUser, type TimelineNotice } from './harness/matrix-user.js';
import {
	fetchCrossings,
	fetchMessageCount,
	fetchMetric,
	fetchNotificationCount
} from './harness/metrics.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	waitForInvite,
	waitForMessages,
	type TeamsUser
} from './harness/portal-rooms.js';
import { dumpDatabase, fetchSendState, leaveSendInFlight } from './harness/postgres.js';
import type { ChatMessage, CreatedChat } from './harness/simulator.js';
import { isLive, useStack, type Stack } from './harness/stack.js';
import { waitForSubscription, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Long enough for the inbox worker to meet the notification of a send before Teams answers it.
const ANSWER_DELAY_MS = 1_500;
// Short enough to wait for a stuck pass of the send queue.
const STUCK_SECONDS = 1;
// Few enough attempts, one second then two apart, to wait for a send's last.
const RETRY_ATTEMPTS = 3;
const SEND_FAILED = 'Ce message n’a pas pu être envoyé dans Teams.';
const SEND_UNKNOWN =
	'Teams n’a pas confirmé ce message : vérifiez dans Teams s’il est arrivé. La passerelle ne le renvoie pas, pour ne pas le doubler.';
// Graph's limits on posting a chat message are one a second per chat and per user, and 20 a second
// for the app in a tenant; sends keep to about 83 % of each, the level Graph sustains (Throttling
// limits, updated 2026-09-17, read 2026-11-13: feasibility study, §4.10).
const CHAT_AND_LINK_SPACING_MS = 1_200;
const TENANT_SPACING_MS = 60;
// Long enough for a second bridge process to start while a send waits for Teams' answer.
const IN_FLIGHT_DELAY_MS = 5_000;

interface MessageCounts {
	readonly relayed: number;
	readonly sent: number;
	readonly failedSends: number;
}

// A 1:1 portal room the internal user joined, after the Teams user's first message.
interface OpenPortalRoom {
	readonly guest: LinkedGuest;
	readonly teamsUser: TeamsUser;
	readonly chat: CreatedChat;
	readonly firstMessageId: string;
	readonly roomId: string;
	readonly ghostUserId: string;
}

describe('a message an internal user writes in a 1:1 portal room', () => {
	const stack = useStack({
		internalUsers: [
			'alice',
			'bob',
			'carol',
			'dave',
			'erin',
			'frank',
			'gina',
			'hugo',
			'ivan',
			'judy',
			'kate',
			'leo',
			'mia',
			'nina',
			'olga',
			'paul',
			'quinn',
			'rosa',
			'sami'
		],
		env: {
			WORKER_STUCK_SECONDS: String(STUCK_SECONDS),
			TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS)
		}
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("reaches the Teams chat once, as plain text, from the account of the sender's link, and the ghost's messages never go back", async () => {
		const { metricsUrl } = stack().bridge;
		const counts = await fetchMessageCounts(metricsUrl);
		const fromTeams = await fetchCrossings(metricsUrl, 'teams_to_matrix');
		const toTeams = await fetchCrossings(metricsUrl, 'matrix_to_teams');
		const guest = await linkGuestWithSubscription(stack(), 'alice');
		const portal = await openPortalRoom(stack(), guest, 'Grace');
		const word = stack().logGuard.makeCanary();
		const text = `Bonjour <b>Grace</b> & ${word}\nà bientôt`;
		const later = stack().logGuard.makeCanary();

		await guest.user.matrix.sendText(portal.roomId, text);
		await guest.user.matrix.sendText(portal.roomId, later);
		// The bridge sends a chat's messages in order: once the later one is there, the first was handled.
		await waitForTeamsMessages(stack(), portal, 2);

		const createdDateTime = expect.any(String);
		expect(await stack().simulator.listMessages(portal.chat.id)).toEqual([
			{
				id: portal.chat.messageId,
				fromId: null,
				body: expect.anything(),
				images: [],
				quotedMessageIds: [],
				reactions: [],
				isSystemEvent: true,
				createdDateTime
			},
			{
				id: portal.firstMessageId,
				fromId: portal.teamsUser.id,
				body: expect.anything(),
				images: [],
				quotedMessageIds: [],
				reactions: [],
				isSystemEvent: false,
				createdDateTime
			},
			{
				id: expect.any(String),
				fromId: guest.teamsUserId,
				body: { contentType: 'text', content: text },
				images: [],
				quotedMessageIds: [],
				reactions: [],
				isSystemEvent: false,
				createdDateTime
			},
			{
				id: expect.any(String),
				fromId: guest.teamsUserId,
				body: { contentType: 'text', content: later },
				images: [],
				quotedMessageIds: [],
				reactions: [],
				isSystemEvent: false,
				createdDateTime
			}
		]);
		// Teams holds a message before the bridge counts it. The ghost's message, relayed from Teams,
		// was never queued: it would have failed to go back.
		const expected = {
			relayed: counts.relayed + 1,
			sent: counts.sent + 2,
			failedSends: counts.failedSends
		};
		const counted = await waitForValue(async () => {
			const now = await fetchMessageCounts(metricsUrl);
			return now.relayed >= expected.relayed && now.sent >= expected.sent ? now : null;
		}, 'the messages counted');
		expect(counted).toEqual(expected);
		// Each message that crossed has its time measured, from its posting on.
		const crossedFrom = await fetchCrossings(metricsUrl, 'teams_to_matrix');
		const crossedTo = await fetchCrossings(metricsUrl, 'matrix_to_teams');
		expect(crossedFrom.count).toBe(fromTeams.count + 1);
		expect(crossedTo.count).toBe(toTeams.count + 2);
		expect(crossedFrom.seconds - fromTeams.seconds).toBeLessThan(60);
		expect(crossedTo.seconds - toTeams.seconds).toBeGreaterThan(0);
		expect(crossedTo.seconds - toTeams.seconds).toBeLessThan(60);
		expect(await dumpDatabase(stack().databaseUrl)).not.toContain(word);
	});

	it('is not live while a pass of the send queue runs too long, and counts the messages it holds meanwhile', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ivan');
		const portal = await openPortalRoom(stack(), guest, 'Peggy');
		const { httpUrl, metricsUrl } = stack().bridge;
		const fetchDepth = (): Promise<number | null> =>
			fetchMetric(metricsUrl, 'teams_connect_send_queue_pending');

		await stack().simulator.setDelay(3 * STUCK_SECONDS * 1_000);
		try {
			await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
			await waitUntil(async () => !(await isLive(httpUrl)), 'the bridge not to be live');
			// Nothing reached Teams yet, so no notification of it can hold the inbox worker up.
			expect(await listTeamsMessages(stack(), portal)).toEqual([]);
			// A message that comes after the pass got stuck counts too.
			await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
			await waitUntil(async () => (await fetchDepth()) === 2, 'two messages in the send queue');
		} finally {
			await stack().simulator.setDelay(0);
		}

		await waitUntil(() => isLive(httpUrl), 'the bridge to be live again');
		await waitForTeamsMessages(stack(), portal, 2);
		await waitUntil(async () => (await fetchDepth()) === 0, 'the send queue to be empty');
	});

	it("posts nothing in Matrix for the notification of the bridge's own Teams message, even when Teams notifies it before answering the send", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'bob');
		const portal = await openPortalRoom(stack(), guest, 'Heidi');
		const { metricsUrl } = stack().bridge;
		const ownSends = await fetchNotificationCount(metricsUrl, 'own_send');

		// Each Graph call now takes this long to answer, the send's included, whose message the
		// simulator holds and notifies before the delay.
		await stack().simulator.setDelay(ANSWER_DELAY_MS);
		try {
			await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
			await waitForOwnSends(metricsUrl, ownSends + 1);
		} finally {
			await stack().simulator.setDelay(0);
		}
		const sent = await waitForFirstTeamsMessage(stack(), portal);
		await stack().simulator.repeatNotification(portal.chat.id, sent.id);
		await waitForOwnSends(metricsUrl, ownSends + 2);

		expect(await guest.user.matrix.fetchMessages(portal.roomId, portal.ghostUserId)).toHaveLength(
			1
		);
	});

	it('sends nothing for a member of the portal room whose links do not reach the Teams chat', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'carol');
		const portal = await openPortalRoom(stack(), guest, 'Ivan');
		const dave = await linkGuestWithSubscription(stack(), 'dave');
		// The room's creator alone invites (#12): its ghost lets dave in, as a homeserver admin could.
		const ghost = TestMatrixUser.actingAs(
			stack().homeserverUrl,
			stack().appserviceToken,
			portal.ghostUserId
		);
		await ghost.inviteUser(portal.roomId, dave.user.matrix.userId);
		await dave.user.matrix.joinRoom(portal.roomId);
		const word = stack().logGuard.makeCanary();

		await dave.user.matrix.sendText(portal.roomId, word);
		await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack(), portal, 1);

		const messages = await stack().simulator.listMessages(portal.chat.id);
		expect(messages.filter(({ fromId }) => fromId === dave.teamsUserId)).toEqual([]);
		expect(messages.filter(({ body }) => body.content.includes(word))).toEqual([]);
	});

	it("goes through the sender's link whose account is in the Teams chat, when their older link's is not", async () => {
		const user = await stack().registerInternalUser('frank');
		const { home, partner } = stack().teams;
		const memberId = await stack().simulator.addUser(home.id, user.entry.email, 'Member', []);
		await linkAccount(stack(), user, home.name);
		await waitForSubscription(stack(), memberId);
		const guestId = await stack().simulator.addUser(partner.id, user.entry.email, 'Guest', []);
		const roomId = await linkAccount(stack(), user, partner.name);
		await waitForSubscription(stack(), guestId);
		const portal = await openPortalRoom(stack(), { user, teamsUserId: guestId, roomId }, 'Judy');
		const text = stack().logGuard.makeCanary();

		await user.matrix.sendText(portal.roomId, text);
		const sent = await waitForTeamsMessages(stack(), portal, 1);

		expect(sent.map(({ body }) => body.content)).toEqual([text]);
	});

	it('sends an emote after an asterisk, as Matrix clients show one', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'gina');
		const portal = await openPortalRoom(stack(), guest, 'Niaj');
		const emote = stack().logGuard.makeCanary();

		await guest.user.matrix.sendMessage(portal.roomId, { msgtype: 'm.emote', body: emote });
		const sent = await waitForTeamsMessages(stack(), portal, 1);

		expect(sent.map(({ body }) => body.content)).toEqual([`* ${emote}`]);
	});

	it('sends a reply that quotes its message in Teams, without the fallback that quotes it in Matrix, and keeps any other quote', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'hugo');
		const portal = await openPortalRoom(stack(), guest, 'Olivia');
		const { matrix } = guest.user;
		const [first] = await matrix.fetchMessages(portal.roomId, portal.ghostUserId);
		const inReplyTo = { 'm.in_reply_to': { event_id: first?.eventId } };
		const original = stack().logGuard.makeCanary();
		const reply = stack().logGuard.makeCanary();
		const quoted = stack().logGuard.makeCanary();
		const after = stack().logGuard.makeCanary();
		const ownQuote = `> ${quoted}\n${after}`;
		const lookalike = `> <${portal.ghostUserId}> ${stack().logGuard.makeCanary()}\n\nok`;
		// Teams shows the quote of the message a reply names before its text.
		const quote = `<attachment id="${portal.firstMessageId}"></attachment>`;

		// The fallback of the Matrix specification until v1.13: the quoted message after its sender,
		// a blank line of it trimmed to ">", then an empty line before the reply.
		await matrix.sendMessage(portal.roomId, {
			msgtype: 'm.text',
			body: `> <${portal.ghostUserId}> ${original}\n>\n> ${original}\n\n${reply}`,
			'm.relates_to': inReplyTo
		});
		// A client that sends no fallback, whose reply starts with a quote of its own.
		await matrix.sendMessage(portal.roomId, {
			msgtype: 'm.text',
			body: ownQuote,
			'm.relates_to': inReplyTo
		});
		await matrix.sendText(portal.roomId, lookalike);
		const sent = await waitForTeamsMessages(stack(), portal, 3);

		expect(sent.map(({ body, quotedMessageIds }) => ({ body, quotedMessageIds }))).toEqual([
			{
				body: { contentType: 'html', content: `${quote}<p>${reply}</p>` },
				quotedMessageIds: [portal.firstMessageId]
			},
			{
				body: { contentType: 'html', content: `${quote}<p>&gt; ${quoted}<br>${after}</p>` },
				quotedMessageIds: [portal.firstMessageId]
			},
			{ body: { contentType: 'text', content: lookalike }, quotedMessageIds: [] }
		]);
	});

	it("keeps a chat's sends 1.2 seconds apart, under Graph's limit per chat", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'judy');
		const portal = await openPortalRoom(stack(), guest, 'Quentin');

		for (let count = 0; count < 3; count += 1) {
			await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
		}
		const [first, second, third] = await waitForTeamsMessages(stack(), portal, 3);

		expect(computeGapMs(first, second)).toBeGreaterThanOrEqual(CHAT_AND_LINK_SPACING_MS);
		expect(computeGapMs(second, third)).toBeGreaterThanOrEqual(CHAT_AND_LINK_SPACING_MS);
	});

	it("keeps a link's sends 1.2 seconds apart across its chats, under Graph's limit per user", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'kate');
		const portal = await openPortalRoom(stack(), guest, 'Rupert');
		const otherPortal = await openPortalRoom(stack(), guest, 'Sybil');

		await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
		await guest.user.matrix.sendText(otherPortal.roomId, stack().logGuard.makeCanary());
		const [inOne] = await waitForTeamsMessages(stack(), portal, 1);
		const [inOther] = await waitForTeamsMessages(stack(), otherPortal, 1);

		expect(Math.abs(computeGapMs(inOne, inOther))).toBeGreaterThanOrEqual(CHAT_AND_LINK_SPACING_MS);
	});

	it("keeps the sends of a tenant's links 60 milliseconds apart, under Graph's limit for the app in a tenant", async () => {
		const leo = await linkGuestWithSubscription(stack(), 'leo');
		const mia = await linkGuestWithSubscription(stack(), 'mia');
		const leoPortal = await openPortalRoom(stack(), leo, 'Trent');
		const miaPortal = await openPortalRoom(stack(), mia, 'Uma');

		await Promise.all([
			leo.user.matrix.sendText(leoPortal.roomId, stack().logGuard.makeCanary()),
			mia.user.matrix.sendText(miaPortal.roomId, stack().logGuard.makeCanary())
		]);
		const [fromLeo] = await waitForTeamsMessages(stack(), leoPortal, 1);
		const [fromMia] = await waitForTeamsMessages(stack(), miaPortal, 1);

		expect(Math.abs(computeGapMs(fromLeo, fromMia))).toBeGreaterThanOrEqual(TENANT_SPACING_MS);
	});

	it('follows each message with its own correlation id, from each notification or transaction that brought it in to its delivery', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'nina');
		const portal = await openPortalRoom(stack(), guest, 'Victor');
		const { matrix } = guest.user;
		const next = await stack().simulator.postMessage(
			portal.chat.id,
			portal.teamsUser.id,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const text = stack().logGuard.makeCanary();
		const eventId = await matrix.sendText(portal.roomId, text);
		await waitForTeamsMessages(stack(), portal, 1);

		const again = {
			type: 'm.room.message',
			room_id: portal.roomId,
			event_id: eventId,
			sender: matrix.userId,
			content: { msgtype: 'm.text', body: text }
		};
		expect(await stack().putTransaction(randomUUID(), [again])).toBe(200);
		const storedAndHandled = ['inbox item stored', 'notification handled'];
		const first = await waitForLogLines(
			stack(),
			'messageId',
			portal.firstMessageId,
			storedAndHandled
		);
		const second = await waitForLogLines(stack(), 'messageId', next.messageId, storedAndHandled);
		const toTeams = await waitForLogLines(stack(), 'eventId', eventId, [
			'message queued',
			'message already queued',
			'message sent'
		]);

		const firstCorrelation = findOnlyCorrelation(first);
		expect(firstCorrelation).toEqual(expect.any(String));
		expect(findOnlyCorrelation(second)).toEqual(expect.any(String));
		expect(findOnlyCorrelation(second)).not.toBe(firstCorrelation);
		expect(findOnlyCorrelation(toTeams)).toBe(eventId);
		const transactionIds = findHomeserverTransactionIds(stack());
		const queued = toTeams.filter(
			({ msg }) => msg === 'message queued' || msg === 'message already queued'
		);
		expect(queued.map(({ transactionId }) => transactionIds.has(transactionId))).toEqual([
			true,
			true
		]);
	});

	it('sends neither an edit nor a message the homeserver delivers again in another transaction', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'erin');
		const portal = await openPortalRoom(stack(), guest, 'Mallory');
		const { matrix } = guest.user;
		const text = stack().logGuard.makeCanary();
		const edited = stack().logGuard.makeCanary();
		const later = stack().logGuard.makeCanary();
		const eventId = await matrix.sendText(portal.roomId, text);
		await waitForTeamsMessages(stack(), portal, 1);

		await matrix.sendMessage(portal.roomId, {
			msgtype: 'm.text',
			body: `* ${edited}`,
			'm.new_content': { msgtype: 'm.text', body: edited },
			'm.relates_to': { rel_type: 'm.replace', event_id: eventId }
		});
		const again = {
			type: 'm.room.message',
			room_id: portal.roomId,
			event_id: eventId,
			sender: matrix.userId,
			content: { msgtype: 'm.text', body: text }
		};
		expect(await stack().putTransaction(randomUUID(), [again])).toBe(200);
		await matrix.sendText(portal.roomId, later);
		const sent = await waitForTeamsMessages(stack(), portal, 2);

		expect(sent.map(({ body }) => body.content)).toEqual([text, later]);
	});

	it('goes again after the wait Teams asks for when Teams throttles its send, reaches the chat once, and counts the 429 and the retry', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'olga');
		const portal = await openPortalRoom(stack(), guest, 'Rita');
		const { metricsUrl } = stack().bridge;
		const before = await fetchSendRetryCounts(metricsUrl);
		const text = stack().logGuard.makeCanary();
		await stack().simulator.scriptFaults('sendMessage', [
			{ kind: 'rate_limited', retryAfterSeconds: 2 }
		]);

		const eventId = await guest.user.matrix.sendText(portal.roomId, text);
		const lines = await waitForLogLines(stack(), 'eventId', eventId, [
			'send postponed',
			'message sent'
		]);

		const postponed = lines.find(({ msg }) => msg === 'send postponed');
		const sent = lines.find(({ msg }) => msg === 'message sent');
		expect(postponed).toMatchObject({ reason: 'send RATE_LIMITED', attempts: 1, delayMs: 2_000 });
		expect(computeLogGapMs(postponed, sent)).toBeGreaterThanOrEqual(2_000);
		expect((await listTeamsMessages(stack(), portal)).map(({ body }) => body.content)).toEqual([
			text
		]);
		expect(await fetchSendRetryCounts(metricsUrl)).toEqual({
			rateLimited: before.rateLimited + 1,
			retries: before.retries + 1
		});
	});

	it('gets a notice in reply once its last attempt meets a network error before Teams, and stays out of the chat', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'paul');
		const portal = await openPortalRoom(stack(), guest, 'Sam');
		const { metricsUrl } = stack().bridge;
		const failed = await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'failed');
		const unsent = Array.from({ length: RETRY_ATTEMPTS }, () => ({ kind: 'unsent' }) as const);
		await stack().simulator.scriptFaults('sendMessage', unsent);

		const eventId = await guest.user.matrix.sendText(portal.roomId, stack().logGuard.makeCanary());
		const notice = await waitForNotice(stack(), portal, eventId);
		const lines = await waitForLogLines(stack(), 'eventId', eventId, ['message not sent']);

		expect(notice.body).toBe(SEND_FAILED);
		expect(lines.filter(({ msg }) => msg === 'send postponed')).toHaveLength(RETRY_ATTEMPTS - 1);
		expect(lines.find(({ msg }) => msg === 'message not sent')).toMatchObject({
			reason: 'send TRANSIENT',
			attempts: RETRY_ATTEMPTS
		});
		expect(await listTeamsMessages(stack(), portal)).toEqual([]);
		expect(await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'failed')).toBe(failed + 1);
	});

	it('gets a notice in reply that it may have reached Teams when Teams acts on its send but the answer is lost, and is not sent again', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'quinn');
		const portal = await openPortalRoom(stack(), guest, 'Tina');
		const { metricsUrl } = stack().bridge;
		const unknown = await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'unknown');
		const first = stack().logGuard.makeCanary();
		const later = stack().logGuard.makeCanary();
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'unanswered' }]);

		const eventId = await guest.user.matrix.sendText(portal.roomId, first);
		const notice = await waitForNotice(stack(), portal, eventId);
		// The chat's next message goes once the first one ended.
		await guest.user.matrix.sendText(portal.roomId, later);
		const sent = await waitForTeamsMessages(stack(), portal, 2);

		expect(notice.body).toBe(SEND_UNKNOWN);
		expect(sent.map(({ body }) => body.content)).toEqual([first, later]);
		expect(await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'unknown')).toBe(unknown + 1);
	});

	it('gets a notice in reply that it may have reached Teams when a bridge process starts with its send left in flight, and is not sent again', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'rosa');
		const portal = await openPortalRoom(stack(), guest, 'Uma');
		const text = stack().logGuard.makeCanary();
		const eventId = await guest.user.matrix.sendText(portal.roomId, text);
		// The entry is recorded sent before it is put back in flight.
		await waitForLogLines(stack(), 'eventId', eventId, ['message sent']);

		await leaveSendInFlight(stack().databaseUrl, eventId);
		// A second process on the same database while the first runs, as when a pod replaces one
		// that drains: the starting process settles the entry, once.
		const started = await stack().startExtraBridge({});
		const notice = await waitForNotice(stack(), portal, eventId);
		const settled = parseLogLines(started.process).filter(
			(line) => line['eventId'] === eventId && line['msg'] === 'message not sent'
		);
		const unknown = await fetchMessageCount(started.metricsUrl, 'matrix_to_teams', 'unknown');
		expect(await started.process.stop()).toBe(0);

		expect(notice.body).toBe(SEND_UNKNOWN);
		expect(settled).toEqual([
			expect.objectContaining({ outcome: 'unknown', reason: 'sending at startup' })
		]);
		expect(unknown).toBe(1);
		// The starting process plays Teams in its own memory, where a send would not show: its logs
		// tell that it made none.
		expect(
			parseLogLines(started.process).filter(
				(line) => line['eventId'] === eventId && line['msg'] === 'message sent'
			)
		).toEqual([]);
	});

	it('is left to the process that has it in flight when another bridge process starts, and ends sent, without a notice', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'sami');
		const portal = await openPortalRoom(stack(), guest, 'Vera');
		const { databaseUrl } = stack();

		// Each answer of Teams comes late, so that the first process holds the send queue's lock
		// while the second one starts.
		await stack().simulator.setDelay(IN_FLIGHT_DELAY_MS);
		try {
			const eventId = await guest.user.matrix.sendText(
				portal.roomId,
				stack().logGuard.makeCanary()
			);
			await waitUntil(
				async () => (await fetchSendState(databaseUrl, eventId)) === 'sending',
				'the send to be in flight'
			);
			const started = await stack().startExtraBridge({});
			await waitUntil(
				async () => parseLogLines(started.process).some((line) => line['msg'] === 'bridge started'),
				'the second process to start its workers'
			);
			const settled = parseLogLines(started.process).filter(
				(line) => line['eventId'] === eventId && line['msg'] === 'message not sent'
			);
			expect(await started.process.stop()).toBe(0);

			expect(settled).toEqual([]);
			expect(await fetchSendState(databaseUrl, eventId)).toBe('sent');
			expect(
				(await guest.user.matrix.fetchNotices(portal.roomId, stack().botUserId)).filter(
					({ inReplyTo }) => inReplyTo === eventId
				)
			).toEqual([]);
		} finally {
			await stack().simulator.setDelay(0);
		}
	});
});

// The bridge bot's one notice in the portal room that answers the event.
async function waitForNotice(
	stack: Stack,
	portal: OpenPortalRoom,
	eventId: string
): Promise<TimelineNotice> {
	const notices = await waitForValue(async () => {
		const posted = await portal.guest.user.matrix.fetchNotices(portal.roomId, stack.botUserId);
		const answers = posted.filter(({ inReplyTo }) => inReplyTo === eventId);
		return answers.length > 0 ? answers : null;
	}, 'the bridge bot’s notice in reply to the message');
	expect(notices).toHaveLength(1);
	const [notice] = notices;
	if (notice === undefined) throw new Error('No notice answers the message');
	return notice;
}

// The time between two log lines of the bridge, as pino stamped them.
function computeLogGapMs(earlier: LogLine | undefined, later: LogLine | undefined): number {
	const time = (line: LogLine | undefined): number =>
		typeof line?.['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
	return time(later) - time(earlier);
}

async function fetchSendRetryCounts(
	metricsUrl: string
): Promise<{ readonly rateLimited: number; readonly retries: number }> {
	const labels = { operation: 'sendMessage' };
	return {
		rateLimited:
			(await fetchMetric(metricsUrl, 'teams_connect_teams_rate_limited_total', labels)) ?? 0,
		retries: (await fetchMetric(metricsUrl, 'teams_connect_teams_retries_total', labels)) ?? 0
	};
}

// The bridge's log lines that name the message by this id, once the expected ones are among them.
async function waitForLogLines(
	stack: Stack,
	key: 'messageId' | 'eventId',
	value: string,
	expected: readonly string[]
): Promise<LogLine[]> {
	return waitForValue(
		async () => {
			const lines = parseLogLines(stack.bridge.process).filter((line) => line[key] === value);
			const messages = new Set(lines.map((line) => line['msg']));
			return expected.every((message) => messages.has(message)) ? lines : null;
		},
		`the log lines ${expected.join(', ')}`
	);
}

// The correlation id every line carries, or null when they do not all carry the same.
function findOnlyCorrelation(lines: readonly LogLine[]): unknown {
	const correlations = new Set(lines.map((line) => line['correlationId']));
	return correlations.size === 1 ? [...correlations][0] : null;
}

// The ids of the homeserver transactions the bridge logged.
function findHomeserverTransactionIds(stack: Stack): Set<unknown> {
	const lines = parseLogLines(stack.bridge.process).filter(
		({ msg }) => msg === 'homeserver transaction'
	);
	return new Set(lines.map(({ transactionId }) => transactionId));
}

// The time between two messages Teams created, as the simulator stamped them.
function computeGapMs(earlier: ChatMessage | undefined, later: ChatMessage | undefined): number {
	if (earlier === undefined || later === undefined) throw new Error('A message is missing');
	return Date.parse(later.createdDateTime) - Date.parse(earlier.createdDateTime);
}

async function fetchMessageCounts(metricsUrl: string): Promise<MessageCounts> {
	return {
		relayed: await fetchMessageCount(metricsUrl, 'teams_to_matrix', 'relayed'),
		sent: await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'sent'),
		failedSends: await fetchMessageCount(metricsUrl, 'matrix_to_teams', 'failed')
	};
}

async function waitForOwnSends(metricsUrl: string, expected: number): Promise<void> {
	await waitUntil(
		async () => (await fetchNotificationCount(metricsUrl, 'own_send')) === expected,
		`${expected} notification(s) of the bridge's own sends`
	);
}

// A Teams user writes to the linked internal user, who joins the portal room their ghost opens.
async function openPortalRoom(
	stack: Stack,
	guest: LinkedGuest,
	teamsUserName: string
): Promise<OpenPortalRoom> {
	const teamsUser = await addTeamsUser(stack, teamsUserName);
	const chat = await stack.simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
	const posted = await stack.simulator.postMessage(
		chat.id,
		teamsUser.id,
		`<p>${stack.logGuard.makeCanary()}</p>`
	);
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	await waitForMessages(guest, invite);
	return {
		guest,
		teamsUser,
		chat,
		firstMessageId: posted.messageId,
		roomId: invite.roomId,
		ghostUserId: invite.inviter
	};
}

// The messages the linked internal user's account wrote in the Teams chat.
async function listTeamsMessages(stack: Stack, portal: OpenPortalRoom): Promise<ChatMessage[]> {
	const messages = await stack.simulator.listMessages(portal.chat.id);
	return messages.filter(({ fromId }) => fromId === portal.guest.teamsUserId);
}

async function waitForTeamsMessages(
	stack: Stack,
	portal: OpenPortalRoom,
	expected: number
): Promise<ChatMessage[]> {
	return waitForValue(async () => {
		const sent = await listTeamsMessages(stack, portal);
		return sent.length >= expected ? sent : null;
	}, `${expected} message(s) of the internal user in the Teams chat`);
}

async function waitForFirstTeamsMessage(
	stack: Stack,
	portal: OpenPortalRoom
): Promise<ChatMessage> {
	return waitForValue(
		async () => (await listTeamsMessages(stack, portal))[0] ?? null,
		'a message of the internal user in the Teams chat'
	);
}
