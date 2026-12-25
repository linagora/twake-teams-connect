import { afterEach, describe, expect, it } from 'vitest';

import { actAsBridgeBot, findMembership, waitForMembersAsBot } from './harness/closed-rooms.js';
import { hideIssuedTokens } from './harness/linking.js';
import type { TimelineContent } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import { fetchCaughtUpCount, fetchNotificationCount } from './harness/metrics.js';
import {
	addTeamsUser,
	fetchPowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForGhosts,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForLeave
} from './harness/portal-rooms.js';
import { fetchRoomReviewCount, withRoomReviewsHeld } from './harness/postgres.js';
import type { ChatMessage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file an internal user attached in Teams.\n%%EOF\n');

describe('a portal room whose chat holds no member without a link any more', () => {
	const stack = useStack({
		internalUsers: ['rae', 'sol', 'tia', 'uli', 'vic', 'wes', 'xia', 'yan', 'zed', 'abe', 'bea']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("keeps relaying both ways in a group's room whose last Teams user without a link was removed: what each linked internal user writes, edits, deletes and reacts with in Teams shows under their own account, and what they write there reaches Teams once", async () => {
		const first = await linkGuestWithSubscription(stack(), 'rae');
		const second = await linkGuestWithSubscription(stack(), 'sol');
		const jon = await addTeamsUser(stack(), 'Jon');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const chat = await stack().simulator.createChat(
			'group',
			[jon.id, first.teamsUserId, second.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, jon.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(first);
		await first.user.matrix.joinRoom(roomId);
		await second.user.matrix.joinRoom((await waitForInvite(second)).roomId);
		const [ghostId] = await waitForGhosts(first.user.matrix, roomId, 1);
		const roomName = await first.user.matrix.fetchRoomName(roomId);
		await stack().simulator.changeMembers(chat.id, { removed: [jon.id] });
		await waitForLeave(first.user.matrix, roomId, ghostId ?? '');
		const firstId = first.user.matrix.userId;
		const secondId = second.user.matrix.userId;
		const name = `Devis ${stack().logGuard.makeCanary()}.pdf`;

		const asked = await stack().simulator.postMessage(
			chat.id,
			first.teamsUserId,
			'<p>Une question de Rae</p>',
			[{ contentType: 'image/png', bytes: PNG }],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const [question, image, file] = await waitForEvents(
			second,
			roomId,
			firstId,
			3,
			"Rae's text, image and file in the portal room, under her account"
		);
		const answered = await stack().simulator.postReply(
			chat.id,
			second.teamsUserId,
			[asked.messageId],
			'<p>La réponse de Sol</p>'
		);
		const [reply] = await waitForEvents(
			first,
			roomId,
			secondId,
			1,
			"Sol's reply in the portal room, under his account"
		);
		await stack().simulator.addReaction(chat.id, answered.messageId, first.teamsUserId, '👍');
		const [reaction] = await waitForValue(async () => {
			const reactions = await second.user.matrix.fetchReactions(roomId);
			return reactions.length >= 1 ? reactions : null;
		}, "Rae's reaction in the portal room, under her account");

		const draft = await stack().simulator.postMessage(
			chat.id,
			first.teamsUserId,
			'<p>Un mot à corriger</p>'
		);
		const [, , , original] = await waitForEvents(
			second,
			roomId,
			firstId,
			4,
			"Rae's next message in the portal room, under her account"
		);
		await stack().simulator.editMessage(chat.id, draft.messageId, '<p>Un mot corrigé</p>');
		const [, , , , replacement] = await waitForEvents(
			second,
			roomId,
			firstId,
			5,
			"the replacement of Rae's message in the portal room, under her account"
		);

		const { metricsUrl } = stack().bridge;
		const text = stack().logGuard.makeCanary();
		const ownSends = await fetchNotificationCount(metricsUrl, 'own_send');
		await second.user.matrix.sendText(roomId, text);
		// The subscription of each of the two links reports the message the bridge sent.
		await waitForOwnSends(metricsUrl, ownSends + 2);
		const copies = await fetchTeamsCopies(stack(), chat.id, second.teamsUserId, text);
		const shown = (await first.user.matrix.fetchMessageContents(roomId, secondId)).filter(
			({ content }) => content['body'] === text
		);

		await stack().simulator.deleteMessage(chat.id, answered.messageId);
		const redactions = await waitForValue(async () => {
			const found = await first.user.matrix.fetchRedactions(roomId);
			return found.some(({ redacts }) => redacts === reply?.eventId) ? found : null;
		}, "the redaction of Sol's reply in the portal room");
		const members = await actAsBridgeBot(stack()).fetchMembers(roomId);

		expect(question?.content['body']).toBe('Une question de Rae');
		expect(image?.content['msgtype']).toBe('m.image');
		expect(file?.content).toMatchObject({
			msgtype: 'm.file',
			body: name,
			info: { mimetype: 'application/pdf', size: PDF.length }
		});
		expect(reply?.content['body']).toBe('La réponse de Sol');
		expect(reply?.content['m.relates_to']).toEqual({
			'm.in_reply_to': { event_id: question?.eventId }
		});
		expect(reaction).toEqual({
			eventId: expect.any(String),
			sender: firstId,
			relatesTo: reply?.eventId,
			key: '👍'
		});
		expect(replacement?.content).toMatchObject({
			'm.new_content': { msgtype: 'm.text', body: 'Un mot corrigé' },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId }
		});
		expect(copies).toHaveLength(1);
		expect(shown).toHaveLength(1);
		expect(redactions).toContainEqual(
			expect.objectContaining({ sender: secondId, redacts: reply?.eventId })
		);
		// No ghost posts there, so that none comes back for a message, and the room keeps its name.
		expect(findMembership(members, ghostId ?? '')).toBe('leave');
		expect(await first.user.matrix.fetchRoomName(roomId)).toBe(roomName);
	});

	it("keeps relaying both ways in a 1:1's room once the Teams user links, in the same room: what each internal user writes in Teams shows under their own account, and what they write there reaches Teams once", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'tia');
		const late = await addPartnerGuest(stack(), 'uli');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);
		const linked = await linkAddedGuest(stack(), late);
		await waitForMembersAsBot(
			stack(),
			room.roomId,
			(listed) =>
				findMembership(listed, room.ghostUserId) === 'leave' &&
				findMembership(listed, linked.user.matrix.userId) === 'join',
			'the ghost of the account out of the room, and its Matrix account in it'
		);

		await stack().simulator.postMessage(chat.id, keeper.teamsUserId, '<p>De Tia</p>');
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>De Uli</p>');
		const fromKeeper = await waitForEvents(
			linked,
			room.roomId,
			keeper.user.matrix.userId,
			1,
			"Tia's message in the portal room, under her account"
		);
		const fromLate = await waitForEvents(
			keeper,
			room.roomId,
			linked.user.matrix.userId,
			1,
			"Uli's message in the portal room, under his account"
		);

		const { metricsUrl } = stack().bridge;
		const text = stack().logGuard.makeCanary();
		const ownSends = await fetchNotificationCount(metricsUrl, 'own_send');
		await keeper.user.matrix.sendText(room.roomId, text);
		// The subscription of each of the two links reports the message the bridge sent.
		await waitForOwnSends(metricsUrl, ownSends + 2);
		const copies = await fetchTeamsCopies(stack(), chat.id, keeper.teamsUserId, text);
		const shown = (
			await linked.user.matrix.fetchMessageContents(room.roomId, keeper.user.matrix.userId)
		).filter(({ content }) => content['body'] === text);
		const members = await actAsBridgeBot(stack()).fetchMembers(room.roomId);

		expect(fromKeeper.map(({ content }) => content['body'])).toEqual(['De Tia']);
		expect(fromLate.map(({ content }) => content['body'])).toEqual(['De Uli']);
		expect(copies).toHaveLength(1);
		expect(shown).toHaveLength(1);
		// The ghost the room handed over stays out of it, since nobody without a link writes there.
		expect(findMembership(members, room.ghostUserId)).toBe('leave');
	});

	it("carries the message that the internal user who linked writes in a 1:1's room before the room review that their link queued has run, the room following its members itself, and the review then leaves it as it is", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'vic');
		const late = await addPartnerGuest(stack(), 'wes');
		const chat = await stack().simulator.createChat('oneOnOne', [
			late.teamsUserId,
			keeper.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const room = await joinPortalRoom(keeper);
		await waitForContents(keeper, room, 1);
		const { databaseUrl } = stack();

		const during = await withRoomReviewsHeld(databaseUrl, async () => {
			const linked = await linkAddedGuest(stack(), late);
			await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>De Wes</p>');
			const shown = await waitForEvents(
				keeper,
				room.roomId,
				linked.user.matrix.userId,
				1,
				"Wes's message in the portal room, under his account"
			);
			return {
				linked,
				shown,
				members: await actAsBridgeBot(stack()).fetchMembers(room.roomId),
				levels: await fetchPowerLevels(keeper.user.matrix, room.roomId),
				waiting: await fetchRoomReviewCount(databaseUrl, chat.id)
			};
		});
		await waitUntil(
			async () => (await fetchRoomReviewCount(databaseUrl, chat.id)) === 0,
			'the room review of the link to be made'
		);
		const lateId = during.linked.user.matrix.userId;
		const members = await actAsBridgeBot(stack()).fetchMembers(room.roomId);
		const shownAfter = await keeper.user.matrix.fetchMessageContents(room.roomId, lateId);

		// The review waited all along: the message made the room hold its members, and the review,
		// once it ran, found nothing to change.
		expect(during.waiting).toBe(1);
		expect(during.shown.map(({ content }) => content['body'])).toEqual(['De Wes']);
		expect(findMembership(during.members, room.ghostUserId)).toBe('leave');
		expect(findMembership(during.members, lateId)).toBe('join');
		expect(during.levels.users[stack().botUserId]).toBe(100);
		expect(findMembership(members, room.ghostUserId)).toBe('leave');
		expect(findMembership(members, lateId)).toBe('join');
		expect(shownAfter.map(({ content }) => content['body'])).toEqual(['De Wes']);
	});

	it("invites the linked member who is missing from a group's open room before it posts the message they write in Teams, when the room review that their link queued has not run, and counts none of it not bridged", async () => {
		const first = await linkGuestWithSubscription(stack(), 'zed');
		const second = await linkGuestWithSubscription(stack(), 'abe');
		const late = await addPartnerGuest(stack(), 'bea');
		const chat = await stack().simulator.createChat(
			'group',
			[first.teamsUserId, second.teamsUserId, late.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(first);
		await first.user.matrix.joinRoom(roomId);
		await second.user.matrix.joinRoom((await waitForInvite(second)).roomId);
		const [ghostId] = await waitForGhosts(first.user.matrix, roomId, 1);
		const roomName = await first.user.matrix.fetchRoomName(roomId);
		const { databaseUrl } = stack();
		const { metricsUrl } = stack().bridge;
		// What the rule leaves out counts not bridged, in the notifications and in the recent chats of
		// a new link's read.
		const countNotBridged = async (): Promise<number> =>
			(await fetchNotificationCount(metricsUrl, 'not_bridged')) +
			(await fetchCaughtUpCount(metricsUrl, 'not_bridged'));
		const notBridged = await countNotBridged();

		const during = await withRoomReviewsHeld(databaseUrl, async () => {
			const linked = await linkAddedGuest(stack(), late);
			await stack().simulator.postMessage(chat.id, late.teamsUserId, '<p>De Bea</p>');
			const shown = await waitForEvents(
				first,
				roomId,
				linked.user.matrix.userId,
				1,
				"Bea's message in the portal room, under her account"
			);
			return {
				linked,
				shown,
				members: await actAsBridgeBot(stack()).fetchMembers(roomId),
				waiting: await fetchRoomReviewCount(databaseUrl, chat.id)
			};
		});
		await waitUntil(
			async () => (await fetchRoomReviewCount(databaseUrl, chat.id)) === 0,
			'the room review of the link to be made'
		);
		await waitForInboxPassToEnd(stack());
		const lateId = during.linked.user.matrix.userId;

		expect(during.waiting).toBe(1);
		expect(during.shown.map(({ content }) => content['body'])).toEqual(['De Bea']);
		expect(findMembership(during.members, ghostId ?? '')).toBe('leave');
		expect(findMembership(during.members, lateId)).toBe('join');
		expect(await first.user.matrix.fetchRoomName(roomId)).toBe(roomName);
		// Neither the message nor the new link's catch-up counts as a chat the rule leaves out.
		expect(await countNotBridged()).toBe(notBridged);
	});

	it('goes on with the history that the room it opened still waits for once its last Teams user without a link was removed, for the messages its linked internal users wrote', async () => {
		const first = await linkGuestWithSubscription(stack(), 'xia');
		const second = await linkGuestWithSubscription(stack(), 'yan');
		const jon = await addTeamsUser(stack(), 'Jon');
		const { simulator } = stack();
		const chat = await simulator.createChat(
			'group',
			[jon.id, first.teamsUserId, second.teamsUserId],
			'Projet'
		);
		// The three messages of the history reach Matrix only as the history of the room that the
		// fourth opens, whose notification comes once, from the subscription of one of the two links.
		await simulator.dropNextNotifications(7);
		await simulator.postMessage(chat.id, jon.id, '<p>Premier</p>');
		await simulator.postMessage(chat.id, first.teamsUserId, '<p>Photo de Xia</p>', [
			{ contentType: 'image/png', bytes: PNG }
		]);
		await simulator.postMessage(chat.id, jon.id, '<p>Troisième</p>');
		// Teams throttles the read of the image amid the history: the room, opened by the first message
		// of the history, waits for the rest of it while Teams removes its last user without a link.
		await simulator.scriptFaults('readImage', [{ kind: 'rate_limited', retryAfterSeconds: 8 }]);
		await simulator.postMessage(chat.id, second.teamsUserId, '<p>Maintenant</p>');
		const { roomId } = await waitForInvite(first);
		await first.user.matrix.joinRoom(roomId);
		await second.user.matrix.joinRoom((await waitForInvite(second)).roomId);
		const [ghostId] = await waitForGhosts(first.user.matrix, roomId, 1);
		await simulator.changeMembers(chat.id, { removed: [jon.id] });
		await waitForLeave(first.user.matrix, roomId, ghostId ?? '');

		const [text, image] = await waitForEvents(
			second,
			roomId,
			first.user.matrix.userId,
			2,
			"Xia's text and image of the history in the portal room, under her account"
		);
		const [now] = await waitForEvents(
			first,
			roomId,
			second.user.matrix.userId,
			1,
			"Yan's message in the portal room, under his account"
		);
		const fromJon = await first.user.matrix.fetchMessageContents(roomId, ghostId ?? '');

		expect([text?.content['body'], image?.content['msgtype']]).toEqual(['Photo de Xia', 'm.image']);
		expect(now?.content['body']).toBe('Maintenant');
		// Jon left: no ghost posts what he wrote after the first of his messages.
		expect(fromJon.map(({ content }) => content['body'])).toEqual(['Premier']);
	});
});

// The sender's messages in the room, as the reader sees them, once there are as many as expected.
async function waitForEvents(
	reader: LinkedGuest,
	roomId: string,
	senderId: string,
	expected: number,
	description: string
): Promise<TimelineContent[]> {
	return waitForValue(async () => {
		const contents = await reader.user.matrix.fetchMessageContents(roomId, senderId);
		return contents.length >= expected ? contents : null;
	}, description);
}

// The bridge counts the notification of a message it sent itself once for each link whose
// subscription reports it, so that a chat of two linked internal users counts two.
async function waitForOwnSends(metricsUrl: string, expected: number): Promise<void> {
	await waitUntil(
		async () => (await fetchNotificationCount(metricsUrl, 'own_send')) >= expected,
		`${expected} notification(s) of the bridge's own sends`
	);
}

// The messages that the Teams account wrote in the chat with the text: the copies of a message of
// Twake Chat that the bridge sent in its name.
async function fetchTeamsCopies(
	stack: Stack,
	chatId: string,
	teamsUserId: string,
	text: string
): Promise<ChatMessage[]> {
	const messages = await stack.simulator.listMessages(chatId);
	return messages.filter(
		({ fromId, body }) => fromId === teamsUserId && body.content.includes(text)
	);
}
