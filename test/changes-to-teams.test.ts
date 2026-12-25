import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { findLogLines, waitForLogLine, waitForLogLines } from './harness/log-lines.js';
import { parseLogLines } from './harness/log-guard.js';
import {
	FRENCH_OPENING_NOTICE,
	FRENCH_OPENING_NOTICE_EDITS_CROSS,
	type TimelineContent
} from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	changePowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	startGroup,
	waitForContents,
	waitForInvite,
	waitForNotices,
	waitForRoomMessages,
	waitForTeamsCopy,
	type JoinedRoom
} from './harness/portal-rooms.js';
import { fetchSendState, leaveSendInFlight } from './harness/postgres.js';
import type { ChatMessage, CreatedChat, MessageTimes, PastedImage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// The field the bridge sets in each event it sends in an internal user's name, which keeps the
// event from going back to Teams.
const MARK = 'com.linagora.twake_teams_connect.double_puppet';

const EDIT_NOT_SENT =
	'Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé.';
const DELETION_NOT_SENT =
	'Ce message n’a pas été supprimé dans Teams : vos interlocuteurs Teams le voient toujours.';
const SEND_UNKNOWN =
	'Teams n’a pas confirmé ce message : vérifiez dans Teams s’il est arrivé. La passerelle ne le renvoie pas, pour ne pas le doubler.';

describe('an edit or a deletion an internal user makes in Twake Chat, where the tenant consented to the bridge making it in Teams', () => {
	const stack = useStack({
		internalUsers: [
			'abe',
			'bea',
			'cal',
			'dee',
			'eli',
			'fay',
			'gus',
			'hal',
			'ida',
			'jon',
			'kim',
			'lea',
			'max',
			'nia',
			'oli',
			'pia',
			'quin',
			'rae',
			'sam',
			'tia'
		]
	});
	beforeAll(async () => {
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a fault or a consent a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});

	it("replaces the text of its Teams message from the link's account at each edit, even two sent at once, and shows in the portal room no edit the bridge made itself", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'abe', 'Rosa');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		const first = stack().logGuard.makeCanary();
		const second = stack().logGuard.makeCanary();

		// The bridge sends a chat's messages a second and a bit apart: the notification of the first
		// edit comes between the two calls, and must not put the first text back in the room over the
		// second.
		await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, first));
		await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, second));
		const edited = await waitForTeamsText(stack(), chat.id, sent, second);
		const handled = await waitForLogLines(stack(), sent, 'notification handled', 3);
		const times = await fetchTimes(stack(), chat.id, sent);

		expect(edited).toMatchObject({
			fromId: guest.teamsUserId,
			body: { contentType: 'html', content: `<p>${second}</p>` }
		});
		expect(times.lastEditedDateTime).not.toBeNull();
		expect(times.deletedDateTime).toBeNull();
		expect(await listTeamsMessagesOf(stack(), chat.id, guest)).toHaveLength(1);
		expect(handled.map((line) => line['outcome'])).not.toContain('edited');
		expect(findLogLines(stack(), 'messageId', sent, 'message edited in Teams')).toHaveLength(2);
		// The original, and the two replacements of the internal user, and nothing the bridge made.
		expect(await fetchOwnEvents(guest, room.roomId)).toHaveLength(3);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("deletes its Teams message from the link's account, and the portal room redacts nothing more when the notification of the deletion comes", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'bea', 'Sia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		const redaction = await guest.user.matrix.redact(room.roomId, asked);
		const times = await waitForDeletion(stack(), chat.id, sent);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		const redactions = await guest.user.matrix.fetchRedactions(room.roomId);

		expect(times.deletedDateTime).not.toBeNull();
		expect(handled).toMatchObject({ outcome: 'duplicate' });
		expect(redactions.map(({ sender, redacts }) => [sender, redacts])).toEqual([
			[guest.user.matrix.userId, asked]
		]);
		expect(await fetchSendState(stack().databaseUrl, redaction)).toBe('sent');
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it("edits and then deletes its Teams message in a group chat, from the link's account", async () => {
		const { guest, chat, roomId } = await startGroup(stack(), 'cal');
		const asked = await guest.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		const edited = stack().logGuard.makeCanary();

		await guest.user.matrix.sendMessage(roomId, makeEdit(asked, edited));
		await waitForTeamsText(stack(), chat.id, sent, edited);
		await guest.user.matrix.redact(roomId, asked);
		const times = await waitForDeletion(stack(), chat.id, sent);
		await waitForLogLine(stack(), sent, 'notification handled', 3);

		expect(times.lastEditedDateTime).not.toBeNull();
		expect(times.deletedDateTime).not.toBeNull();
		expect(await guest.user.matrix.fetchNotices(roomId, stack().botUserId)).toEqual([]);
		expect(await guest.user.matrix.fetchRedactions(roomId)).toHaveLength(1);
	});

	it('keeps the quote of a reply when its text is edited', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dee', 'Wes');
		const question = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une question</p>'
		);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const reply = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.text',
			body: `> <${room.ghostUserId}> Une question\n\nLa réponse`,
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, reply);
		const edited = stack().logGuard.makeCanary();

		await guest.user.matrix.sendMessage(room.roomId, makeEdit(reply, edited));
		const message = await waitForTeamsText(stack(), chat.id, sent, edited);

		expect(message.quotedMessageIds).toEqual([question.messageId]);
		expect(message.body.content).toBe(
			`<attachment id="${question.messageId}"></attachment><p>${edited}</p>`
		);
	});

	it('keeps the image of a message whose caption is edited, once in Teams and once in the portal room', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'eli', 'Zoe');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const url = await guest.user.matrix.uploadMedia(PNG, 'image/png', 'photo.png');
		const info = { mimetype: 'image/png', size: PNG.length };
		const image = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: stack().logGuard.makeCanary(),
			filename: 'photo.png',
			url,
			info
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, image);
		const caption = stack().logGuard.makeCanary();

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: `* ${caption}`,
			filename: 'photo.png',
			url,
			info,
			'm.new_content': { msgtype: 'm.image', body: caption, filename: 'photo.png', url, info },
			'm.relates_to': { rel_type: 'm.replace', event_id: image }
		});
		const message = await waitForTeamsText(stack(), chat.id, sent, caption);
		await waitForLogLine(stack(), sent, 'notification handled', 2);

		expect(message.images).toEqual([{ contentType: 'image/png', base64: PNG.toString('base64') }]);
		expect(message.body.content).toMatch(new RegExp(`^<p>${caption}</p><img src="[^"]+"`));
		expect(await listImageEvents(guest, room.roomId)).toHaveLength(1);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('crosses the next change once the tenant consents, with no restart, and gets the notice of #160 again once it takes the consent back', async () => {
		const partner = stack().teams.partner.id;
		const { guest, teamsUser, chat } = await startChat(stack(), 'fay', 'Ana');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const before = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(room.roomId, before);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.setEditConsent(partner, false);
		await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, stack().logGuard.makeCanary())
		);
		const [refused] = await waitForNotices(stack(), guest, room, 1);
		const unchanged = await findTeamsMessage(stack(), chat.id, sent);

		await stack().simulator.setEditConsent(partner, true);
		const second = stack().logGuard.makeCanary();
		await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, second));
		await waitForTeamsText(stack(), chat.id, sent, second);

		await stack().simulator.setEditConsent(partner, false);
		await guest.user.matrix.redact(room.roomId, asked);
		const notices = await waitForNotices(stack(), guest, room, 2);
		const kept = await fetchTimes(stack(), chat.id, sent);

		expect([refused?.body, refused?.inReplyTo]).toEqual([EDIT_NOT_SENT, asked]);
		expect(unchanged.body).toEqual({ contentType: 'text', content: before });
		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SENT, asked],
			[DELETION_NOT_SENT, asked]
		]);
		expect(kept.deletedDateTime).toBeNull();
	});

	it('answers an edit and a deletion that Teams refuses with the notice of #160, and changes nothing in Teams', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gus', 'Ben');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const before = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(room.roomId, before);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		await stack().simulator.scriptFaults('editMessage', [{ kind: 'forbidden' }]);
		await stack().simulator.scriptFaults('deleteMessage', [{ kind: 'forbidden' }]);

		await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, stack().logGuard.makeCanary())
		);
		// An event redacted before the edit's turn has no edit left to refuse: the deletion goes once
		// the edit has ended.
		await waitForNotices(stack(), guest, room, 1);
		await guest.user.matrix.redact(room.roomId, asked);
		const notices = await waitForNotices(stack(), guest, room, 2);
		const message = await findTeamsMessage(stack(), chat.id, sent);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SENT, asked],
			[DELETION_NOT_SENT, asked]
		]);
		expect(message.body).toEqual({ contentType: 'text', content: before });
		expect((await fetchTimes(stack(), chat.id, sent)).deletedDateTime).toBeNull();
	});

	it('goes again when Teams throttles the edit, or acts on it and loses the answer, and says nothing of it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'hal', 'Eva');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		const first = stack().logGuard.makeCanary();
		const second = stack().logGuard.makeCanary();

		// The faults are taken in order by whichever edit calls next, so that the second is scripted
		// once the first edit has ended: a retry of the first would take it otherwise.
		await stack().simulator.scriptFaults('editMessage', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);
		const throttled = await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, first));
		await waitForTeamsText(stack(), chat.id, sent, first);
		await waitUntilSent(stack(), throttled);
		await stack().simulator.scriptFaults('editMessage', [{ kind: 'unanswered' }]);
		const lost = await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, second));
		await waitForTeamsText(stack(), chat.id, sent, second);
		await waitUntilSent(stack(), lost);

		expect(findLogLines(stack(), 'eventId', throttled, 'send postponed')).toHaveLength(1);
		expect(findLogLines(stack(), 'eventId', lost, 'send postponed')).toHaveLength(1);
		expect(await fetchSendState(stack().databaseUrl, throttled)).toBe('sent');
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
		expect(await fetchOwnEvents(guest, room.roomId)).toHaveLength(3);
	});

	it('deletes once, and says nothing, when Teams acts on the deletion and loses the answer', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ida', 'Tom');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		await stack().simulator.scriptFaults('deleteMessage', [{ kind: 'unanswered' }]);

		const redaction = await guest.user.matrix.redact(room.roomId, asked);
		await waitForDeletion(stack(), chat.id, sent);
		await waitUntilSent(stack(), redaction);

		expect(findLogLines(stack(), 'eventId', redaction, 'send postponed')).toHaveLength(1);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toHaveLength(1);
	});

	it('puts an edit that was left sending at a stop back in line, where a message would end unknown, and sends it again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'jon', 'Lin');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);
		const edit = await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, stack().logGuard.makeCanary())
		);
		await waitUntilSent(stack(), edit);
		await leaveSendInFlight(stack().databaseUrl, edit);

		// A second process starts, as when a pod replaces one that drains, and puts the edit back in
		// line. It plays Teams in its own memory, where the link's refresh token is unknown: if it takes
		// the edit it postpones it, and the stack's bridge sends it once it is due.
		const started = await stack().startExtraBridge({});
		let exitCode: number | null;
		try {
			await waitForValue(async () => {
				const hasPostponed = parseLogLines(started.process).some(
					(line) => line['eventId'] === edit && line['msg'] === 'send postponed'
				);
				return hasPostponed || (await fetchSendState(stack().databaseUrl, edit)) === 'sent'
					? true
					: null;
			}, 'the edit to be taken again');
		} finally {
			exitCode = await started.process.stop();
		}
		await waitForValue(
			async () => ((await fetchSendState(stack().databaseUrl, edit)) === 'sent' ? true : null),
			'the edit to be sent again',
			{ timeoutMs: 60_000 }
		);

		expect(exitCode).toBe(0);
		expect(findLogLines(stack(), 'messageId', sent, 'message edited in Teams')).toHaveLength(2);
		expect(
			parseLogLines(started.process).filter(
				(line) => line['eventId'] === edit && line['msg'] === 'message not sent'
			)
		).toEqual([]);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('edits the message after the one it changes, even when that message still waits to be sent', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'kim', 'Ugo');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendMessage', [
			{ kind: 'rate_limited', retryAfterSeconds: 2 }
		]);
		const edited = stack().logGuard.makeCanary();

		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const edit = await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, edited));
		const [message] = await waitForTeamsMessagesOf(stack(), chat.id, guest, 1);
		const sent = message?.id ?? '';
		await waitForTeamsText(stack(), chat.id, sent, edited);
		await waitUntilSent(stack(), edit);

		expect(await listTeamsMessagesOf(stack(), chat.id, guest)).toHaveLength(1);
		expect((await fetchTimes(stack(), chat.id, sent)).lastEditedDateTime).not.toBeNull();
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('edits and deletes a message quickly one after the other, in the order they came, and says nothing', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'lea', 'Vic');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		const edit = await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, stack().logGuard.makeCanary())
		);
		const redaction = await guest.user.matrix.redact(room.roomId, asked);
		const times = await waitForDeletion(stack(), chat.id, sent);
		await waitUntilSent(stack(), redaction);
		// The edit queued first goes first when its event is still there at its turn, and ends with no
		// word when the redaction came before it, which the pace of a chat's sends makes the usual case:
		// either way the message ends deleted, in Teams and in the room, and nothing is lost.
		const isEdited = (await fetchSendState(stack().databaseUrl, edit)) === 'sent';
		await waitForLogLines(stack(), sent, 'notification handled', isEdited ? 3 : 2);

		expect(times.lastEditedDateTime !== null).toBe(isEdited);
		expect(findLogLines(stack(), 'messageId', sent, 'message edited in Teams')).toHaveLength(
			isEdited ? 1 : 0
		);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
		expect(await guest.user.matrix.fetchRedactions(room.roomId)).toHaveLength(1);
	});

	it('answers the edit and the deletion of a message someone else wrote with the notice of #160, and touches nothing in Teams', async () => {
		const { author, other, chat, roomId } = await startSharedGroup(stack(), 'max', 'nia');
		const before = stack().logGuard.makeCanary();
		const asked = await author.user.matrix.sendText(roomId, before);
		const sent = await waitForTeamsCopy(stack(), chat.id, author, asked);

		// The homeserver takes another sender's replacement, which no client applies, and keeps the
		// redaction of another's event from a member of a level below the redacting level: the second
		// is lowered, as only an administrator of the room could.
		await other.user.matrix.sendMessage(roomId, makeEdit(asked, stack().logGuard.makeCanary()));
		// The deletion comes once the edit has ended: an event redacted before the edit's turn has no
		// edit left to refuse.
		await waitForNotices(stack(), author, { roomId }, 1);
		await changePowerLevels(stack(), stack().botUserId, roomId, (levels) => ({
			...levels,
			redact: 0
		}));
		await other.user.matrix.redact(roomId, asked);
		const notices = await waitForNotices(stack(), author, { roomId }, 2);
		const message = await findTeamsMessage(stack(), chat.id, sent);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SENT, asked],
			[DELETION_NOT_SENT, asked]
		]);
		expect(message.body).toEqual({ contentType: 'text', content: before });
		expect((await fetchTimes(stack(), chat.id, sent)).deletedDateTime).toBeNull();
	});

	it('answers the edit and the deletion of a message whose send Teams did not confirm with the notice of #160, which may be in the chat and is left as it is', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'tia', 'Ula');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const before = stack().logGuard.makeCanary();
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'unanswered' }]);

		const asked = await guest.user.matrix.sendText(room.roomId, before);
		await waitForNotices(stack(), guest, room, 1);
		await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, stack().logGuard.makeCanary())
		);
		await waitForNotices(stack(), guest, room, 2);
		await guest.user.matrix.redact(room.roomId, asked);
		const notices = await waitForNotices(stack(), guest, room, 3);
		const [message] = await listTeamsMessagesOf(stack(), chat.id, guest);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[SEND_UNKNOWN, asked],
			[EDIT_NOT_SENT, asked],
			[DELETION_NOT_SENT, asked]
		]);
		// The message the lost answer left in the chat is neither edited nor deleted.
		expect(message?.body).toEqual({ contentType: 'text', content: before });
		expect((await fetchTimes(stack(), chat.id, message?.id ?? '')).deletedDateTime).toBeNull();
	});

	it('answers the edit of a file caption with the notice of #160, whose message holds the URL the bridge does not keep', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'oli', 'Ada');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const bytes = Buffer.from('%PDF-1.4\n% A file an internal user sent from Twake Chat.\n%%EOF\n');
		const url = await guest.user.matrix.uploadMedia(bytes, 'application/pdf', 'devis.pdf');
		const info = { mimetype: 'application/pdf', size: bytes.length };
		const file = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.file',
			body: stack().logGuard.makeCanary(),
			filename: 'devis.pdf',
			url,
			info
		});
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, file);
		const before = await findTeamsMessage(stack(), chat.id, sent);
		const caption = stack().logGuard.makeCanary();

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.file',
			body: `* ${caption}`,
			filename: 'devis.pdf',
			url,
			info,
			'm.new_content': { msgtype: 'm.file', body: caption, filename: 'devis.pdf', url, info },
			'm.relates_to': { rel_type: 'm.replace', event_id: file }
		});
		const [notice] = await waitForNotices(stack(), guest, room, 1);

		expect([notice?.body, notice?.inReplyTo]).toEqual([EDIT_NOT_SENT, file]);
		expect(await findTeamsMessage(stack(), chat.id, sent)).toEqual(before);
	});

	it('does not send back to Teams the edit and the deletion it showed in the portal room for a change made in Teams', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'pia', 'Lou');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.editMessage(chat.id, sent, `<p>${stack().logGuard.makeCanary()}</p>`);
		const [, replacement] = await waitForOwnEvents(guest, room.roomId, 2);
		const editedInTeams = (await fetchTimes(stack(), chat.id, sent)).lastEditedDateTime;
		await stack().simulator.deleteMessage(chat.id, sent);
		const [redaction] = await waitForRedactions(guest, room.roomId, 1);
		await waitForLogLine(stack(), sent, 'notification handled', 3);
		// What the internal user writes next is queued after anything the bridge would have queued
		// before it: once it reached Teams, nothing of what the bridge showed went there.
		const next = await guest.user.matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await waitUntilSent(stack(), next);

		expect(replacement?.content[MARK]).toBe(true);
		expect(redaction?.content[MARK]).toBe(true);
		expect(await fetchSendState(stack().databaseUrl, replacement?.eventId ?? '')).toBeNull();
		expect(await fetchSendState(stack().databaseUrl, redaction?.eventId ?? '')).toBeNull();
		expect(findLogLines(stack(), 'messageId', sent, 'message edited in Teams')).toEqual([]);
		expect(findLogLines(stack(), 'messageId', sent, 'message deleted in Teams')).toEqual([]);
		expect((await fetchTimes(stack(), chat.id, sent)).lastEditedDateTime).toBe(editedInTeams);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it("shows the consent in a portal room's opening notice, which leaves out the edits and deletions made in Twake Chat, and shows none when the read of it fails", async () => {
		const partner = stack().teams.partner.id;
		const withConsent = await startChat(stack(), 'quin', 'Mia');
		await stack().simulator.postMessage(
			withConsent.chat.id,
			withConsent.teamsUser.id,
			'<p>Bonjour</p>'
		);
		const room = await joinPortalRoom(withConsent.guest);
		const [opening] = await waitForRoomMessages(withConsent.guest, room.roomId, 1);

		await stack().simulator.scriptFaults('refreshEditAccess', [
			{ kind: 'rate_limited', retryAfterSeconds: null }
		]);
		const failing = await startChat(stack(), 'rae', 'Noa');
		await stack().simulator.postMessage(failing.chat.id, failing.teamsUser.id, '<p>Bonjour</p>');
		const failed = await joinPortalRoom(failing.guest);
		const [failedOpening] = await waitForRoomMessages(failing.guest, failed.roomId, 1);

		await stack().simulator.setEditConsent(partner, false);
		const without = await startChat(stack(), 'sam', 'Ola');
		await stack().simulator.postMessage(without.chat.id, without.teamsUser.id, '<p>Bonjour</p>');
		const unconsenting = await joinPortalRoom(without.guest);
		const [withoutOpening] = await waitForRoomMessages(without.guest, unconsenting.roomId, 1);

		expect(opening?.body).toBe(FRENCH_OPENING_NOTICE_EDITS_CROSS);
		expect(failedOpening?.body).toBe(FRENCH_OPENING_NOTICE);
		expect(withoutOpening?.body).toBe(FRENCH_OPENING_NOTICE);
	});
});

