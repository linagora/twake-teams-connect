import { afterEach, describe, expect, it } from 'vitest';

import { setTimeout as sleep } from 'node:timers/promises';

import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { waitForLogLine } from './harness/log-lines.js';
import type { TimelineContent, TimelineRedaction } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	startGroup,
	waitForContents,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForLeave,
	waitForNotices,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { countFileUrls, fetchSendState, fetchSentReactionEvents } from './harness/postgres.js';
import type { CreatedChat } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest, type LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The field the bridge sets in each event it sends in an internal user's name, which keeps the
// event from going back to Teams.
const MARK = 'com.linagora.twake_teams_connect.double_puppet';

const EDIT_NOT_SHOWN =
	'Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir.';

describe('an edit in Teams of a message an internal user sent from Twake Chat', () => {
	const stack = useStack({
		internalUsers: ['abe', 'bea', 'cal', 'dee', 'nia', 'owen', 'uma', 'val']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("replaces its text in a 1:1's portal room, in its author's name, once, and does not go back to Teams", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'abe', 'Rosa');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const first = stack().logGuard.makeCanary();
		const second = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(room.roomId, first);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.editMessage(chat.id, sent, `<p>${second}</p>`);
		const events = await waitForOwnEvents(guest, room.roomId, 2);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		// Graph repeats a notification it saw no answer to: the edit is not shown again.
		await stack().simulator.repeatNotification(chat.id, sent);
		await waitForLogLine(stack(), sent, 'notification handled', 3);
		await expectNothingSentToTeams(stack(), guest, room.roomId, events[1]?.eventId ?? '');

		expect(events[1]?.content).toEqual({
			msgtype: 'm.text',
			body: `* ${second}`,
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: asked },
			[MARK]: true
		});
		expect(handled).toMatchObject({ outcome: 'edited', eventId: asked });
		expect(await fetchOwnEvents(guest, room.roomId)).toHaveLength(3);
	});

	it("replaces its text in a group's portal room, in its author's name, once, and does not go back to Teams", async () => {
		const { guest, chat, roomId } = await startGroup(stack(), 'bea');
		const first = stack().logGuard.makeCanary();
		const second = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(roomId, first);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.editMessage(chat.id, sent, `<p>${second}</p>`);
		const events = await waitForOwnEvents(guest, roomId, 2);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		await stack().simulator.repeatNotification(chat.id, sent);
		await waitForLogLine(stack(), sent, 'notification handled', 3);
		await expectNothingSentToTeams(stack(), guest, roomId, events[1]?.eventId ?? '');

		expect(events[1]?.content).toMatchObject({
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: asked },
			[MARK]: true
		});
		expect(handled).toMatchObject({ outcome: 'edited', eventId: asked });
		expect(await fetchOwnEvents(guest, roomId)).toHaveLength(3);
	});

	it('answers with a notice in reply, as for a Teams user, when the room shows no text of it, as an image sent from Twake Chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cal', 'Pia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const url = await guest.user.matrix.uploadMedia(PNG, 'image/png', 'photo.png');
		const image = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: stack().logGuard.makeCanary(),
			filename: 'photo.png',
			url,
			info: { mimetype: 'image/png', size: PNG.length }
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, image);

		await stack().simulator.editMessage(chat.id, sent, '<p>Une légende</p>');
		const skipped = await waitForLogLine(stack(), sent, 'edit not shown', 1);
		const [notice, ...others] = await waitForNotices(stack(), guest, room);

		expect(skipped).toMatchObject({ reason: 'text not shown', eventId: image });
		expect([notice?.body, notice?.inReplyTo]).toEqual([EDIT_NOT_SHOWN, image]);
		expect(others).toEqual([]);
		expect(await fetchOwnEvents(guest, room.roomId)).toHaveLength(1);
	});

	it('shows nothing of it, nor a notice, once its author deleted the message in Twake Chat, whose event no replacement can change', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dee', 'Wes');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		// Their deletion stays in Twake Chat: the bot tells them so, in reply to the message.
		await guest.user.matrix.redact(room.roomId, asked);
		await waitForNotices(stack(), guest, room);

		await stack().simulator.editMessage(chat.id, sent, `<p>${stack().logGuard.makeCanary()}</p>`);
		const skipped = await waitForLogLine(stack(), sent, 'edit not shown', 1);
		const notices = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);

		expect(skipped).toMatchObject({ reason: 'event redacted', eventId: asked });
		expect(notices.map(({ body }) => body)).not.toContain(EDIT_NOT_SHOWN);
		expect((await fetchOwnEvents(guest, room.roomId)).map(({ content }) => content)).toEqual([{}]);
	});

	it("replaces its text while its author's link is broken, since Microsoft's refusal takes nothing of the account the bridge acts as in Twake Chat", async () => {
		const { author, chat, roomId } = await startSharedGroup(stack(), 'nia', 'owen');
		const asked = await author.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, author, asked);
		await breakLink(stack(), author, roomId);

		const second = stack().logGuard.makeCanary();
		await stack().simulator.editMessage(chat.id, sent, `<p>${second}</p>`);
		const events = await waitForOwnEvents(author, roomId, 3);

		expect(events[2]?.content).toMatchObject({
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: asked },
			[MARK]: true
		});
	});

	it("changes nothing once its author's link ended, which leaves no account to act as", async () => {
		const { author, chat, roomId } = await startSharedGroup(stack(), 'uma', 'val');
		const asked = await author.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, author, asked);
		await askBot(stack(), author.user, author.roomId, 'unlink');

		await stack().simulator.editMessage(chat.id, sent, `<p>${stack().logGuard.makeCanary()}</p>`);
		const skipped = await waitForLogLine(stack(), sent, 'edit not shown', 1);

		expect(skipped).toMatchObject({ reason: 'author not linked', eventId: asked });
		expect(await fetchOwnEvents(author, roomId)).toHaveLength(1);
	});
});

