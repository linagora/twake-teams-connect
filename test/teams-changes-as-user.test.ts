import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import type {
	TimelineContent,
	TimelineReaction,
	TimelineRedaction
} from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite,
	waitForTeamsCopy,
	type TeamsUser
} from './harness/portal-rooms.js';
import { fetchSendState, forgetPortalRoomGhost } from './harness/postgres.js';
import type { CreatedChat } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file an internal user attached in Teams.\n%%EOF\n');

// The field the bridge sets in each event it sends in an internal user's name, which keeps the
// event from going back to Teams: the contract the homeserver's transactions endpoint reads.
const MARK = 'com.linagora.twake_teams_connect.double_puppet';

const EDIT_NOT_SHOWN =
	'Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir.';

describe('an edit a linked internal user makes in Teams', () => {
	const stack = useStack({ internalUsers: ['ada', 'bob', 'ivy', 'jon'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("replaces the text of their message in a 1:1's portal room, under their own account, once", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ada', 'Rosa');
		const [first, second] = [1, 2].map(() => stack().logGuard.makeCanary());
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const posted = await stack().simulator.postMessage(
			chat.id,
			guest.teamsUserId,
			`<p>${first}</p>`
		);
		const [original] = await waitForOwnEvents(guest, room.roomId, 1);

		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${second}</p>`);
		const events = await waitForOwnEvents(guest, room.roomId, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		// Graph repeats a notification it saw no answer to: the edit is not shown again.
		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		expect(events[1]?.content).toEqual({
			msgtype: 'm.text',
			body: `* ${second}`,
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId },
			[MARK]: true
		});
		expect(handled).toMatchObject({ outcome: 'edited', eventId: original?.eventId });
		expect(await waitForOwnEvents(guest, room.roomId, 2)).toHaveLength(2);
	});

	it("replaces the text of their message in a group's portal room, under their own account, once", async () => {
		const { guest, chat, roomId } = await startGroup(stack(), 'bob');
		const [first, second] = [1, 2].map(() => stack().logGuard.makeCanary());
		const posted = await stack().simulator.postMessage(
			chat.id,
			guest.teamsUserId,
			`<p>${first}</p>`
		);
		const [original] = await waitForOwnEvents(guest, roomId, 1);

		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${second}</p>`);
		const events = await waitForOwnEvents(guest, roomId, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		expect(events[1]?.content).toEqual({
			msgtype: 'm.text',
			body: `* ${second}`,
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId },
			[MARK]: true
		});
		expect(handled).toMatchObject({ outcome: 'edited', eventId: original?.eventId });
		expect(await waitForOwnEvents(guest, roomId, 2)).toHaveLength(2);
	});

	it('gets a notice in reply when the room cannot show it, as a Teams user does, for a message of theirs that showed no text', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jon', 'Pia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const imageOnly = await stack().simulator.postMessage(chat.id, guest.teamsUserId, '<p></p>', [
			{ contentType: 'image/png', bytes: PNG }
		]);
		const [image] = await waitForOwnEvents(guest, room.roomId, 1);

		await stack().simulator.editMessage(chat.id, imageOnly.messageId, '<p>Une légende</p>');
		await waitForLogLine(stack(), imageOnly.messageId, 'edit not shown', 1);
		const notices = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SHOWN, image?.eventId]
		]);
	});

	it('is read in their name in a 1:1 whose room names no ghost that created it, as one opened before the room recorded it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ivy', 'Nora');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const posted = await stack().simulator.postMessage(
			chat.id,
			guest.teamsUserId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForOwnEvents(guest, room.roomId, 1);
		await forgetPortalRoomGhost(stack().databaseUrl, room.roomId);

		await stack().simulator.editMessage(
			chat.id,
			posted.messageId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		await waitForOwnEvents(guest, room.roomId, 2);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForRedactions(guest, room.roomId, 2);

		expect(redactions.map(({ sender }) => sender)).toEqual([
			guest.user.matrix.userId,
			guest.user.matrix.userId
		]);
	});
});

