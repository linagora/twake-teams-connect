import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { parseLogLines, type LogLine } from './harness/log-guard.js';
import type { TimelineContent, TimelineNotice } from './harness/matrix-user.js';
import { fetchMessageCount, fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	waitForInvite,
	type TeamsUser
} from './harness/portal-rooms.js';
import type { CreatedChat } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// A PNG of one transparent pixel, and a GIF of one.
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
	'base64'
);
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const ONE_IMAGE_NOT_SHOWN =
	'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.';
// Few enough attempts for a read Teams keeps throttling to reach its last within a test.
const RETRY_ATTEMPTS = 2;

// A 1:1 between a linked internal user and a Teams user without a link, before either wrote.
interface StartedChat {
	readonly guest: LinkedGuest;
	readonly teamsUser: TeamsUser;
	readonly chat: CreatedChat;
}

// The portal room the internal user joined, and the ghost that invited them.
interface JoinedRoom {
	readonly roomId: string;
	readonly ghostUserId: string;
}

describe('images a Teams user pastes in a 1:1', () => {
	const stack = useStack({
		internalUsers: [
			'olga',
			'paul',
			'quinn',
			'rita',
			'sam',
			'tess',
			'uma',
			'vic',
			'wes',
			'xia',
			'yan'
		],
		env: { TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS) }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("show in the portal room from the Teams user's ghost, after the message's text, each as an m.image with its type, its size and the size the message shows it at, holding the image's bytes", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'olga', 'Grace');
		const throttled = await fetchThrottledReads(stack());
		const word = stack().logGuard.makeCanary();
		// The ids are canaries too: a hosted content's id holds where Teams keeps the image.
		const pngId = stack().logGuard.makeCanary();
		const gifId = stack().logGuard.makeCanary();

		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>Regarde ${word}</p>`, [
			{ id: pngId, contentType: 'image/png', bytes: PNG, width: 200, height: 100 },
			{ id: gifId, contentType: 'image/gif', bytes: GIF }
		]);
		const room = await joinPortalRoom(guest);
		const [text, png, gif, ...others] = await waitForContents(guest, room, 3);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: `Regarde ${word}` });
		expect(png?.content).toMatchObject({
			msgtype: 'm.image',
			body: 'image-1.png',
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'image/png', size: PNG.length, w: 200, h: 100 }
		});
		expect(gif?.content).toMatchObject({
			msgtype: 'm.image',
			body: 'image-2.gif',
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'image/gif', size: GIF.length }
		});
		expect(gif?.content['info']).not.toHaveProperty('w');
		expect(await guest.user.matrix.downloadMedia(String(png?.content['url']))).toEqual(PNG);
		expect(await guest.user.matrix.downloadMedia(String(gif?.content['url']))).toEqual(GIF);
		// The simulator answers 429 to a chat's image read that comes within a second of the last.
		expect(await fetchThrottledReads(stack())).toBe(throttled);
	});

	it('show an image a message holds alone, and take no picture of another site for one', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'sam', 'Mary');

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p><img src="https://example.org/photo.png" width="20" height="20"></p>',
			[{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }]
		);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled');

		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.image', 'image-1.png']
		]);
		expect(handled).toMatchObject({ outcome: 'relayed', images: 1, imagesShown: 1 });
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('cross without an image Teams will not serve, which a notice of the bridge bot, in reply to the message, tells the internal user about', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'paul', 'Hedy');
		const { metricsUrl } = stack().bridge;
		const relayed = await fetchMessageCount(metricsUrl, 'teams_to_matrix', 'relayed');

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Deux images</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG, readable: false },
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 2);
		const notices = await waitForNotices(stack(), guest, room);

		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Deux images'],
			['m.image', 'image-2.png']
		]);
		expect(notices).toEqual([
			{ eventId: expect.any(String), body: ONE_IMAGE_NOT_SHOWN, inReplyTo: contents[0]?.eventId }
		]);
		await waitForRelayedCount(metricsUrl, relayed + 1);
	});

	it('leave only the notice when a message holds nothing else and Teams will not serve its image, and post it once when Graph notifies the message again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'quinn', 'Ada');

		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG, readable: false }
		]);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room);
		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		const repeated = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		expect(notices).toEqual([
			{ eventId: expect.any(String), body: ONE_IMAGE_NOT_SHOWN, inReplyTo: null }
		]);
		expect(repeated).toMatchObject({ outcome: 'duplicate' });
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toHaveLength(1);
		expect(await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId)).toEqual([]);
	});

	it('hold the whole message back while Teams throttles a read, then cross with it once', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'rita', 'Joan');
		const throttled = await fetchThrottledReads(stack());
		await stack().simulator.scriptFaults('readImage', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une image</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const [text, image, ...others] = await waitForContents(guest, room, 2);
		const postponed = await waitForLogLine(stack(), posted.messageId, 'notification postponed');

		expect(others).toEqual([]);
		expect([text?.content['msgtype'], image?.content['msgtype']]).toEqual(['m.text', 'm.image']);
		expect(postponed).toMatchObject({ reason: 'image RATE_LIMITED', delayMs: 1_000 });
		// Nothing of the message was posted before the read was made again, a second later.
		expect(text?.sentAt).toBeGreaterThan(computeLogTimeMs(postponed) + 500);
		expect(await fetchThrottledReads(stack())).toBe(throttled + 1);
	});

	it('cross without an image Teams still throttles once the retry bounds are reached, which the notice tells', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'tess', 'Lise');
		const throttled = await fetchThrottledReads(stack());
		await stack().simulator.scriptFaults('readImage', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 },
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une image lente</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		const notices = await waitForNotices(stack(), guest, room);

		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Une image lente']
		]);
		expect(notices).toEqual([
			{ eventId: expect.any(String), body: ONE_IMAGE_NOT_SHOWN, inReplyTo: contents[0]?.eventId }
		]);
		expect(await fetchThrottledReads(stack())).toBe(throttled + RETRY_ATTEMPTS);
	});

	it('show an image that comes with an update of its message, after the text the message showed first, and nothing again at a later update', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'uma', 'Rosa');
		const pasted = {
			id: stack().logGuard.makeCanary(),
			contentType: 'image/png',
			bytes: PNG
		};

		// The message comes with its text first, then an update brings its image, as on the
		// development platform.
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une capture</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.updateMessage(chat.id, posted.messageId, '<p>Une capture</p>', [
			pasted
		]);
		const [text, image, ...others] = await waitForContents(guest, room, 2);
		// A later update, as a reaction brings, finds the image shown already.
		await stack().simulator.updateMessage(chat.id, posted.messageId, '<p>Une capture</p>', [
			pasted
		]);
		const handled = await waitForLogLines(stack(), posted.messageId, 'notification handled', 3);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: 'Une capture' });
		expect(image?.content).toMatchObject({ msgtype: 'm.image', body: 'image-1.png' });
		expect(handled).toEqual([
			expect.objectContaining({ outcome: 'relayed', images: 0 }),
			expect.objectContaining({ outcome: 'relayed', images: 1, imagesShown: 1 }),
			expect.objectContaining({ outcome: 'unsupported' })
		]);
		expect(
			await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId)
		).toHaveLength(2);
	});

	it('show a message the Teams client posts empty, then fills with an image alone', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'vic', 'Iris');
		const { metricsUrl } = stack().bridge;
		const relayed = await fetchMessageCount(metricsUrl, 'teams_to_matrix', 'relayed');

		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p></p>');
		const [created] = await waitForLogLines(stack(), posted.messageId, 'notification handled', 1);
		await stack().simulator.updateMessage(chat.id, posted.messageId, '', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);

		expect(created).toMatchObject({ outcome: 'unsupported' });
		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.image', 'image-1.png']
		]);
		await waitForRelayedCount(metricsUrl, relayed + 1);
	});

	it("reach the Teams chat from the internal user's account when they send one in the portal room, after its caption, hosted by Teams", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'wes', 'Nora');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		// The caption is a canary: logs and the database never hold it.
		const caption = stack().logGuard.makeCanary();

		const url = await guest.user.matrix.uploadMedia(PNG, 'image/png', 'photo.png');
		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: caption,
			filename: 'photo.png',
			url,
			info: { mimetype: 'image/png', size: PNG.length }
		});
		const sent = await waitForValue(
			async () =>
				(await stack().simulator.listMessages(chat.id)).find(
					({ fromId, images }) => fromId === guest.teamsUserId && images.length > 0
				) ?? null,
			'the image in the Teams chat'
		);

		const fromGuest = (await stack().simulator.listMessages(chat.id)).filter(
			({ fromId }) => fromId === guest.teamsUserId
		);

		expect(fromGuest).toHaveLength(1);
		expect(sent.images).toEqual([{ contentType: 'image/png', base64: PNG.toString('base64') }]);
		// The caption, then the image.
		const { content } = sent.body;
		expect(content.indexOf(caption)).toBeGreaterThanOrEqual(0);
		expect(content.indexOf(caption)).toBeLessThan(content.indexOf('<img'));
	});

	it('answer an image Teams refuses with the failure notice in reply', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'yan', 'Pia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendImage', [{ kind: 'refused' }]);

		const url = await guest.user.matrix.uploadMedia(PNG, 'image/png', 'photo.png');
		const eventId = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: 'photo.png',
			url,
			info: { mimetype: 'image/png', size: PNG.length }
		});
		const notices = await waitForNotices(stack(), guest, room);

		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: 'Ce message n’a pas pu être envoyé dans Teams.',
				inReplyTo: eventId
			}
		]);
	});

	it('answer an image larger than Teams hosts with a notice in reply, and do not reach Teams', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'xia', 'Olga');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		// The event declares no size: the bridge finds it past 3,000,000 bytes as it downloads it.
		const big = Buffer.alloc(3_000_001, 1);
		const url = await guest.user.matrix.uploadMedia(big, 'image/png', 'big.png');
		const eventId = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: 'big.png',
			url,
			info: { mimetype: 'image/png' }
		});
		const notices = await waitForNotices(stack(), guest, room);

		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: 'Cette image n’a pas été envoyée dans Teams : elle dépasse 3 Mo, la taille que la passerelle peut y envoyer.',
				inReplyTo: eventId
			}
		]);
		expect(
			(await stack().simulator.listMessages(chat.id)).filter(
				({ fromId }) => fromId === guest.teamsUserId
			)
		).toEqual([]);
	});
});

async function startChat(
	stack: Stack,
	internalUser: string,
	teamsUserName: string
): Promise<StartedChat> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const teamsUser = await addTeamsUser(stack, teamsUserName);
	const chat = await stack.simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
	return { guest, teamsUser, chat };
}

async function joinPortalRoom(guest: LinkedGuest): Promise<JoinedRoom> {
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	return { roomId: invite.roomId, ghostUserId: invite.inviter };
}

// The ghost's messages in the room, once there are as many as expected.
async function waitForContents(
	guest: LinkedGuest,
	room: JoinedRoom,
	expected: number
): Promise<TimelineContent[]> {
	return waitForValue(async () => {
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		return contents.length >= expected ? contents : null;
	}, `${expected} message(s) of the ghost`);
}

async function waitForNotices(
	stack: Stack,
	guest: LinkedGuest,
	room: JoinedRoom
): Promise<TimelineNotice[]> {
	return waitForValue(async () => {
		const notices = await guest.user.matrix.fetchNotices(room.roomId, stack.botUserId);
		return notices.length > 0 ? notices : null;
	}, 'a notice of the bridge bot');
}

// The bridge's nth log line with this message by the Teams message's id, once it came.
async function waitForLogLine(
	stack: Stack,
	messageId: string,
	message: string,
	nth = 1
): Promise<LogLine> {
	return waitForValue(
		async () =>
			parseLogLines(stack.bridge.process).filter(
				(line) => line['messageId'] === messageId && line['msg'] === message
			)[nth - 1] ?? null,
		`the log line ${message}`
	);
}

// The bridge's log lines with this message by the Teams message's id, once there are as many.
async function waitForLogLines(
	stack: Stack,
	messageId: string,
	message: string,
	expected: number
): Promise<LogLine[]> {
	return waitForValue(async () => {
		const lines = parseLogLines(stack.bridge.process).filter(
			(line) => line['messageId'] === messageId && line['msg'] === message
		);
		return lines.length >= expected ? lines : null;
	}, `${expected} log line(s) ${message}`);
}

// When pino stamped the bridge's log line.
function computeLogTimeMs(line: LogLine): number {
	return typeof line['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
}

// The bridge counts a message once its notification is handled, after what it posted shows.
async function waitForRelayedCount(metricsUrl: string, expected: number): Promise<void> {
	await waitUntil(
		async () => (await fetchMessageCount(metricsUrl, 'teams_to_matrix', 'relayed')) === expected,
		`${expected} message(s) counted relayed`
	);
}

// The image reads Teams throttled so far.
async function fetchThrottledReads(stack: Stack): Promise<number> {
	return (
		(await fetchMetric(stack.bridge.metricsUrl, 'teams_connect_teams_rate_limited_total', {
			operation: 'readImage'
		})) ?? 0
	);
}