describe('a deletion in Teams of a message an internal user sent from Twake Chat', () => {
	const stack = useStack({
		internalUsers: ['eli', 'fay', 'gus', 'hal', 'ida', 'kit', 'pat', 'quin', 'rae', 'sol']
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("takes it away from a 1:1's portal room, its text and the replacement of its text redacted in its author's name, once, with nothing said to them and nothing sent to Teams", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'eli', 'Sia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		await stack().simulator.editMessage(chat.id, sent, `<p>${stack().logGuard.makeCanary()}</p>`);
		const [, replacement] = await waitForOwnEvents(guest, room.roomId, 2);

		await stack().simulator.deleteMessage(chat.id, sent);
		const redactions = await waitForRedactions(guest, room.roomId, 2);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 3);
		await stack().simulator.deleteMessage(chat.id, sent);
		const repeated = await waitForLogLine(stack(), sent, 'notification handled', 4);
		await expectNothingSentToTeams(stack(), guest, room.roomId, null);

		expect(redactions.map(({ sender, redacts }) => [sender, redacts]).sort()).toEqual(
			[
				[guest.user.matrix.userId, asked],
				[guest.user.matrix.userId, replacement?.eventId]
			].sort()
		);
		expect(redactions.every(({ content }) => content[MARK] === true)).toBe(true);
		expect(
			(await fetchOwnEvents(guest, room.roomId)).slice(0, 2).map(({ content }) => content)
		).toEqual([{}, {}]);
		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 2, roomId: room.roomId });
		expect(repeated).toMatchObject({ outcome: 'duplicate' });
	});

	it('leaves it gone from the portal room when its author undoes the deletion in Teams, which brings back no event', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'kit', 'Zoe');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		await stack().simulator.deleteMessage(chat.id, sent);
		await waitForRedactions(guest, room.roomId, 1);

		await stack().simulator.undoMessageDeletion(chat.id, sent);
		const undone = await waitForLogLine(stack(), sent, 'notification handled', 3);
		await expectNothingSentToTeams(stack(), guest, room.roomId, null);

		expect(undone).toMatchObject({ outcome: 'unsupported' });
		expect((await fetchOwnEvents(guest, room.roomId)).map(({ content }) => content)).toEqual([
			{},
			expect.objectContaining({ body: 'Depuis Twake Chat' })
		]);
	});

	it("takes it away from a group's portal room, redacted in its author's name, and says nothing to them", async () => {
		const { guest, chat, roomId } = await startGroup(stack(), 'fay');
		const asked = await guest.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.deleteMessage(chat.id, sent);
		const [redaction, ...others] = await waitForRedactions(guest, roomId, 1);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		await expectNothingSentToTeams(stack(), guest, roomId, null);

		expect(others).toEqual([]);
		expect(redaction).toMatchObject({ sender: guest.user.matrix.userId, redacts: asked });
		expect(redaction?.content[MARK]).toBe(true);
		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 1 });
	});

	it("takes it away while its author's link is broken, since the bridge acts as the account all the same", async () => {
		const { author, chat, roomId } = await startSharedGroup(stack(), 'pat', 'quin');
		const asked = await author.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, author, asked);
		await breakLink(stack(), author, roomId);

		await stack().simulator.deleteMessage(chat.id, sent);
		const [redaction] = await waitForRedactions(author, roomId, 1);

		expect(redaction).toMatchObject({ sender: author.user.matrix.userId, redacts: asked });
		expect(redaction?.content[MARK]).toBe(true);
	});

	it("leaves it in the room once its author's link ended, which leaves no account to act as, but ends its file URL", async () => {
		const { author, chat, roomId } = await startSharedGroup(stack(), 'rae', 'sol');
		const bytes = Buffer.from('%PDF-1.4\n% A file an internal user sent from Twake Chat.\n%%EOF\n');
		const url = await author.user.matrix.uploadMedia(bytes, 'application/pdf', 'devis.pdf');
		const asked = await author.user.matrix.sendMessage(roomId, {
			msgtype: 'm.file',
			body: 'devis.pdf',
			filename: 'devis.pdf',
			url,
			info: { mimetype: 'application/pdf', size: bytes.length }
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, author, asked);
		await askBot(stack(), author.user, author.roomId, 'unlink');

		await stack().simulator.deleteMessage(chat.id, sent);
		const skipped = await waitForLogLine(stack(), sent, 'event not redacted', 1);
		await waitUntil(
			async () => (await countFileUrls(stack().databaseUrl, asked)) === 0,
			"the file's URL to end"
		);

		expect(skipped).toMatchObject({ reason: 'author not linked', eventId: asked });
		expect(await author.user.matrix.fetchRedactions(roomId)).toEqual([]);
		expect(await fetchOwnEvents(author, roomId)).toHaveLength(1);
	});

	it("ends the file URL of a file it sent from Twake Chat, which the transactions endpoint leaves to the bridge since the redaction it makes in its author's name carries its mark", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ida', 'Lou');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const bytes = Buffer.from('%PDF-1.4\n% A file an internal user sent from Twake Chat.\n%%EOF\n');
		const url = await guest.user.matrix.uploadMedia(bytes, 'application/pdf', 'devis.pdf');
		const asked = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.file',
			body: 'devis.pdf',
			filename: 'devis.pdf',
			url,
			info: { mimetype: 'application/pdf', size: bytes.length }
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		expect(await countFileUrls(stack().databaseUrl, asked)).toBe(1);

		await stack().simulator.deleteMessage(chat.id, sent);
		await waitUntil(
			async () => (await countFileUrls(stack().databaseUrl, asked)) === 0,
			"the file's URL to end"
		);
		const [redaction] = await waitForRedactions(guest, room.roomId, 1);

		expect(redaction).toMatchObject({ sender: guest.user.matrix.userId, redacts: asked });
	});

	it("has the bridge bot redact the message a person's ghost posted in a group before they linked, since their ghost left the room when they linked", async () => {
		const gus = await linkGuestWithSubscription(stack(), 'gus');
		const hal = await addPartnerGuest(stack(), 'hal');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const chat = await stack().simulator.createChat(
			'group',
			[gus.teamsUserId, hal.teamsUserId, hedy.id],
			'Projet'
		);
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, hal.teamsUserId, `<p>${text}</p>`);
		const invite = await waitForInvite(gus);
		await gus.user.matrix.joinRoom(invite.roomId);
		const before = await waitForValue(async () => {
			const messages = await gus.user.matrix.fetchRoomMessages(invite.roomId);
			return messages.find(({ body }) => body === text) ?? null;
		}, "the ghost's message in the portal room");
		await linkAddedGuest(stack(), hal);
		// Its next message has the room follow the chat's members: the ghost of the person who linked
		// leaves.
		await stack().simulator.postMessage(chat.id, hedy.id, '<p>Bonjour</p>');
		await waitForLeave(
			gus.user.matrix,
			invite.roomId,
			`@teams_${hal.teamsUserId.toLowerCase()}:localhost`
		);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForRedactions(gus, invite.roomId, 1);

		expect(redactions).toEqual([
			expect.objectContaining({ sender: stack().botUserId, redacts: before.eventId })
		]);
		expect(redactions[0]?.content[MARK]).toBeUndefined();
		const shown = await gus.user.matrix.fetchRoomMessages(invite.roomId);
		expect(shown.find(({ eventId }) => eventId === before.eventId)?.body).toBeNull();
	});
});

