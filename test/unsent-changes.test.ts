import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

const EDIT_NOT_SENT =
	'Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé.';
const DELETION_NOT_SENT =
	'Ce message n’a pas été supprimé dans Teams : vos interlocuteurs Teams le voient toujours.';
const MESSAGE_NOT_SENT =
	'Ce message n’a pas été envoyé dans Teams : la passerelle n’y transmet pas ce type de message.';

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

describe('what an internal user changes or writes in a portal room that does not reach Teams', () => {
	const stack = useStack({ internalUsers: ['eva', 'finn', 'gus'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it('answers an edit and a deletion of a message sent to Teams with a notice in reply to it, and leaves the Teams message as it was sent', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'eva', 'Hana');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const text = `Première version ${stack().logGuard.makeCanary()}`;
		const asked = await guest.user.matrix.sendText(room.roomId, text);
		await waitForTeamsCopy(stack(), chat.id, guest, asked);

		const edited = `Seconde version ${stack().logGuard.makeCanary()}`;
		await guest.user.matrix.sendMessage(room.roomId, makeEdit(asked, edited));
		// The deletion comes once the edit has ended: the bridge makes no word of an edit of an event
		// redacted before its turn, whose message the deletion's notice already says stays as it was.
		await waitForNotices(stack(), guest, room, 1);
		await guest.user.matrix.redact(room.roomId, asked);
		const notices = await waitForNotices(stack(), guest, room, 2);
		const sent = (await stack().simulator.listMessages(chat.id)).filter(
			({ fromId }) => fromId === guest.teamsUserId
		);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SENT, asked],
			[DELETION_NOT_SENT, asked]
		]);
		expect(sent).toHaveLength(1);
		expect(sent[0]?.body.content).toContain(text);
		expect(sent[0]?.body.content).not.toContain(edited);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('answers a location, a sticker and a poll with a notice in reply to each, sends none of them to Teams, and answers a reaction taken back with no notice', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'finn', 'Ilse');
		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>On se voit ?</p>'
		);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		if (shown === undefined) throw new Error('The Teams message is not in the portal room');
		const reaction = await guest.user.matrix.sendReaction(room.roomId, shown.eventId, '👍');
		await waitForValue(
			async () =>
				(await stack().simulator.listMessages(chat.id))
					.find(({ id }) => id === posted.messageId)
					?.reactions.some(({ fromId }) => fromId === guest.teamsUserId) === true || null,
			'the reaction in Teams'
		);
		await guest.user.matrix.redact(room.roomId, reaction);

		const location = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.location',
			body: 'Ici',
			geo_uri: 'geo:48.8584,2.2945'
		});
		const sticker = await guest.user.matrix.sendEvent(room.roomId, 'm.sticker', {
			body: 'Un autocollant',
			url: 'mxc://example.org/sticker',
			info: { mimetype: 'image/png' }
		});
		const poll = await guest.user.matrix.sendEvent(room.roomId, 'org.matrix.msc3381.poll.start', {
			'org.matrix.msc3381.poll.start': {
				question: { 'org.matrix.msc1767.text': 'Quel jour ?' },
				kind: 'org.matrix.msc3381.poll.disclosed',
				max_selections: 1,
				answers: [
					{ id: 'lundi', 'org.matrix.msc1767.text': 'Lundi' },
					{ id: 'mardi', 'org.matrix.msc1767.text': 'Mardi' }
				]
			},
			'org.matrix.msc1767.text': 'Quel jour ?'
		});
		const notices = await waitForNotices(stack(), guest, room, 3);
		const sent = (await stack().simulator.listMessages(chat.id)).filter(
			({ fromId }) => fromId === guest.teamsUserId
		);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[MESSAGE_NOT_SENT, location],
			[MESSAGE_NOT_SENT, sticker],
			[MESSAGE_NOT_SENT, poll]
		]);
		expect(sent).toEqual([]);
	});

	it('answers no deletion of a message that never reached Teams', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gus', 'Jon');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'refused' }]);
		const refused = await guest.user.matrix.sendText(room.roomId, 'Refusé');
		const [failed] = await waitForNotices(stack(), guest, room, 1);

		await guest.user.matrix.redact(room.roomId, refused);
		const location = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.location',
			body: 'Ici',
			geo_uri: 'geo:48.8584,2.2945'
		});
		const notices = await waitForNotices(stack(), guest, room, 2);

		expect(failed?.inReplyTo).toBe(refused);
		expect(notices.slice(1).map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[MESSAGE_NOT_SENT, location]
		]);
	});
});