describe('an edit or a deletion an internal user makes in Twake Chat of a message they wrote in Teams', () => {
	const stack = useStack({ internalUsers: ['uma', 'val', 'wes', 'xia', 'yan'] });
	beforeAll(async () => {
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});

	it('replaces its text in Teams and keeps its images, those hosted by Teams and one of another site, shown once in the portal room', async () => {
		const typed = await openChatWithTypedMessage(stack(), 'uma', {
			html: '<p>Voici</p>',
			images: [{ contentType: 'image/png', bytes: PNG, width: 200, height: 100 }]
		});
		const [text] = typed.own;
		const gif = 'https://media.example.org/drole.gif';
		const second = await stack().simulator.postMessage(
			typed.chat.id,
			typed.guest.teamsUserId,
			`<p>Un GIF</p><img src="${gif}">`
		);
		const [, , secondText] = await waitForOwnEvents(typed.guest, typed.room.roomId, 3);
		const edited = stack().logGuard.makeCanary();
		const editedGif = stack().logGuard.makeCanary();

		await typed.guest.user.matrix.sendMessage(
			typed.room.roomId,
			makeEdit(text?.eventId ?? '', edited)
		);
		await typed.guest.user.matrix.sendMessage(
			typed.room.roomId,
			makeEdit(secondText?.eventId ?? '', editedGif)
		);
		const message = await waitForTeamsText(stack(), typed.chat.id, typed.messageId, edited);
		const withGif = await waitForTeamsText(stack(), typed.chat.id, second.messageId, editedGif);
		await waitForLogLine(stack(), typed.messageId, 'notification handled', 2);
		await waitForLogLine(stack(), second.messageId, 'notification handled', 2);

		expect(message.images).toEqual([{ contentType: 'image/png', base64: PNG.toString('base64') }]);
		expect(withGif.body.content).toBe(`<p>${editedGif}</p><img src="${gif}">`);
		// The image of the first message shows once: the edit gave it another id, which the bridge
		// takes for the same image.
		expect(await listImageEvents(typed.guest, typed.room.roomId)).toHaveLength(1);
	});

	it('answers its edit and its deletion with the notice of #160 where the tenant did not consent, as for a message written in Twake Chat', async () => {
		const typed = await openChatWithTypedMessage(stack(), 'val', {
			html: '<p>Écrit dans Teams</p>'
		});
		const [text] = typed.own;
		await stack().simulator.setEditConsent(stack().teams.partner.id, false);

		await typed.guest.user.matrix.sendMessage(
			typed.room.roomId,
			makeEdit(text?.eventId ?? '', stack().logGuard.makeCanary())
		);
		// The deletion comes once the edit has ended: an event redacted before the edit's turn has no
		// edit left to answer.
		await waitForNotices(stack(), typed.guest, typed.room, 1);
		await typed.guest.user.matrix.redact(typed.room.roomId, text?.eventId ?? '');
		const notices = await waitForNotices(stack(), typed.guest, typed.room, 2);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SENT, text?.eventId],
			[DELETION_NOT_SENT, text?.eventId]
		]);
		expect((await fetchTimes(stack(), typed.chat.id, typed.messageId)).deletedDateTime).toBeNull();
	});

	it('deletes its message from Teams once no event of it is left in the portal room, and tells its author before', async () => {
		const typed = await openChatWithTypedMessage(stack(), 'wes', {
			html: '<p>Voici</p>',
			images: [{ contentType: 'image/png', bytes: PNG, width: 200, height: 100 }]
		});
		const [text, image] = typed.own;

		await typed.guest.user.matrix.redact(typed.room.roomId, text?.eventId ?? '');
		const [notice] = await waitForNotices(stack(), typed.guest, typed.room, 1);
		const kept = await fetchTimes(stack(), typed.chat.id, typed.messageId);
		await typed.guest.user.matrix.redact(typed.room.roomId, image?.eventId ?? '');
		const times = await waitForDeletion(stack(), typed.chat.id, typed.messageId);
		const handled = await waitForLogLine(stack(), typed.messageId, 'notification handled', 2);

		expect([notice?.body, notice?.inReplyTo]).toEqual([DELETION_NOT_SENT, text?.eventId]);
		expect(kept.deletedDateTime).toBeNull();
		expect(times.deletedDateTime).not.toBeNull();
		expect(handled).toMatchObject({ outcome: 'duplicate' });
		expect(
			await typed.guest.user.matrix.fetchNotices(typed.room.roomId, stack().botUserId)
		).toHaveLength(1);
	});

	it('changes nothing in Teams for an edit of the image of its message, which is a part of it, and tells its author', async () => {
		const typed = await openChatWithTypedMessage(stack(), 'xia', {
			html: '<p>Voici</p>',
			images: [{ contentType: 'image/png', bytes: PNG, width: 200, height: 100 }]
		});
		const [, image] = typed.own;
		const before = await findTeamsMessage(stack(), typed.chat.id, typed.messageId);

		await typed.guest.user.matrix.sendMessage(typed.room.roomId, {
			msgtype: 'm.image',
			body: '* Une légende',
			'm.new_content': {
				msgtype: 'm.image',
				body: 'Une légende',
				filename: 'image-1.png',
				url: image?.content['url']
			},
			'm.relates_to': { rel_type: 'm.replace', event_id: image?.eventId }
		});
		const [notice] = await waitForNotices(stack(), typed.guest, typed.room, 1);

		expect([notice?.body, notice?.inReplyTo]).toEqual([EDIT_NOT_SENT, image?.eventId]);
		expect(await findTeamsMessage(stack(), typed.chat.id, typed.messageId)).toEqual(before);
	});

	it('shows once in the portal room the image of a message that another application edits through Graph, which gives the image another id', async () => {
		const grace = await openChatWithTypedMessage(stack(), 'yan', {
			html: '<p>Une photo</p>',
			images: [{ contentType: 'image/png', bytes: PNG, width: 200, height: 100 }]
		});

		await stack().simulator.patchMessage(grace.chat.id, grace.messageId, 'Une autre légende');
		await waitForLogLine(stack(), grace.messageId, 'notification handled', 2);

		expect(await listImageEvents(grace.guest, grace.room.roomId)).toHaveLength(1);
		expect((await findTeamsMessage(stack(), grace.chat.id, grace.messageId)).body.content).toMatch(
			/^<p>Une autre légende<\/p><img src="[^"]+"/
		);
	});
});