describe('a reaction an internal user set from Twake Chat, which its message no longer lists in Teams', () => {
	// A short time, which serves tests: the bridge keeps a reaction it set less than that long ago
	// in the room while its message does not list it.
	const LISTING_SECONDS = 3;
	const stack = useStack({
		internalUsers: ['ivy', 'jay', 'kim', 'lea', 'mia'],
		env: { REACTION_LISTING_SECONDS: String(LISTING_SECONDS) }
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("goes from a 1:1's portal room, redacted in its author's name, once its message no longer lists it, its record goes, and nothing goes back to Teams", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ivy', 'Vic');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		await waitForReactionSet(stack(), reaction);
		// The bridge reads the message its own reaction changed, which lists it.
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		// Teams has had the time to list a reaction by now: nothing is left aside.
		await sleep((LISTING_SECONDS + 1) * 1_000);

		await stack().simulator.removeReaction(chat.id, posted.messageId, guest.teamsUserId, '👍');
		const [redaction, ...others] = await waitForRedactions(guest, room.roomId, 1);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);
		await expectNothingSentToTeams(stack(), guest, room.roomId, redaction?.eventId ?? null);

		expect(others).toEqual([]);
		expect(redaction).toMatchObject({ sender: guest.user.matrix.userId, redacts: reaction });
		expect(redaction?.content[MARK]).toBe(true);
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([]);
		expect(await fetchSentReactionEvents(stack().databaseUrl)).not.toContain(reaction);
		expect(handled).toMatchObject({ outcome: 'reactions', reactionsHidden: 1 });
		expect(findPostponements(stack(), posted.messageId)).toEqual([]);
	});

	it("goes from a group's portal room, redacted in its author's name, once its message no longer lists it", async () => {
		const { guest, chat, roomId, greeting } = await startGroup(stack(), 'jay');
		const reaction = await guest.user.matrix.sendReaction(roomId, greeting.eventId, '👍');
		await waitForReactionSet(stack(), reaction);
		await waitForLogLine(stack(), greeting.messageId, 'notification handled', 2);
		await sleep((LISTING_SECONDS + 1) * 1_000);

		await stack().simulator.removeReaction(chat.id, greeting.messageId, guest.teamsUserId, '👍');
		const [redaction, ...others] = await waitForRedactions(guest, roomId, 1);
		await expectNothingSentToTeams(stack(), guest, roomId, redaction?.eventId ?? null);

		expect(others).toEqual([]);
		expect(redaction).toMatchObject({ sender: guest.user.matrix.userId, redacts: reaction });
		expect(redaction?.content[MARK]).toBe(true);
		expect(await guest.user.matrix.fetchReactions(roomId)).toEqual([]);
		expect(await fetchSentReactionEvents(stack().databaseUrl)).not.toContain(reaction);
	});

	it('stays in the room while its message does not list it yet, which is read again once Teams had the time to list it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'kim', 'Wil');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		// A read that comes just after the reaction was set lists none yet.
		await stack().simulator.holdReactionsListing(chat.id, posted.messageId);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');

		const postponed = await waitForLogLine(stack(), posted.messageId, 'notification postponed', 1);
		// By the time the message is read again, Teams lists it: released at once, before that read.
		await stack().simulator.releaseReactionsListing(chat.id, posted.messageId);
		const keptReactions = await guest.user.matrix.fetchReactions(room.roomId);
		const keptRedactions = await guest.user.matrix.fetchRedactions(room.roomId);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		expect(postponed).toMatchObject({ reason: 'reaction not listed yet' });
		expect(keptReactions.map(({ eventId }) => eventId)).toEqual([reaction]);
		expect(keptRedactions).toEqual([]);
		// The wait ends when the time to list it does, so that one postponement is all there is.
		expect(findPostponements(stack(), posted.messageId)).toHaveLength(1);
		expect(handled).toMatchObject({ outcome: 'unsupported' });
		expect(
			(await guest.user.matrix.fetchReactions(room.roomId)).map(({ eventId }) => eventId)
		).toEqual([reaction]);
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toEqual([]);
		expect(await fetchSentReactionEvents(stack().databaseUrl)).toContain(reaction);
	});

	it('goes from the room once Teams had the time to list it and its message still does not', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'lea', 'Xan');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		await stack().simulator.holdReactionsListing(chat.id, posted.messageId);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');

		await waitForLogLine(stack(), posted.messageId, 'notification postponed', 1);
		const keptReactions = await guest.user.matrix.fetchReactions(room.roomId);
		const [redaction] = await waitForRedactions(guest, room.roomId, 1);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		expect(keptReactions.map(({ eventId }) => eventId)).toEqual([reaction]);
		expect(redaction).toMatchObject({ sender: guest.user.matrix.userId, redacts: reaction });
		expect(handled).toMatchObject({ outcome: 'reactions', reactionsHidden: 1 });
		expect(await guest.user.matrix.fetchReactions(room.roomId)).toEqual([]);
		expect(await fetchSentReactionEvents(stack().databaseUrl)).not.toContain(reaction);
	});

	it('goes at once, whatever its age, with the message its Teams author deletes, which lists none for good', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'mia', 'Yul');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown?.eventId ?? '', '👍');
		await waitForReactionSet(stack(), reaction);
		await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redactions = await waitForRedactions(guest, room.roomId, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		const own = redactions.filter(({ sender }) => sender === guest.user.matrix.userId);
		expect(own).toEqual([expect.objectContaining({ redacts: reaction })]);
		expect(own[0]?.content[MARK]).toBe(true);
		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 1, reactionsHidden: 1 });
		expect(findPostponements(stack(), posted.messageId)).toEqual([]);
		expect(await fetchSentReactionEvents(stack().databaseUrl)).not.toContain(reaction);
	});
});

