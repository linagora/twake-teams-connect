import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	readSignInUrls,
	relinkFromNotice,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { fetchLinkCount, fetchMetric } from './harness/metrics.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	startChat,
	waitForContents
} from './harness/portal-rooms.js';
import { fetchLinkId, moveCatchUpCursorToNow } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkPartnerGuest,
	waitForSubscription
} from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// Time for a message to cross twice, had the relink brought it more than once.
const SETTLING_MS = 3_000;
// Microsoft answers each call that late, and the busy chat has that many messages: the inbox's pass
// reads them for longer than the break and the relink take.
const BUSY_DELAY_MS = 400;
const BUSY_MESSAGES = 30;
// Microsoft answers the refresh that late: the messages written meanwhile wait in the send queue.
const REFRESH_DELAY_MS = 1_000;
const QUOTA_NOTICE =
	/^Votre liaison avec .+ est rompue : Teams refuse d’envoyer à la passerelle les messages de vos discussions Teams, comme il le fait quand un quota de Microsoft est atteint/;
const SEND_LINK_BROKEN =
	'Ce message n’a pas été envoyé dans Teams : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link ; renvoyez ensuite ce message.';

describe('a broken link', () => {
	const stack = useStack({
		internalUsers: ['ines', 'jade', 'kim', 'lou', 'max', 'nina', 'olga', 'pia', 'quinn']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('tells its user once, at once, with a sign-in URL, then brings the Teams messages sent meanwhile once relinked (T05)', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ines', 'Jules');
		const { partner } = stack().teams;
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, notified, lost] = [makeText(), makeText(), makeText()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		// The notification of this message meets the refused refresh, then waits for the relink.
		const notifiedPost = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${notified}</p>`
		);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		const linkAnswer = await askBot(stack(), guest.user, guest.roomId, 'link');
		// Graph loses the notification of this one: only the relink's catch-up brings it.
		await stack().simulator.dropNextNotifications(1);
		const lostPost = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${lost}</p>`);
		const page = await relinkFromNotice(stack(), guest.user, notice);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);
		await waitForContents(guest, room, 3);
		await sleep(SETTLING_MS);

		expect(notifiedPost.deliveries.map(({ status }) => status)).toEqual([202]);
		expect(lostPost.deliveries).toEqual([]);
		expect(brokenStatus).toContain(`• ${partner.name} : rompue`);
		expect([...readSignInUrls(stack(), linkAnswer).keys()]).toContain(partner.name);
		expect(page.status).toBe(200);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([before, notified, lost]);
		const botMessages = await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId);
		expect(botMessages.filter(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''))).toHaveLength(1);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active`
		);
	});

	it("relays once relinked the notification its inbox held while it was broken, past its catch-up's cursor", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jade', 'Karl');
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, held] = [makeText(), makeText()];
		// Once the message shows, the inbox's pass is over: the next one refreshes the link's access,
		// where a pass still running would keep the access it had before the revocation.
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${held}</p>`);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		// As a catch-up that read the chat a moment before the break leaves its cursor: the relink's
		// catch-up starts past the message, which only the inbox brings.
		await moveCatchUpCursorToNow(stack().databaseUrl, guest.teamsUserId);
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForContents(guest, room, 2);
		await sleep(SETTLING_MS);

		const linkId = await fetchLinkId(stack().databaseUrl, guest.teamsUserId);
		expect(posted.deliveries.map(({ status }) => status)).toEqual([202]);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'notification waits for a relink' && line['linkId'] === linkId
			)
		).toHaveLength(1);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([before, held]);
	});

	it('relays the notification a relink frees while the inbox pass that held it still runs', async () => {
		const busy = await startChat(stack(), 'lou', 'Mona');
		const { guest, teamsUser, chat } = await startChat(stack(), 'max', 'Nils');
		const held = stack().logGuard.makeCanary();
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const [busyLinkId, linkId] = await Promise.all([
			fetchLinkId(stack().databaseUrl, busy.guest.teamsUserId),
			fetchLinkId(stack().databaseUrl, guest.teamsUserId)
		]);
		const countHandled = (): number =>
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'notification handled' && line['linkId'] === busyLinkId
			).length;
		const handledBefore = countHandled();

		await stack().simulator.setDelay(BUSY_DELAY_MS);
		let handledAtRelink: number;
		try {
			for (let index = 0; index < BUSY_MESSAGES; index += 1) {
				await stack().simulator.postMessage(busy.chat.id, busy.teamsUser.id, `<p>${index}</p>`);
			}
			await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
			await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${held}</p>`);
			const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
			await relinkFromNotice(stack(), guest.user, notice);
			handledAtRelink = countHandled() - handledBefore;
			await waitForContents(guest, room, 2);
		} finally {
			await stack().simulator.setDelay(0);
		}

		// The relink came while the busy chat's messages were still being read, in the same pass.
		expect(handledAtRelink).toBeLessThan(BUSY_MESSAGES);
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'notification waits for a relink' && line['linkId'] === linkId
			)
		).toHaveLength(1);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual(['before', held]);
	});

	it('ends at unlink without asking Microsoft for an access, and leaves its subscription to expire', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'kim', 'Lena');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const linkId = await fetchLinkId(stack().databaseUrl, guest.teamsUserId);
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);

		const unlinked = await askBot(stack(), guest.user, guest.roomId, 'unlink');
		await sleep(SETTLING_MS);

		expect(unlinked).toBe(`Liaison supprimée : ${stack().teams.partner.name}.`);
		const linkLines = parseLogLines(stack().bridge.process).filter(
			(line) => line['linkId'] === linkId
		);
		expect(linkLines.filter((line) => line['msg'] === 'subscription left to expire')).toEqual([]);
		const subscriptions = await stack().simulator.listSubscriptions();
		expect(subscriptions.filter(({ userId }) => userId === guest.teamsUserId)).toHaveLength(1);
	});

	it('deletes at its relink the subscription it had before the break', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'olga', 'Paul');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const before = await waitForSubscription(stack(), guest.teamsUserId);
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);

		await relinkFromNotice(stack(), guest.user, notice);
		const after = await waitForSubscription(stack(), guest.teamsUserId, before.id);
		await waitForContents(guest, room, 2);
		await sleep(SETTLING_MS);

		const subscriptions = await fetchSubscriptions(stack(), guest.teamsUserId);
		expect(subscriptions.map(({ id }) => id)).toEqual([after.id]);
	});

	it('counts apart in the metrics, until its relink', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'pia', 'Quentin');
		const { metricsUrl } = stack().bridge;
		const fetchCounts = async (): Promise<{ active: number; broken: number }> => ({
			active: await fetchLinkCount(metricsUrl, 'active', 'guest'),
			broken: await fetchLinkCount(metricsUrl, 'broken', 'guest')
		});
		// The inbox's pass keeps the access it refreshed for the chat's creation: once this message
		// crossed, the next notification comes in a pass that refreshes it again.
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		await waitForContents(guest, await joinPortalRoom(guest), 1);
		const before = await fetchCounts();
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		const whileBroken = await fetchCounts();
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);

		expect(before.active).toBeGreaterThanOrEqual(1);
		expect(whileBroken).toEqual({ active: before.active - 1, broken: before.broken + 1 });
		expect(await fetchCounts()).toEqual(before);
		// Every state and kind has its sample, those no link is in included.
		const labels = { state: 'broken', kind: 'licensed' };
		expect(await fetchMetric(metricsUrl, 'teams_connect_links', labels)).toBe(0);
	});

	it('answers each message sent while it is broken, and a chat request, with a notice that asks to relink, then sends the next ones once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'nina', 'Otto');
		const { partner } = stack().teams;
		const email = `rita-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		await stack().simulator.addUser(partner.id, email, 'Member', [], 'Rita');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);

		let queuedIds: string[];
		let notice: TimelineMessage;
		await stack().simulator.setDelay(REFRESH_DELAY_MS);
		try {
			// The second waits in the send queue while the first meets the refused refresh.
			queuedIds = [
				await guest.user.matrix.sendText(room.roomId, 'first'),
				await guest.user.matrix.sendText(room.roomId, 'second')
			];
			notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		} finally {
			await stack().simulator.setDelay(0);
		}
		const laterId = await guest.user.matrix.sendText(room.roomId, 'third');
		const chatAnswer = await askBot(stack(), guest.user, guest.roomId, `chat ${email}`);
		const notices = await waitForValue(async () => {
			const found = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
			return found.length >= 3 ? found : null;
		}, 'three notices of the bridge bot');
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);
		await guest.user.matrix.sendText(room.roomId, 'fourth');
		const sent = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(chat.id);
			return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
		}, "the internal user's message in Teams");
		await sleep(SETTLING_MS);

		expect(notices).toEqual(
			[...queuedIds, laterId].map((inReplyTo) => ({
				eventId: expect.any(String),
				body: SEND_LINK_BROKEN,
				inReplyTo
			}))
		);
		expect(chatAnswer).toBe(
			`La passerelle n’a pas pu ouvrir la discussion Teams avec ${email} : votre liaison avec ${partner.name} est rompue. Pour la rétablir, ouvrez l’adresse de connexion envoyée plus haut, ou envoyez link pour en recevoir une ; demandez ensuite cette discussion à nouveau.`
		);
		expect(sent.body).toEqual({ contentType: 'text', content: 'fourth' });
		const messages = await stack().simulator.listMessages(chat.id);
		expect(messages.filter(({ fromId }) => fromId === guest.teamsUserId)).toHaveLength(1);
	});

	it('breaks with a notice that names the quota when Teams refuses its subscription past one, again at a relink while it holds, then brings the Teams messages sent meanwhile once relinked', async () => {
		const { partner } = stack().teams;
		// Graph answers the link's first two subscriptions 403, as past a quota of subscriptions
		// until someone frees one.
		await stack().simulator.scriptFaults('createSubscription', [
			{ kind: 'forbidden' },
			{ kind: 'forbidden' }
		]);
		const guest = await linkPartnerGuest(stack(), 'quinn');
		const first = await waitForBotMessage(stack(), guest.user, guest.roomId, QUOTA_NOTICE);
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		const teamsUser = await addTeamsUser(stack(), 'Rosa');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
		const meanwhile = stack().logGuard.makeCanary();
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${meanwhile}</p>`);
		await relinkFromNotice(stack(), guest.user, first);
		const second = await waitForBotMessage(stack(), guest.user, guest.roomId, QUOTA_NOTICE, 2);
		await relinkFromNotice(stack(), guest.user, second);
		await waitForSubscription(stack(), guest.teamsUserId);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await sleep(SETTLING_MS);

		expect(brokenStatus).toContain(`• ${partner.name} : rompue`);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([meanwhile]);
		const botMessages = await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId);
		expect(botMessages.filter(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''))).toHaveLength(2);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active`
		);
	});
});