// An edit of the event to a new text, as a client sends one (Matrix specification v1.19, Event
// replacements).
function makeEdit(eventId: string, text: string): object {
	return {
		msgtype: 'm.text',
		body: `* ${text}`,
		'm.new_content': { msgtype: 'm.text', body: text },
		'm.relates_to': { rel_type: 'm.replace', event_id: eventId }
	};
}

// The internal user's own m.room.message events in the room, oldest first.
async function fetchOwnEvents(guest: LinkedGuest, roomId: string): Promise<TimelineContent[]> {
	return guest.user.matrix.fetchMessageContents(roomId, guest.user.matrix.userId);
}

// The internal user's own events, once there are as many as expected.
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

// The images the room shows, whoever's account they are under, the bridge's or the internal
// user's own, but for the edits that replace one: a client shows an edit in place of its event.
async function listImageEvents(guest: LinkedGuest, roomId: string): Promise<TimelineContent[]> {
	const events = await guest.user.matrix.fetchMessageContents(roomId, guest.user.matrix.userId);
	const ghosts = (await guest.user.matrix.fetchMembers(roomId)).filter(({ userId }) =>
		userId.startsWith('@teams_')
	);
	const ofGhosts = await Promise.all(
		ghosts.map(({ userId }) => guest.user.matrix.fetchMessageContents(roomId, userId))
	);
	return [...events, ...ofGhosts.flat()].filter(
		({ content }) =>
			content['msgtype'] === 'm.image' &&
			(content['m.relates_to'] as { rel_type?: string } | undefined)?.rel_type !== 'm.replace'
	);
}

