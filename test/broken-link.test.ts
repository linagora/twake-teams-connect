import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { MICROSOFT_ASKS } from './harness/languages.js';
import {
	askBot,
	hideIssuedTokens,
	linkAccount,
	LINK_BROKEN_NOTICE,
	readSignInUrls,
	relinkFromNotice,
	submitSignIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { PNG } from './harness/media.js';
import { fetchLinkCount, fetchMetric } from './harness/metrics.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForGhosts,
	waitForInboxPassToEnd,
	waitForNotices
} from './harness/portal-rooms.js';
import { fetchLinkId, isInboxPassRunning, moveCatchUpCursorToNow } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkBothAccounts,
	linkHomeAccount,
	linkPartnerGuest,
	waitForSubscription
} from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Time for a message to cross twice, had the relink brought it more than once.
const SETTLING_MS = 3_000;
// Microsoft answers each call that late, and the busy chat has that many messages: the inbox's pass
// reads them for longer than the break and the relink take.
const BUSY_DELAY_MS = 400;
const BUSY_MESSAGES = 30;
// Microsoft answers the refresh that late: the messages written meanwhile wait in the send queue.
const REFRESH_DELAY_MS = 1_000;
const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');
const QUOTA_NOTICE =
	/^Votre liaison avec .+ est rompue : Teams refuse d’envoyer à la passerelle les messages de vos discussions Teams, comme il le fait quand un quota de Microsoft est atteint/;
const LICENCE_NOTICE =
	/^Votre liaison avec .+ est rompue : Teams refuse à la passerelle toutes les discussions de votre compte, comme il le fait pour un compte sans licence Teams/;
const SIGN_IN_NOTICE =
	/^Votre liaison avec .+ est rompue : Microsoft ne laisse plus la passerelle agir par votre compte Teams/;
const CHAT_LINK_BROKEN =
	/^La passerelle n’a pas pu ouvrir la discussion Teams avec .+ : votre liaison avec .+ est rompue/;
const SEND_LINK_BROKEN =
	'Ce message n’a pas été envoyé dans Teams : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link ; renvoyez ensuite ce message.';

