import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { fetchLinkId, moveCatchUpCursorToNow } from './harness/postgres.js';
import { useStack } from './harness/stack.js';

// Time for a message to cross twice, had the relink brought it more than once.
const SETTLING_MS = 3_000;
const BROKEN_NOTICE = /^Votre liaison avec .+ est rompue/;
// Microsoft answers each call that late, and the busy chat has that many messages: the inbox's pass
// reads them for longer than the break and the relink take.
const BUSY_DELAY_MS = 400;
const BUSY_MESSAGES = 30;

describe('a broken link', () => {
	const stack = useStack({ internalUsers: ['ines', 'jade', 'kim', 'lou', 'max'] });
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
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, BROKEN_NOTICE);
		const signInUrl = readSignInUrls(stack(), notice.body).get(partner.name) ?? '';
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		const linkAnswer = await askBot(stack(), guest.user, guest.roomId, 'link');
		// Graph loses the notification of this one: only the relink's catch-up brings it.
		await stack().simulator.dropNextNotifications(1);
		const lostPost = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${lost}</p>`);
		const page = await signIn(stack(), signInUrl, guest.user.entry.email);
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
		expect(botMessages.filter(({ body }) => BROKEN_NOTICE.test(body ?? ''))).toHaveLength(1);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active`
		);
	});

	it("relays once relinked the notification its inbox held while it was broken, past its catch-up's cursor", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jade', 'Karl');
		const { partner } = stack().teams;
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, held] = [makeText(), makeText()];
		// Once the message shows, the inbox's pass is over: the next one refreshes the link's access,
		// where a pass still running would keep the access it had before the revocation.
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${held}</p>`);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, BROKEN_NOTICE);
		// As a catch-up that read the chat a moment before the break leaves its cursor: the relink's
		// catch-up starts past the message, which only the inbox brings.
		await moveCatchUpCursorToNow(stack().databaseUrl, guest.teamsUserId);
		const signInUrl = readSignInUrls(stack(), notice.body).get(partner.name) ?? '';
		await signIn(stack(), signInUrl, guest.user.entry.email);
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
			const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, BROKEN_NOTICE);
			const signInUrl = readSignInUrls(stack(), notice.body).get(stack().teams.partner.name) ?? '';
			await signIn(stack(), signInUrl, guest.user.entry.email);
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
		await waitForBotMessage(stack(), guest.user, guest.roomId, BROKEN_NOTICE);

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
});