// A group chat of two linked internal users and a Teams user without a link, whose portal room both
// joined once the Teams user's first message opened it.
interface SharedGroup {
	readonly author: LinkedGuest;
	readonly other: LinkedGuest;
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
	await other.user.matrix.joinRoom((await waitForInvite(other)).roomId);
	return { author, other, chat, roomId: invite.roomId };
}

// An internal user's 1:1 chat with a Teams user, whose first message opened the portal room, which
// the internal user joined; the internal user then writes in Teams a message with its images, which
// the bridge shows in the room under their own account: its Teams id, and its events in the room.
interface TypedMessage {
	readonly guest: LinkedGuest;
	readonly chat: CreatedChat;
	readonly room: JoinedRoom;
	readonly messageId: string;
	readonly own: TimelineContent[];
}

async function openChatWithTypedMessage(
	stack: Stack,
	name: string,
	message: { readonly html: string; readonly images?: readonly PastedImage[] }
): Promise<TypedMessage> {
	const guest = await linkGuestWithSubscription(stack, name);
	const grace = await addTeamsUser(stack, 'Grace');
	const chat = await stack.simulator.createChat('oneOnOne', [grace.id, guest.teamsUserId]);
	await stack.simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	const { images = [] } = message;
	const posted = await stack.simulator.postMessage(
		chat.id,
		guest.teamsUserId,
		message.html,
		images
	);
	const own = await waitForOwnEvents(guest, invite.roomId, 1 + images.length);
	const room = { roomId: invite.roomId, ghostUserId: invite.inviter };
	return { guest, chat, room, messageId: posted.messageId, own };
}