describe('a broken link', () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'bela',
			'ines',
			'jade',
			'kim',
			'lou',
			'max',
			'nina',
			'olga',
			'pia',
			'quinn',
			'rose',
			'sven',
			'tess',
			'vic',
			'wes',
			'xena',
			'yara',
			'zack',
			'anna',
			'boris',
			'clara',
			'doris'
		]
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
		await waitForInboxPassToEnd(stack());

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
		expect(notice.body?.split('\n').at(-1)).toBe(MICROSOFT_ASKS.fr);
		expect(linkAnswer.split('\n').at(-1)).toBe(MICROSOFT_ASKS.fr);
		expect(page.status).toBe(200);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([before, notified, lost]);
		const botMessages = await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId);
		expect(botMessages.filter(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''))).toHaveLength(1);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active`
		);
	});

	it('breaks when the tenant admin deletes the guest account, which cannot relink', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'abel', 'Lena');
		const { partner } = stack().teams;
		const [before, after] = [stack().logGuard.makeCanary(), stack().logGuard.makeCanary()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await waitForInboxPassToEnd(stack());

		await stack().simulator.deleteAccount(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${after}</p>`);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		const url = readSignInUrls(stack(), notice.body).get(partner.name) ?? '';
		// The sign-in page refuses the deleted account's address: the bridge's callback never comes.
		const answer = await submitSignIn(url, guest.user.entry.email);

		expect(brokenStatus).toContain(`• ${partner.name} : rompue`);
		expect(answer).toMatchObject({ status: 400, location: null });
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : rompue`
		);
	});

	it("relays once relinked the notification its inbox held while it was broken, past its catch-up's cursor", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jade', 'Karl');
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, held] = [makeText(), makeText()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		// Once the inbox's pass is over, the next one refreshes the link's access, where a pass still
		// running would keep the access it had before the revocation.
		await waitForInboxPassToEnd(stack());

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
		await waitForInboxPassToEnd(stack());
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
		const guest = await linkGuestWithSubscription(stack(), 'kim');
		const linkId = await fetchLinkId(stack().databaseUrl, guest.teamsUserId);
		// Revoked before the chat comes, so that the inbox's first read of the link breaks it: a pass
		// that had read the link would still hold its access token, which Graph takes until it
		// expires, and would read the chat's next messages with it.
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		const teamsUser = await addTeamsUser(stack(), 'Lena');
		const chat = await stack().simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>meanwhile</p>');
		await waitForBotMessage(stack(), guest.user, guest.roomId, LINK_BROKEN_NOTICE);

		const unlinked = await askBot(stack(), guest.user, guest.roomId, 'unlink');
		await sleep(SETTLING_MS);

		expect(unlinked).toBe(
			`Liaison supprimée : ${stack().teams.partner.name}. Vous quittez les salons de ce tenant.`
		);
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
		await waitForInboxPassToEnd(stack());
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
		// crossed and the pass is over, the next notification comes in a pass that refreshes it again.
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		await waitForContents(guest, await joinPortalRoom(guest), 1);
		await waitForInboxPassToEnd(stack());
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
		await waitForInboxPassToEnd(stack());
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

	it('breaks with a notice that names the Teams licence when Teams refuses every chat of its account, keeps its rooms, then brings the Teams messages sent meanwhile once relinked', async () => {
		const { home } = stack().teams;
		const licensed = await linkHomeAccount(stack(), 'anna', 'Member');
		const [grace, hedy] = [
			await addTeamsUser(stack(), 'Grace'),
			await addTeamsUser(stack(), 'Hedy')
		];
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, licensed.teamsUserId],
			'Projet'
		);
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, unsent, meanwhile] = [makeText(), makeText(), makeText()];
		await stack().simulator.postMessage(chat.id, grace.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(licensed);
		await waitForContents(licensed, room, 1);
		const ghosts = await waitForGhosts(licensed.user.matrix, room.roomId, 2);

		await stack().simulator.setTeamsLicence(licensed.teamsUserId, false);
		await licensed.user.matrix.sendText(room.roomId, unsent);
		const notice = await waitForBotMessage(stack(), licensed.user, licensed.roomId, LICENCE_NOTICE);
		const [answer] = await waitForNotices(stack(), licensed, room);
		await stack().simulator.postMessage(chat.id, grace.id, `<p>${meanwhile}</p>`);
		await sleep(SETTLING_MS);
		const brokenStatus = await askBot(stack(), licensed.user, licensed.roomId, 'status');

		expect(answer?.body).toBe(SEND_LINK_BROKEN);
		expect(brokenStatus).toContain(`• ${home.name} : rompue`);
		expect(await waitForGhosts(licensed.user.matrix, room.roomId, 2)).toEqual(ghosts);
		expect(
			await licensed.user.matrix.fetchMembership(room.roomId, licensed.user.matrix.userId)
		).toBe('join');
		expect(await waitForNotices(stack(), licensed, room)).toHaveLength(1);

		await stack().simulator.setTeamsLicence(licensed.teamsUserId, true);
		await relinkFromNotice(stack(), licensed.user, notice, home.name);
		await waitForContents(licensed, room, 2);
		await sleep(SETTLING_MS);
		const bodies = (await licensed.user.matrix.fetchRoomMessages(room.roomId)).flatMap(
			({ sender, body }) => (ghosts.includes(sender) ? [body] : [])
		);
		expect(bodies).toEqual([before, meanwhile]);
		const sent = await stack().simulator.listMessages(chat.id);
		expect(sent.filter(({ fromId }) => fromId === licensed.teamsUserId)).toEqual([]);
		const botMessages = await licensed.user.matrix.fetchMessages(
			licensed.roomId,
			stack().botUserId
		);
		expect(botMessages.filter(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''))).toHaveLength(1);
	});

	it('breaks with a notice that names the Teams licence, not a quota, when an account without one is linked', async () => {
		const { home } = stack().teams;
		const user = await stack().registerInternalUser('boris');
		const teamsUserId = await stack().simulator.addUser(home.id, user.entry.email, 'Member');
		await stack().simulator.setTeamsLicence(teamsUserId, false);
		const roomId = await linkAccount(stack(), user, home.name);
		const notice = await waitForBotMessage(stack(), user, roomId, LINK_BROKEN_NOTICE);

		expect(notice.body).toMatch(LICENCE_NOTICE);
		await stack().simulator.setTeamsLicence(teamsUserId, true);
		await relinkFromNotice(stack(), user, notice, home.name);
		await waitForSubscription(stack(), teamsUserId);
	});

	// What Graph answered eight minutes after the licence was taken back, to a person who had just
	// signed in again: the chats, their messages, and a refusal of the subscription alone.
	it('breaks with a notice that names the Teams licence, not a quota, when Teams refuses in those words the subscription alone', async () => {
		const { home } = stack().teams;
		const user = await stack().registerInternalUser('doris');
		const teamsUserId = await stack().simulator.addUser(home.id, user.entry.email, 'Member');
		await stack().simulator.scriptFaults('createSubscription', [
			{ kind: 'forbidden', namesLicence: true }
		]);
		const roomId = await linkAccount(stack(), user, home.name);
		const notice = await waitForBotMessage(stack(), user, roomId, LINK_BROKEN_NOTICE);

		expect(notice.body).toMatch(LICENCE_NOTICE);
		await relinkFromNotice(stack(), user, notice, home.name);
		await waitForSubscription(stack(), teamsUserId);
	});

	it('breaks at the next renewal, though its user writes nothing, once the Teams licence of its account is gone, and leaves the link of their guest account', async () => {
		const { home, partner } = stack().teams;
		const user = await stack().registerInternalUser('clara');
		const { licensed } = await linkBothAccounts(stack(), user);
		const subscription = await waitForSubscription(stack(), licensed.teamsUserId);

		await stack().simulator.setTeamsLicence(licensed.teamsUserId, false);
		await stack().simulator.sendLifecycleEvent(subscription.id, 'reauthorizationRequired');
		const notice = await waitForBotMessage(stack(), user, licensed.roomId, LICENCE_NOTICE);
		const status = await askBot(stack(), user, licensed.roomId, 'status');

		expect(notice.body).toContain(home.name);
		expect(status).toContain(`• ${home.name} : rompue`);
		expect(status).toContain(`• ${partner.name} : `);
		expect(status).not.toContain(`• ${partner.name} : rompue`);
	});

	it('breaks when Teams refuses the access token of a read, then relays the message it met once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'rose', 'Sacha');
		const { partner } = stack().teams;
		const [before, refused] = [stack().logGuard.makeCanary(), stack().logGuard.makeCanary()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		// Graph answers the read of the next message 401, as to an access token it no longer takes.
		await stack().simulator.scriptFaults('readMessage', [{ kind: 'unauthorized' }]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${refused}</p>`);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);
		await waitForContents(guest, room, 2);
		await sleep(SETTLING_MS);

		expect(brokenStatus).toContain(`• ${partner.name} : rompue`);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([before, refused]);
		const botMessages = await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId);
		expect(botMessages.filter(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''))).toHaveLength(1);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active`
		);
	});

	it('answers a chat request, then a message, whose call Teams refuses the access token of, with a notice that asks to relink, and sends once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'sven', 'Theo');
		const { partner } = stack().teams;
		const email = `ugo-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		await stack().simulator.addUser(partner.id, email, 'Member', [], 'Ugo');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.scriptFaults('createChat', [{ kind: 'unauthorized' }]);
		await guest.user.matrix.sendText(guest.roomId, `chat ${email}`);
		const chatAnswer = await waitForBotMessage(stack(), guest.user, guest.roomId, CHAT_LINK_BROKEN);
		const first = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		await relinkFromNotice(stack(), guest.user, first);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 2);
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'unauthorized' }]);
		const refusedId = await guest.user.matrix.sendText(room.roomId, 'refused');
		const second = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE, 2);
		const notices = await waitForValue(async () => {
			const found = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
			return found.length >= 1 ? found : null;
		}, 'the notice of the bridge bot');
		await relinkFromNotice(stack(), guest.user, second);
		await waitForBotMessage(stack(), guest.user, guest.roomId, /^Liaison établie/, 3);
		await guest.user.matrix.sendText(room.roomId, 'sent');
		const sent = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(chat.id);
			return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
		}, "the internal user's message in Teams");
		await sleep(SETTLING_MS);

		expect(chatAnswer.body).toContain(`avec ${email} : votre liaison avec ${partner.name}`);
		expect(notices).toEqual([
			{ eventId: expect.any(String), body: SEND_LINK_BROKEN, inReplyTo: refusedId }
		]);
		expect(sent.body).toEqual({ contentType: 'text', content: 'sent' });
		const messages = await stack().simulator.listMessages(chat.id);
		expect(messages.filter(({ fromId }) => fromId === guest.teamsUserId)).toHaveLength(1);
	});

	it('holds back until the relink the notification of another chat that its inbox pass meets after a 401', async () => {
		const busy = await startChat(stack(), 'xena', 'Yann');
		const { guest, teamsUser, chat } = await startChat(stack(), 'wes', 'Xavier');
		const other = await addTeamsUser(stack(), 'Zoe');
		const otherChat = await stack().simulator.createChat('oneOnOne', [other.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		// Microsoft answers each call that late: while the inbox reads the busy chat's message, the
		// next two come, and its pass takes both. Graph answers the image's read 401; the simulator
		// would take the same access token for the other chat's read, the refusal being scripted.
		await stack().simulator.scriptFaults('readImage', [{ kind: 'unauthorized' }]);
		await stack().simulator.setDelay(BUSY_DELAY_MS);
		let invitesWhileBroken: unknown[];
		try {
			await stack().simulator.postMessage(busy.chat.id, busy.teamsUser.id, '<p>busy</p>');
			await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une image</p>', [
				{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
			]);
			await stack().simulator.postMessage(otherChat.id, other.id, '<p>other</p>');
			await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
			await sleep(SETTLING_MS);
			invitesWhileBroken = await guest.user.matrix.fetchInvites();
		} finally {
			await stack().simulator.setDelay(0);
		}
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		await relinkFromNotice(stack(), guest.user, notice);
		const otherRoom = await joinPortalRoom(guest);
		const otherContents = await waitForContents(guest, otherRoom, 1);
		await waitForContents(guest, room, 3);

		expect(invitesWhileBroken).toEqual([]);
		expect(otherContents.map(({ content }) => content['body'])).toEqual(['other']);
	});

	it('keeps in its catch-up the chat whose read Teams refuses the access token of, and brings its messages once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'tess', 'Uma');
		const makeText = (): string => stack().logGuard.makeCanary();
		const [before, notified, lost] = [makeText(), makeText(), makeText()];
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${before}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(guest.teamsUserId);
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${notified}</p>`);
		const first = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);

		// Graph loses the notification of this one: only the catch-up brings it, and its read of the
		// chat at the relink meets a 401.
		await stack().simulator.dropNextNotifications(1);
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${lost}</p>`);
		await stack().simulator.scriptFaults('listMessagesModified', [{ kind: 'unauthorized' }]);
		await relinkFromNotice(stack(), guest.user, first);
		const second = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE, 2);
		await relinkFromNotice(stack(), guest.user, second);
		await waitForContents(guest, room, 3);
		await sleep(SETTLING_MS);

		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['body'])).toEqual([before, notified, lost]);
	});

	it('holds back a message whose image read Teams refuses the access token of, then shows it whole once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'vic', 'Wanda');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.scriptFaults('readImage', [{ kind: 'unauthorized' }]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une image</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForContents(guest, room, 3);
		await sleep(SETTLING_MS);

		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['msgtype'])).toEqual([
			'm.text',
			'm.text',
			'm.image'
		]);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('holds back a message whose file read Teams refuses the access token of, then shows it whole once relinked', async () => {
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const { guest, teamsUser, chat } = await startChat(stack(), 'yara', 'Yves');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.scriptFaults('readFile', [{ kind: 'unauthorized' }]);
		const name = `Compte rendu ${stack().logGuard.makeCanary()}.pdf`;
		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Un document</p>',
			[],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		await relinkFromNotice(stack(), guest.user, notice);
		await waitForContents(guest, room, 3);
		await sleep(SETTLING_MS);

		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		expect(contents.map(({ content }) => content['msgtype'])).toEqual([
			'm.text',
			'm.text',
			'm.file'
		]);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('breaks when Teams answers a read with a claims challenge, as with any 401, then relays the message once relinked', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'zack', 'Zelda');
		const { partner } = stack().teams;
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		// Graph sends a claims challenge only to an app that declared it can handle one, which the
		// bridge does not: one sent all the same breaks the link.
		await stack().simulator.scriptFaults('readMessage', [{ kind: 'claims_challenge' }]);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>challenged</p>');
		const notice = await waitForBotMessage(stack(), guest.user, guest.roomId, SIGN_IN_NOTICE);
		const brokenStatus = await askBot(stack(), guest.user, guest.roomId, 'status');
		await relinkFromNotice(stack(), guest.user, notice);
		const contents = await waitForContents(guest, room, 2);

		expect(brokenStatus).toContain(`• ${partner.name} : rompue`);
		expect(contents.map(({ content }) => content['body'])).toEqual(['before', 'challenged']);
	});

	// Not a broken link's behaviour: the tests above that revoke a link's refresh token wait for the
	// inbox's pass to end first, which the harness reads from the advisory lock the pass holds. A
	// slow Graph keeps a pass running: the wait sees it, then returns once it ends. Without the
	// right lock key, the harness never sees the pass, and this test fails.
	it("checks the harness's wait for the inbox pass to end, which a slow Graph keeps running", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'bela', 'Ugo');
		await waitForInboxPassToEnd(stack());

		await stack().simulator.setDelay(BUSY_DELAY_MS);
		try {
			await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>slow</p>');
			await waitUntil(
				() => isInboxPassRunning(stack().databaseUrl),
				'the inbox worker to run a pass',
				{ intervalMs: 50 }
			);
			await waitForContents(guest, await joinPortalRoom(guest), 1);
		} finally {
			await stack().simulator.setDelay(0);
		}
		await waitForInboxPassToEnd(stack());
	});
});
