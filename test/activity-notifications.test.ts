import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, inject, it } from 'vitest';

import {
	makeEventPush,
	makeMessagePush,
	makeNewMessage,
	openDirectChat,
	registerWriter,
	type DirectChat
} from './harness/activity-notifications.js';
import type { LogGuard } from './harness/log-guard.js';
import type { TestMatrixUser } from './harness/matrix-user.js';
import { fetchActivityNotificationCount, fetchPushCount } from './harness/metrics.js';
import {
	listLogLines,
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type ReceivedActivityNotification,
	type RunningNotificationService
} from './harness/notification-service.js';
import { PAIRING_ID, pairSession, registerColleague } from './harness/pairing.js';
import { createDatabase, dumpDatabase, refuseConnections } from './harness/postgres.js';
import { postPush, type PushAnswer } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import { isLive, waitForStoppingReadiness } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// What the homeserver reads of an answer to a body that is not a push: a status and nothing more.
const BAD_PUSH: PushAnswer = { status: 400, body: null };
const STUCK_SECONDS = 1;
// Long enough for a test to act while Microsoft holds its answer back, as to read the readiness of a
// service that stops meanwhile or to refuse its database's connections, and within its shutdown's
// deadline, 10 seconds by default.
const ANSWER_DELAY_MS = 5_000;
// Longer than a poll of the send worker, for an activity notification that would go again to show.
const SETTLING_MS = 3_000;
// Short enough for a test to see stored activity notifications purged.
const RETENTION_SECONDS = 1;
// Short enough for a test to see an activity notification dropped, past its first two attempts.
const MAX_AGE_SECONDS = 2;

// What a link to the tab names: the Teams app and its tab in its path, and the chat to open in its
// context.
interface TabLink {
	readonly origin: string;
	readonly pathname: string;
	readonly parameters: readonly string[];
	readonly context: unknown;
}

function readTabLink(webUrl: string): TabLink {
	const url = new URL(webUrl);
	const context = url.searchParams.get('context');
	return {
		origin: url.origin,
		pathname: url.pathname,
		parameters: [...url.searchParams.keys()],
		context: context === null ? null : JSON.parse(context)
	};
}

// What a Teams colleague sees of an activity notification: its preview, the text that the Teams app
// declares for its type, whose parameters it fills, and the chat its link opens; and whom it went
// to.
interface SeenActivityNotification {
	readonly teamsUserId: string;
	readonly activityType: string;
	readonly preview: string;
	readonly parameters: ReceivedActivityNotification['request']['templateParameters'];
	readonly context: unknown;
}

function readActivityNotification({
	teamsUserId,
	request
}: ReceivedActivityNotification): SeenActivityNotification {
	return {
		teamsUserId,
		activityType: request.activityType,
		preview: request.previewText.content,
		parameters: request.templateParameters,
		context: readTabLink(request.topic.webUrl).context
	};
}

// Whom an activity notification goes to, the name it shows, and the chat it opens.
interface ActivityNotificationParts {
	readonly teamsUserId: string;
	readonly senderName: string;
	readonly roomId: string;
}

// What a new message's activity notification shows: Teams writes its sentence, in the language of the
// Teams colleague, and the service gives the name alone (spec #495).
function makeSeenNewMessage({
	teamsUserId,
	senderName,
	roomId
}: ActivityNotificationParts): SeenActivityNotification {
	return {
		teamsUserId,
		activityType: 'newMessage',
		preview: senderName,
		parameters: [{ name: 'sender', value: senderName }],
		context: { subEntityId: roomId }
	};
}

// What an invitation's shows, with the sentence of its own type.
function makeSeenInvitation(parts: ActivityNotificationParts): SeenActivityNotification {
	return { ...makeSeenNewMessage(parts), activityType: 'newInvitation' };
}

// A group of a 1:1's two users and another internal user, who may write in it too, and the name
// the homeserver gives that member.
interface GroupChat {
	readonly roomId: string;
	readonly member: TestMatrixUser;
	readonly memberName: string;
}