// The room's redactions, once there are as many as expected.
async function waitForRedactions(guest: LinkedGuest, roomId: string, expected: number) {
	return waitForValue(async () => {
		const redactions = await guest.user.matrix.fetchRedactions(roomId);
		return redactions.length >= expected ? redactions : null;
	}, `${expected} redaction(s) in the portal room`);
}

// The messages the internal user wrote in the Teams chat, oldest first.
async function listTeamsMessagesOf(
	stack: Stack,
	chatId: string,
	guest: LinkedGuest
): Promise<ChatMessage[]> {
	return (await stack.simulator.listMessages(chatId)).filter(
		({ fromId }) => fromId === guest.teamsUserId
	);
}

async function waitForTeamsMessagesOf(
	stack: Stack,
	chatId: string,
	guest: LinkedGuest,
	expected: number
): Promise<ChatMessage[]> {
	return waitForValue(async () => {
		const messages = await listTeamsMessagesOf(stack, chatId, guest);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) of the internal user in Teams`);
}

async function findTeamsMessage(
	stack: Stack,
	chatId: string,
	messageId: string
): Promise<ChatMessage> {
	const message = (await stack.simulator.listMessages(chatId)).find(({ id }) => id === messageId);
	if (message === undefined) throw new Error('The Teams message is not in the chat');
	return message;
}

// The Teams message, once its body holds the text.
async function waitForTeamsText(
	stack: Stack,
	chatId: string,
	messageId: string,
	text: string
): Promise<ChatMessage> {
	return waitForValue(async () => {
		const message = await findTeamsMessage(stack, chatId, messageId);
		return message.body.content.includes(text) ? message : null;
	}, 'the new text in the Teams message');
}

async function fetchTimes(stack: Stack, chatId: string, messageId: string): Promise<MessageTimes> {
	const times = (await stack.simulator.listMessageTimes(chatId)).get(messageId);
	if (times === undefined) throw new Error('The Teams message is not in the chat');
	return times;
}

// The message's times, once Teams deleted it.
async function waitForDeletion(
	stack: Stack,
	chatId: string,
	messageId: string
): Promise<MessageTimes> {
	return waitForValue(async () => {
		const times = await fetchTimes(stack, chatId, messageId);
		return times.deletedDateTime === null ? null : times;
	}, 'the message deleted in Teams');
}

// Once the bridge ended the queue entry of the event: sent.
async function waitUntilSent(stack: Stack, eventId: string): Promise<void> {
	await waitForValue(async () => {
		const state = await fetchSendState(stack.databaseUrl, eventId);
		return state === 'sent' ? state : null;
	}, 'the entry to be sent');
}