// A group chat of two linked internal users and a Teams user without a link, whose portal room the
// first, the author, joined once the Teams user's first message opened it.
interface SharedGroup {
	readonly author: LinkedGuest;
	readonly chat: CreatedChat;
	readonly roomId: string;
}

async function startSharedGroup(
	stack: Stack,
	authorName: string,
	otherName: string
): Promise<SharedGroup> {
	const author = await linkGuestWithSubscription(stack, authorName);
	const other = await linkGuestWithSubscription(stack, otherName);
	const tess = await addTeamsUser(stack, 'Tess');
	const chat = await stack.simulator.createChat(
		'group',
		[tess.id, author.teamsUserId, other.teamsUserId],
		'Projet'
	);
	await stack.simulator.postMessage(chat.id, tess.id, '<p>Bonjour</p>');
	const invite = await waitForInvite(author);
	await author.user.matrix.joinRoom(invite.roomId);
	return { author, chat, roomId: invite.roomId };
}

// Breaks the internal user's link: Microsoft refuses its refresh once the sessions are revoked, which
// no pass of the inbox may hold an access token of, and their next message uses it. The other
// internal user's link reads what follows.
async function breakLink(stack: Stack, guest: LinkedGuest, roomId: string): Promise<void> {
	await waitForInboxPassToEnd(stack);
	await stack.simulator.revokeRefreshTokens(guest.teamsUserId);
	await guest.user.matrix.sendText(roomId, stack.logGuard.makeCanary());
	await waitForBotMessage(stack, guest.user, guest.roomId, LINK_BROKEN_NOTICE);
}