// What an encrypting client sends: the homeserver reads no more of it than its type.
function makeEncryptedContent(logGuard: LogGuard): object {
	return {
		algorithm: 'm.megolm.v1.aes-sha2',
		ciphertext: logGuard.makeCanary(),
		device_id: 'BLACKBOX',
		sender_key: 'sender-key',
		session_id: 'session'
	};
}

async function waitForActivityNotifications(
	service: RunningNotificationService,
	count: number
): Promise<ReceivedActivityNotification[]> {
	return waitForValue(async () => {
		const received = await service.simulator.listActivityNotifications();
		return received.length >= count ? received : null;
	}, `${count} activity notifications`);
}

// The activity notifications a paired Teams colleague gets for what waits for them in Twake Chat
// (#193): Matrix clients play the Teams colleague's tab and the internal users who write to them,
// and the simulator receives the activity notifications.
describe('activity notifications', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> =>
		startReadyService(services(), homeserver(), overrides);

	const openChat = (): Promise<DirectChat> => openDirectChat(homeserver(), services().logGuard);

	// A group of the 1:1's two users and another internal user, which all three joined, so that the
	// homeserver applies its rules for a group rather than a 1:1's. It too opens before the pairing.
	const openGroupChat = async ({ colleague, writer }: DirectChat): Promise<GroupChat> => {
		const { writer: member, writerName: memberName } = await registerWriter(
			homeserver(),
			services().logGuard,
			'julie.bernard'
		);
		const roomId = await writer.createRoom([colleague.userId, member.userId]);
		await colleague.joinRoom(roomId);
		await member.joinRoom(roomId);
		return { roomId, member, memberName };
	};

	it("gives a paired Teams colleague one activity notification for an internal user's text in their 1:1, naming the writer without the text, with a link to the tab on the chat; it counts the push and the send, logs ids alone, and keeps neither the text nor the name", async () => {
		const homeTenantId = randomUUID();
		const catalogAppId = randomUUID();
		const tabEntityId = `tab-${randomUUID()}`;
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const service = await startService({
			HOME_TENANT_ID: homeTenantId,
			TEAMS_APP_CATALOG_ID: catalogAppId,
			TEAMS_TAB_ENTITY_ID: tabEntityId,
			DATABASE_URL: databaseUrl
		});
		const { logGuard } = services();
		const chat = await openChat();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		const text = logGuard.makeCanary();

		const eventId = await chat.writer.sendText(chat.roomId, text);

		const received = await waitForActivityNotifications(service, 1);
		expect(received).toEqual([
			{
				tenantId: homeTenantId,
				teamsUserId: chat.teamsUserId,
				request: {
					topic: { source: 'text', value: 'Twake Chat', webUrl: expect.any(String) },
					activityType: 'newMessage',
					previewText: { content: chat.writerName },
					templateParameters: [{ name: 'sender', value: chat.writerName }],
					chainId: expect.any(Number)
				}
			}
		]);
		expect(received.map(({ request }) => readTabLink(request.topic.webUrl))).toEqual([
			{
				origin: 'https://teams.microsoft.com',
				pathname: `/l/entity/${catalogAppId}/${tabEntityId}`,
				parameters: ['context'],
				context: { subEntityId: chat.roomId }
			}
		]);
		// The context is URL-encoded, as spec #188 has it from the prototype's links: a room id holds a
		// colon.
		expect(received.map(({ request }) => request.topic.webUrl)).toEqual([
			expect.stringMatching(/\?context=%7B%22subEntityId%22%3A%22[^"{}:]+%22%7D$/)
		]);
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be counted as sent'
		);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		const ids = {
			eventId,
			roomId: chat.roomId,
			pairingId: expect.stringMatching(PAIRING_ID),
			correlationId: eventId
		};
		expect(listLogLines(service, 'activity notification stored')).toEqual([
			expect.objectContaining(ids)
		]);
		expect(listLogLines(service, 'activity notification sent')).toEqual([
			expect.objectContaining(ids)
		]);
		const dump = await dumpDatabase(databaseUrl);
		const details = [text, chat.writerName, chat.roomId];
		expect(details.filter((detail) => dump.includes(detail))).toEqual([]);
	});

	// Synapse pushes a message of a 1:1 by the rules for its two members, and a group's by the rules
	// for any room; in each, an encrypted message by the rules for its type, m.room.encrypted
	// (Synapse v1.160.0's default push rules, read 2026-12-17).
	it('gives a paired Teams colleague one activity notification for each new message of an internal user, a text, an image or a file, in a 1:1 or a group, encrypted or not', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const { roomId: groupId } = await openGroupChat(chat);
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);

		for (const roomId of [chat.roomId, groupId]) {
			await chat.writer.sendText(roomId, logGuard.makeCanary());
			await chat.writer.sendMessage(roomId, {
				msgtype: 'm.image',
				body: `${logGuard.makeCanary()}.png`,
				url: 'mxc://twake.test/photo'
			});
			await chat.writer.sendMessage(roomId, {
				msgtype: 'm.file',
				body: `${logGuard.makeCanary()}.pdf`,
				url: 'mxc://twake.test/plan'
			});
			await chat.writer.sendState(roomId, 'm.room.encryption', {
				algorithm: 'm.megolm.v1.aes-sha2'
			});
			await chat.writer.sendEvent(roomId, 'm.room.encrypted', makeEncryptedContent(logGuard));
		}

		const received = await waitForActivityNotifications(service, 8);
		const seen = (roomId: string): SeenActivityNotification =>
			makeSeenNewMessage({ teamsUserId: chat.teamsUserId, senderName: chat.writerName, roomId });
		expect(received.map(readActivityNotification)).toEqual([
			...Array.from({ length: 4 }, () => seen(chat.roomId)),
			...Array.from({ length: 4 }, () => seen(groupId))
		]);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(8);
	});

	// Synapse's default rules push no sticker in the clear (Synapse v1.160.0, read 2026-12-17): only
	// a rule of the Teams colleague's own would.
	it('gives one activity notification for the push of a sticker, as for any new message', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const message = makeNewMessage(logGuard);
		const content = { body: message.body, url: 'mxc://twake.test/sticker', info: {} };

		const answer = await postPush(service, makeEventPush(pushkey, message, 'm.sticker', content));

		expect(answer).toEqual({ status: 200, body: { rejected: [] } });
		const received = await waitForActivityNotifications(service, 1);
		expect(received.map(readActivityNotification)).toEqual([
			makeSeenNewMessage({ teamsUserId, senderName: message.senderName, roomId: message.roomId })
		]);
	});

	// Synapse pushes an invitation to its invitee, with its membership and whether the user it goes
	// to is its target (Synapse v1.160.0, read 2026-12-17).
	it('gives a paired Teams colleague one activity notification for each invitation of theirs, to a 1:1 or a group, of the type declared for an invitation, naming the internal user, with a link to the tab on the chat', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session: colleague, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const { writer, writerName } = await registerWriter(homeserver(), logGuard, 'paul.martin');
		await pairSession(service, colleague, teamsUserId, logGuard);

		const directRoomId = await writer.createDirectChat(colleague.userId);
		const groupId = await writer.createRoom([colleague.userId]);

		const received = await waitForActivityNotifications(service, 2);
		expect(received.map(readActivityNotification)).toEqual([
			makeSeenInvitation({ teamsUserId, senderName: writerName, roomId: directRoomId }),
			makeSeenInvitation({ teamsUserId, senderName: writerName, roomId: groupId })
		]);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(2);
	});

	// Synapse pushes another user's invitation only through a rule of the Teams colleague's own, and
	// tells then that they are not its target (Synapse v1.160.0, read 2026-12-17).
	it("gives no activity notification for the push of another user's invitation, and counts it ignored", async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const invite = { membership: 'invite' };
		const push = makeEventPush(pushkey, makeNewMessage(logGuard), 'm.room.member', invite, {
			...invite,
			user_is_target: false
		});

		const answer = await postPush(service, push);

		expect(answer).toEqual({ status: 200, body: { rejected: [] } });
		expect(await fetchPushCount(service.metricsUrl, 'ignored')).toBe(1);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(0);
	});

	// A late activity notification misleads (spec #188).
	it('drops an activity notification Microsoft does not take within its bound after the push, counts it, keeps neither the name nor the room, and sends it no more', async () => {
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const service = await startService({
			DATABASE_URL: databaseUrl,
			ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS: String(MAX_AGE_SECONDS)
		});
		const { logGuard } = services();
		const chat = await openChat();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		await service.simulator.setHealthy(false);

		const eventId = await chat.writer.sendText(chat.roomId, logGuard.makeCanary());

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'dropped')) === 1,
			'the activity notification to be dropped'
		);
		await service.simulator.setHealthy(true);
		expect(listLogLines(service, 'activity notification retried')).toContainEqual(
			expect.objectContaining({
				eventId,
				roomId: chat.roomId,
				correlationId: eventId,
				failure: 'TRANSIENT'
			})
		);
		expect(listLogLines(service, 'activity notification dropped')).toEqual([
			expect.objectContaining({ eventId, pairingId: expect.stringMatching(PAIRING_ID) })
		]);
		const dump = await dumpDatabase(databaseUrl);
		expect([chat.writerName, chat.roomId].filter((detail) => dump.includes(detail))).toEqual([]);
		await sleep(SETTLING_MS);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'sent')).toBe(0);
	});

	// Synapse pushes no event to its own sender, no edit, in the clear or encrypted, since an
	// encrypting client keeps an edit's relation in the clear, no reaction, which Twake Chat's SDK
	// sends in the clear even in an encrypted chat, and no deletion. It pushes a call's invitation,
	// m.call.invite, and the count of unread rooms each time a read receipt changes it, in a badge
	// that names no event (Synapse v1.160.0; Matrix Dart SDK 13.0.0, lib/encryption/encryption.dart;
	// both read 2026-12-17).
	it("gives no activity notification for the Teams colleague's own message, an edit, in the clear or encrypted, a reaction, a deletion, a call or a read receipt, and counts the call ignored and the badge apart", async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		const eventId = await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await waitForActivityNotifications(service, 1);
		const replacement = { rel_type: 'm.replace', event_id: eventId };

		await chat.colleague.sendText(chat.roomId, logGuard.makeCanary());
		const body = logGuard.makeCanary();
		await chat.writer.sendMessage(chat.roomId, {
			msgtype: 'm.text',
			body: `* ${body}`,
			'm.new_content': { msgtype: 'm.text', body },
			'm.relates_to': replacement
		});
		await chat.writer.sendEvent(chat.roomId, 'm.room.encrypted', {
			...makeEncryptedContent(logGuard),
			'm.relates_to': replacement
		});
		await chat.writer.sendReaction(chat.roomId, eventId, '👍');
		await chat.writer.redact(chat.roomId, eventId);
		const callId = await chat.writer.sendEvent(chat.roomId, 'm.call.invite', {
			call_id: randomUUID(),
			party_id: 'BLACKBOX',
			version: '1',
			lifetime: 60_000,
			offer: { type: 'offer', sdp: 'v=0' }
		});
		await waitUntil(
			async () => (await fetchPushCount(service.metricsUrl, 'ignored')) === 1,
			'the call to be counted as ignored'
		);
		// Synapse pushes a user's notifications one at a time, in order (its HTTP pusher, read
		// 2026-12-17): once the call's push is counted, none of the events before it was pushed.
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		// The Teams colleague reads the whole chat in the tab: one unread room less.
		await chat.colleague.sendReadReceipt(chat.roomId, callId);
		await waitUntil(
			async () => (await fetchPushCount(service.metricsUrl, 'badge')) === 1,
			'the badge to be counted'
		);

		expect(await service.simulator.listActivityNotifications()).toHaveLength(1);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		expect(await fetchPushCount(service.metricsUrl, 'ignored')).toBe(1);
	});

	// The homeserver evaluates the Teams colleague's own rules: a rule on a chat's id, which turns its
	// notifications off, comes before the rule of their mentions, and a rule on a chat, which mutes
	// all but those, after it (Synapse v1.160.0's push rules, read 2026-12-17).
	it('gives no activity notification in a chat whose notifications the Teams colleague turned off, and only for a mention of them in a chat set to mentions only, as Twake Chat mutes one', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const group = await openGroupChat(chat);
		await chat.colleague.setRoomPushRuleState(chat.roomId, 'dontNotify');
		await chat.colleague.setRoomPushRuleState(group.roomId, 'mentionsOnly');
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		const mention = (): object => ({
			msgtype: 'm.text',
			body: logGuard.makeCanary(),
			'm.mentions': { user_ids: [chat.colleague.userId] }
		});

		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await chat.writer.sendMessage(chat.roomId, mention());
		await chat.writer.sendText(group.roomId, logGuard.makeCanary());
		await group.member.sendMessage(group.roomId, mention());

		// Synapse pushes a user's notifications one at a time, in order (its HTTP pusher, read
		// 2026-12-17): the other member's mention, pushed last, comes after any other.
		const lastMention = makeSeenNewMessage({
			teamsUserId: chat.teamsUserId,
			senderName: group.memberName,
			roomId: group.roomId
		});
		const received = await waitForValue(async () => {
			const seen = (await service.simulator.listActivityNotifications()).map(
				readActivityNotification
			);
			return seen.some(({ preview }) => preview === lastMention.preview) ? seen : null;
		}, "the activity notification of the other member's mention");
		expect(received).toEqual([lastMention]);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
	});

	it('rejects the pushkey of a push it holds no pairing for, so that the homeserver drops the pusher, sends nothing, and counts it', async () => {
		const service = await startService();
		const { logGuard } = services();
		const pushkey = logGuard.makeCanary();
		const message = makeNewMessage(logGuard);

		const answer = await postPush(service, makeMessagePush(pushkey, message));

		expect(answer).toEqual({ status: 200, body: { rejected: [pushkey] } });
		expect(await fetchPushCount(service.metricsUrl, 'rejected_pushkey')).toBe(1);
		expect(listLogLines(service, 'pushkey rejected')).toEqual([
			expect.objectContaining({ eventId: message.eventId, roomId: message.roomId, pushkeys: 1 })
		]);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);
	});

	// Anyone may call a public push gateway: what one call costs is bounded, whatever it holds.
	it('answers 400 alone to a push of more pushers, a longer id or a longer body than a homeserver sends, and counts it', async () => {
		const service = await startService();
		const { logGuard } = services();
		const message = makeNewMessage(logGuard);
		const pushkey = logGuard.makeCanary();
		const longBody = { ...message, body: 'a'.repeat(128 * 1_024) };

		const answers = [
			await postPush(service, { notification: { devices: Array(101).fill({ pushkey }) } }),
			await postPush(service, {
				notification: { event_id: `$${'a'.repeat(255)}`, devices: [{ pushkey }] }
			}),
			await postPush(service, { notification: { devices: [{ pushkey: 'a'.repeat(513) }] } }),
			await postPush(service, makeMessagePush(pushkey, longBody))
		];

		expect(answers).toEqual([BAD_PUSH, BAD_PUSH, BAD_PUSH, BAD_PUSH]);
		expect(await fetchPushCount(service.metricsUrl, 'bad_request')).toBe(answers.length);
	});

	it('rejects each pushkey of a push it holds no pairing for, and says so in one log line that counts them', async () => {
		const service = await startService();
		const { logGuard } = services();
		const pushkeys = Array.from({ length: 100 }, () => logGuard.makeCanary());
		const { eventId, roomId } = makeNewMessage(logGuard);

		const answer = await postPush(service, {
			notification: {
				event_id: eventId,
				room_id: roomId,
				devices: pushkeys.map((pushkey) => ({ pushkey }))
			}
		});

		expect(answer).toEqual({ status: 200, body: { rejected: pushkeys } });
		expect(await fetchPushCount(service.metricsUrl, 'rejected_pushkey')).toBe(pushkeys.length);
		expect(listLogLines(service, 'pushkey rejected')).toEqual([
			expect.objectContaining({ eventId, roomId, pushkeys: pushkeys.length })
		]);
	});

	it('cuts the name of who wrote where the homeserver bounds one, whatever a push says', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const senderName = `${logGuard.makeCanary()} ${'e'.repeat(300)}`;

		await postPush(service, makeMessagePush(pushkey, { ...makeNewMessage(logGuard), senderName }));

		const [received] = await waitForActivityNotifications(service, 1);
		expect(received?.request.previewText.content).toBe(senderName.slice(0, 256));
	});

	it('answers 400 alone to a body that is not a push, of other fields, not JSON or of another type, and counts it', async () => {
		const service = await startService();
		const { logGuard } = services();
		const pushkey = logGuard.makeCanary();

		const answers = [
			await postPush(service, { notification: { event_id: '$event', devices: [] } }),
			await postPush(service, `{"notification": {"devices": [{"pushkey": "${pushkey}"`),
			await postPush(service, `pushkey=${pushkey}`, 'application/x-www-form-urlencoded')
		];

		expect(answers).toEqual([BAD_PUSH, BAD_PUSH, BAD_PUSH]);
		expect(await fetchPushCount(service.metricsUrl, 'bad_request')).toBe(answers.length);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);
	});

	// The homeserver pushes again what got no answer (#195).
	it('stores a push it gets twice once, gives one activity notification, and answers 200 both times', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const push = makeMessagePush(pushkey, makeNewMessage(logGuard));

		const answers = [await postPush(service, push), await postPush(service, push)];

		expect(answers).toEqual([
			{ status: 200, body: { rejected: [] } },
			{ status: 200, body: { rejected: [] } }
		]);
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be counted as sent'
		);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		expect(await fetchPushCount(service.metricsUrl, 'duplicate')).toBe(1);
		expect(await service.simulator.listActivityNotifications()).toHaveLength(1);
	});

	// Microsoft may take an activity notification whose outcome the service then cannot keep, as when
	// it stops before the commit or the commit fails: the pass ends, and the next one sends it again,
	// in its chain, whose next notification overrides the one before it (#195).
	it("sends again, in its chain, an activity notification Microsoft took whose outcome it could not keep, which leaves the Teams colleague's feed one", async () => {
		const adminUrl = inject('postgresAdminUrl');
		const databaseUrl = await createDatabase(adminUrl);
		const service = await startService({ DATABASE_URL: databaseUrl });
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const message = makeNewMessage(logGuard);
		await service.simulator.setDelay(ANSWER_DELAY_MS);
		await postPush(service, makeMessagePush(pushkey, message));
		// Microsoft took the activity notification, and holds its answer back.
		await waitForActivityNotifications(service, 1);

		const letIn = await refuseConnections(adminUrl, databaseUrl);
		try {
			await waitUntil(
				async () => listLogLines(service, 'activity notification pass failed').length > 0,
				'the pass to fail on keeping the outcome'
			);
		} finally {
			await service.simulator.setDelay(0);
			await letIn();
		}

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be counted as sent'
		);
		await sleep(SETTLING_MS);
		const received = await service.simulator.listActivityNotifications();
		const seen = makeSeenNewMessage({
			teamsUserId,
			senderName: message.senderName,
			roomId: message.roomId
		});
		expect(received.map(readActivityNotification)).toEqual([seen, seen]);
		expect(received[1]).toEqual(received[0]);
		const feed = await service.simulator.listActivityFeed();
		expect(feed.map(readActivityNotification)).toEqual([seen]);
		expect(listLogLines(service, 'activity notification sent')).toEqual([
			expect.objectContaining({ eventId: message.eventId })
		]);
	});

	// A Teams colleague who opens the tab in Teams on the web and in the Teams desktop app holds two
	// sessions, each paired, and the homeserver pushes each event to the pushers of both (#195).
	it('gives a Teams colleague paired from two sessions one activity notification for each event, and counts the other push of each as a duplicate', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const otherSession = await chat.colleague.logInAgain();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		await pairSession(service, otherSession, chat.teamsUserId, logGuard);

		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());

		await waitUntil(
			async () => (await fetchPushCount(service.metricsUrl, 'duplicate')) === 2,
			'the other push of each message to be counted as a duplicate'
		);
		await sleep(SETTLING_MS);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(2);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'sent')).toBe(2);
		const received = await service.simulator.listActivityNotifications();
		const seen = makeSeenNewMessage({
			teamsUserId: chat.teamsUserId,
			senderName: chat.writerName,
			roomId: chat.roomId
		});
		expect(received.map(readActivityNotification)).toEqual([seen, seen]);
	});

	// A service that stops lets the send worker end the activity notification in flight, and leaves
	// the next one stored, for the service to send once it starts again (#195).
	it('sends once, when it starts again, an activity notification it stored and had not sent when it stopped', async () => {
		const { logGuard } = services();
		// One service, which starts again on its database with its settings.
		const settings = {
			DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
			HOME_TENANT_ID: randomUUID(),
			TEAMS_APP_CATALOG_ID: randomUUID(),
			MICROSOFT_CLIENT_ID: randomUUID(),
			MICROSOFT_CLIENT_SECRET: logGuard.makeCanary()
		};
		const stopped = await startService(settings);
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(stopped, session, teamsUserId, logGuard);
		const inFlight = makeNewMessage(logGuard);
		const waiting = makeNewMessage(logGuard);
		await stopped.simulator.setDelay(ANSWER_DELAY_MS);
		await postPush(stopped, makeMessagePush(pushkey, inFlight));
		// Microsoft took the first activity notification, and holds its answer back.
		await waitForActivityNotifications(stopped, 1);
		const answer = await postPush(stopped, makeMessagePush(pushkey, waiting));

		const exitCode = await stopped.process.stop();
		const started = await startService(settings);

		expect([answer, exitCode]).toEqual([{ status: 200, body: { rejected: [] } }, 0]);
		await waitForActivityNotifications(started, 1);
		await sleep(SETTLING_MS);
		const received = await started.simulator.listActivityNotifications();
		expect(received.map(readActivityNotification)).toEqual([
			makeSeenNewMessage({ teamsUserId, senderName: waiting.senderName, roomId: waiting.roomId })
		]);
		expect(listLogLines(stopped, 'activity notification sent')).toEqual([
			expect.objectContaining({ eventId: inFlight.eventId })
		]);
		expect(listLogLines(started, 'activity notification sent')).toEqual([
			expect.objectContaining({ eventId: waiting.eventId })
		]);
	});

	// The homeserver pushes again what got no answer, for up to 24 hours (Synapse v1.160.0, read
	// 2026-12-16), so that a sent activity notification is kept some days after its push. A push
	// repeated after the purge is stored again, and its activity notification, sent again in its
	// chain, takes the place of the first (#195).
	it('purges an activity notification it sent once its retention after the push is over, and a push repeated afterwards still leaves the Teams colleague one', async () => {
		const service = await startService({
			ACTIVITY_NOTIFICATION_RETENTION_SECONDS: String(RETENTION_SECONDS)
		});
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const message = makeNewMessage(logGuard);
		const push = makeMessagePush(pushkey, message);
		await postPush(service, push);
		await waitUntil(
			async () => listLogLines(service, 'activity notifications purged').length > 0,
			'the activity notification to be purged'
		);

		const answer = await postPush(service, push);

		expect(answer).toEqual({ status: 200, body: { rejected: [] } });
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 2,
			'the activity notification to be sent again'
		);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(2);
		const received = await service.simulator.listActivityNotifications();
		const seen = makeSeenNewMessage({
			teamsUserId,
			senderName: message.senderName,
			roomId: message.roomId
		});
		expect(received.map(readActivityNotification)).toEqual([seen, seen]);
		expect(received[1]).toEqual(received[0]);
		const feed = await service.simulator.listActivityFeed();
		expect(feed.map(readActivityNotification)).toEqual([seen]);
		expect(listLogLines(service, 'activity notifications purged')[0]).toEqual(
			expect.objectContaining({ count: 1 })
		);
	});

	// The purge leaves what is still due, however long ago its push came: the activity notification
	// in flight, and the one that waits for it (#195).
	it('keeps an activity notification still due past its retention, and sends it', async () => {
		const service = await startService({
			ACTIVITY_NOTIFICATION_RETENTION_SECONDS: String(RETENTION_SECONDS)
		});
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const inFlight = makeNewMessage(logGuard);
		const waiting = makeNewMessage(logGuard);
		await service.simulator.setDelay(ANSWER_DELAY_MS);
		await postPush(service, makeMessagePush(pushkey, inFlight));
		// Microsoft took the first activity notification, and holds its answer back past the
		// retention, while the second waits for it.
		await waitForActivityNotifications(service, 1);
		await postPush(service, makeMessagePush(pushkey, waiting));
		await service.simulator.setDelay(0);

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 2,
			'both activity notifications to be sent'
		);
		const received = await service.simulator.listActivityNotifications();
		expect(received.map(readActivityNotification)).toEqual([
			makeSeenNewMessage({ teamsUserId, senderName: inFlight.senderName, roomId: inFlight.roomId }),
			makeSeenNewMessage({ teamsUserId, senderName: waiting.senderName, roomId: waiting.roomId })
		]);
	});

	// The homeserver pushes again what got no 2xx answer (Synapse v1.160.0, read 2026-12-17).
	it('answers 503 alone to a push it cannot store while its database is down, counts it failed, and stores it once pushed again', async () => {
		const adminUrl = inject('postgresAdminUrl');
		const databaseUrl = await createDatabase(adminUrl);
		const service = await startService({ DATABASE_URL: databaseUrl });
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		const message = makeNewMessage(logGuard);
		const push = makeMessagePush(pushkey, message);

		const letIn = await refuseConnections(adminUrl, databaseUrl);
		let failed: PushAnswer;
		try {
			failed = await postPush(service, push);
		} finally {
			await letIn();
		}
		const stored = await postPush(service, push);

		expect([failed, stored]).toEqual([
			{ status: 503, body: null },
			{ status: 200, body: { rejected: [] } }
		]);
		expect(await fetchPushCount(service.metricsUrl, 'failed')).toBe(1);
		expect(listLogLines(service, 'push failed')).toEqual([
			expect.objectContaining({ eventId: message.eventId, roomId: message.roomId })
		]);
		await waitForActivityNotifications(service, 1);
	});

	it('is not live while a pass of the send worker runs too long, and is live again once it ends', async () => {
		const service = await startService({ WORKER_STUCK_SECONDS: String(STUCK_SECONDS) });
		const { logGuard } = services();
		const chat = await openChat();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);

		await service.simulator.setDelay(3 * STUCK_SECONDS * 1_000);
		try {
			await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
			await waitUntil(async () => !(await isLive(service.httpUrl)), 'the service not to be live');
		} finally {
			await service.simulator.setDelay(0);
		}

		await waitUntil(() => isLive(service.httpUrl), 'the service to be live again');
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be counted as sent'
		);
	});

	it('is not ready once it stops, while the send worker finishes the activity notification in flight, and ends with exit code 0', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		await service.simulator.setDelay(ANSWER_DELAY_MS);
		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		// Microsoft took the activity notification, and holds its answer back.
		await waitForActivityNotifications(service, 1);

		const stopping = service.process.stop();
		const readiness = await waitForStoppingReadiness(service.httpUrl);

		expect(await stopping).toBe(0);
		expect(readiness).toEqual({ ready: false, failing: ['shutdown'] });
		expect(listLogLines(service, 'activity notification sent')).toHaveLength(1);
	});
});