describe('a deletion a linked internal user makes in Teams', () => {
	const stack = useStack({ internalUsers: ['cyd', 'dan', 'eli', 'fay'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("takes their message away from a 1:1's portal room, its text, image, file and edit redacted in their name, and the reactions to it taken back, once", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cyd', 'Sia');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [first, second] = [1, 2].map(() => stack().logGuard.makeCanary());
		const name = `Devis ${stack().logGuard.makeCanary()}.pdf`;
		const posted = await stack().simulator.postMessage(
			chat.id,
			guest.teamsUserId,
			`<p>${first}</p>`,
			[{ contentType: 'image/png', bytes: PNG }],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		await waitForOwnEvents(guest, room.roomId, 3);
		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		await waitForReactions(guest, room.roomId, 1);
		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${second}</p>`);
		const shown = await waitForOwnEvents(guest, room.roomId, 4);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		// The four events of the user's, and the ghost's reaction, which comes last.
		const redactions = await waitForRedactions(guest, room.roomId, 5);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 4);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const repeated = await waitForLogLine(stack(), posted.messageId, 'notification handled', 5);

		const own = redactions.filter(({ sender }) => sender === guest.user.matrix.userId);
		expect(own.map(({ redacts }) => redacts).sort()).toEqual(
			shown.map(({ eventId }) => eventId).sort()
		);
		expect(own.every(({ content }) => content[MARK] === true)).toBe(true);
		expect(redactions.filter(({ sender }) => sender === room.ghostUserId)).toHaveLength(1);
		expect(
			(await guest.user.matrix.fetchMessageContents(room.roomId, guest.user.matrix.userId)).map(
				({ content }) => content
			)
		).toEqual([{}, {}, {}, {}]);
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([]);
		expect(handled).toMatchObject({
			outcome: 'deleted',
			eventsRedacted: 4,
			reactionsHidden: 1,
			roomId: room.roomId
		});
		expect(repeated).toMatchObject({ outcome: 'duplicate' });
	});

	it("takes their message away from a group's portal room, redacted in their name, and the reactions to it taken back", async () => {
		const { guest, chat, roomId, grace } = await startGroup(stack(), 'dan');
		const posted = await stack().simulator.postMessage(
			chat.id,
			guest.teamsUserId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const [text] = await waitForOwnEvents(guest, roomId, 1);
		await stack().simulator.addReaction(chat.id, posted.messageId, grace.id, '👍');
		const [reaction] = await waitForReactions(guest, roomId, 1);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForRedactions(guest, roomId, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		expect(redactions).toEqual([
			expect.objectContaining({ sender: guest.user.matrix.userId, redacts: text?.eventId }),
			expect.objectContaining({ sender: reaction?.sender, redacts: reaction?.eventId })
		]);
		expect(redactions[0]?.content[MARK]).toBe(true);
		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 1, reactionsHidden: 1 });
	});

	it('leaves the deletion of a message its ghost posted before they linked to that ghost', async () => {
		const eli = await linkGuestWithSubscription(stack(), 'eli');
		const fay = await addPartnerGuest(stack(), 'fay');
		const chat = await stack().simulator.createChat('oneOnOne', [eli.teamsUserId, fay.teamsUserId]);
		const posted = await stack().simulator.postMessage(
			chat.id,
			fay.teamsUserId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const room = await joinPortalRoom(eli);
		const [before] = await waitForContents(eli, room, 1);
		await linkAddedGuest(stack(), fay);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForRedactions(eli, room.roomId, 1);

		expect(redactions).toEqual([
			expect.objectContaining({ sender: room.ghostUserId, redacts: before?.eventId })
		]);
		expect(redactions[0]?.content[MARK]).toBeUndefined();
	});
});

describe('a reaction a linked internal user makes in Teams', () => {
	const stack = useStack({ internalUsers: ['gil', 'hal'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("shows in a 1:1's portal room under their own account, once, comes back to Teams no more, and goes when they take it back", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gil', 'Uma');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);

		// A legacy type, which the room shows as its emoji.
		await stack().simulator.addReaction(chat.id, posted.messageId, guest.teamsUserId, 'like');
		const [reaction, ...others] = await waitForReactions(guest, room.roomId, 1);
		// Graph repeats a notification it saw no answer to: the reaction is not shown again.
		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);
		// What the internal user writes in Twake Chat is queued after anything the bridge would have
		// queued before it: once it reached Teams, the reaction is known to be left out of the queue.
		const asked = await guest.user.matrix.sendText(room.roomId, 'Depuis Twake Chat');
		await waitForTeamsCopy(stack(), chat.id, guest, asked);

		expect(others).toEqual([]);
		expect(reaction).toEqual({
			eventId: expect.any(String),
			sender: guest.user.matrix.userId,
			relatesTo: shown?.eventId,
			key: '👍'
		});
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toHaveLength(1);
		expect(await fetchSendState(stack().databaseUrl, reaction?.eventId ?? '')).toBeNull();

		await stack().simulator.removeReaction(chat.id, posted.messageId, guest.teamsUserId, 'like');
		const [redaction] = await waitForRedactions(guest, room.roomId, 1);

		expect(redaction).toMatchObject({
			sender: guest.user.matrix.userId,
			redacts: reaction?.eventId
		});
		expect(redaction?.content[MARK]).toBe(true);
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([]);
	});

	it("shows in a group's portal room under their own account, once, and goes when they take it back", async () => {
		const { guest, chat, roomId, greeting } = await startGroup(stack(), 'hal');

		await stack().simulator.addReaction(chat.id, greeting.messageId, guest.teamsUserId, '👍');
		const [reaction, ...others] = await waitForReactions(guest, roomId, 1);
		await stack().simulator.repeatNotification(chat.id, greeting.messageId);
		await waitForLogLine(stack(), greeting.messageId, 'notification handled', 3);
		const asked = await guest.user.matrix.sendText(roomId, 'Depuis Twake Chat');
		await waitForTeamsCopy(stack(), chat.id, guest, asked);

		expect(others).toEqual([]);
		expect(reaction).toEqual({
			eventId: expect.any(String),
			sender: guest.user.matrix.userId,
			relatesTo: greeting.eventId,
			key: '👍'
		});
		expect(await guest.user.matrix.fetchReactions(roomId)).toHaveLength(1);
		expect(await fetchSendState(stack().databaseUrl, reaction?.eventId ?? '')).toBeNull();

		await stack().simulator.removeReaction(chat.id, greeting.messageId, guest.teamsUserId, '👍');
		const [redaction] = await waitForRedactions(guest, roomId, 1);

		expect(redaction).toMatchObject({
			sender: guest.user.matrix.userId,
			redacts: reaction?.eventId
		});
		expect(redaction?.content[MARK]).toBe(true);
		expect(await guest.user.matrix.fetchReactions(roomId)).toEqual([]);
	});
});

// A linked internal user in a group chat with two Teams users without a link, whose portal room
// they joined once the first message of the chat opened it, which Grace wrote.
interface StartedGroup {
	readonly guest: LinkedGuest;
	readonly chat: CreatedChat;
	readonly roomId: string;
	readonly grace: TeamsUser;
	readonly greeting: { readonly messageId: string; readonly eventId: string };
}

async function startGroup(stack: Stack, internalUser: string): Promise<StartedGroup> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const [grace, hedy] = [await addTeamsUser(stack, 'Grace'), await addTeamsUser(stack, 'Hedy')];
	const chat = await stack.simulator.createChat(
		'group',
		[grace.id, hedy.id, guest.teamsUserId],
		'Projet'
	);
	const text = stack.logGuard.makeCanary();
	const { messageId } = await stack.simulator.postMessage(chat.id, grace.id, `<p>${text}</p>`);
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	const eventId = await waitForValue(async () => {
		const messages = await guest.user.matrix.fetchRoomMessages(invite.roomId);
		return messages.find(({ body }) => body === text)?.eventId ?? null;
	}, "Grace's message");
	return { guest, chat, roomId: invite.roomId, grace, greeting: { messageId, eventId } };
}

// The internal user's own m.room.message events in the room, once there are as many as expected.
async function waitForOwnEvents(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineContent[]> {
	return waitForValue(async () => {
		const own = await guest.user.matrix.fetchMessageContents(roomId, guest.user.matrix.userId);
		return own.length >= expected ? own : null;
	}, `${expected} event(s) of the internal user`);
}

// The room's reactions that were not redacted, once there are as many as expected.
async function waitForReactions(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineReaction[]> {
	return waitForValue(async () => {
		const reactions = await guest.user.matrix.fetchReactions(roomId);
		return reactions.length >= expected ? reactions : null;
	}, `${expected} reaction(s) in the portal room`);
}

// The room's redactions, once there are as many as expected.
async function waitForRedactions(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineRedaction[]> {
	return waitForValue(async () => {
		const redactions = await guest.user.matrix.fetchRedactions(roomId);
		return redactions.length >= expected ? redactions : null;
	}, `${expected} redaction(s) in the portal room`);
}