// Once the bridge set the reaction in Teams and recorded it.
async function waitForReactionSet(stack: Stack, reactionEventId: string): Promise<void> {
	await waitUntil(
		async () => (await fetchSendState(stack.databaseUrl, reactionEventId)) === 'sent',
		'the reaction set in Teams'
	);
}

// The times the bridge left the notifications of the Teams message for a later attempt.
function findPostponements(stack: Stack, messageId: string): unknown[] {
	return parseLogLines(stack.bridge.process).filter(
		(line) => line['msg'] === 'notification postponed' && line['messageId'] === messageId
	);
}

// The internal user's own m.room.message events in the room, oldest first.
async function fetchOwnEvents(guest: LinkedGuest, roomId: string): Promise<TimelineContent[]> {
	return guest.user.matrix.fetchMessageContents(roomId, guest.user.matrix.userId);
}

// The internal user's own m.room.message events, once there are as many as expected.
async function waitForOwnEvents(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineContent[]> {
	return waitForValue(async () => {
		const own = await fetchOwnEvents(guest, roomId);
		return own.length >= expected ? own : null;
	}, `${expected} event(s) of the internal user`);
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

// What the internal user writes in Twake Chat is queued after anything the bridge would have queued
// before it: once it reached Teams, what the bridge sent in their name, which the transactions
// endpoint leaves out, is known not to have been queued, and no notice came of it, as one tells a
// message of theirs that did not reach Teams. The event, when given, has no entry in the queue.
async function expectNothingSentToTeams(
	stack: Stack,
	guest: LinkedGuest,
	roomId: string,
	eventId: string | null
): Promise<void> {
	const asked = await guest.user.matrix.sendText(roomId, 'Depuis Twake Chat');
	await waitUntil(
		async () => (await fetchSendState(stack.databaseUrl, asked)) === 'sent',
		'the message that follows sent'
	);
	if (eventId !== null) expect(await fetchSendState(stack.databaseUrl, eventId)).toBeNull();
	expect(await guest.user.matrix.fetchNotices(roomId, stack.botUserId)).toEqual([]);
}
