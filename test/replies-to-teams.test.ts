import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import type { ChatMessage } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const SEND_FAILED = 'Ce message n’a pas pu être envoyé dans Teams.';
// A GIF of one pixel.
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

describe('a reply an internal user writes in a 1:1 portal room', () => {
	const stack = useStack({ internalUsers: ['eli', 'fay', 'gus', 'hal', 'ivy'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("reaches Teams from the link's account, quoting the message it answers, its text without the fallback", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'eli', 'Lou');
		const question = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une question</p>'
		);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const answer = `La réponse ${stack().logGuard.makeCanary()}`;

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.text',
			body: `> <${room.ghostUserId}> Une question\n\n${answer}`,
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
		const reply = await waitForTeamsMessage(stack(), chat.id, guest);

		expect(reply.quotedMessageIds).toEqual([question.messageId]);
		expect(reply.body.content).toContain(answer);
		expect(reply.body.content).not.toContain('Une question');
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('quotes the Teams message of an image it answers', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'hal', 'Ola');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une photo</p>', [
			{ contentType: 'image/gif', bytes: GIF }
		]);
		const room = await joinPortalRoom(guest);
		const [, image] = await waitForContents(guest, room, 2);

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.text',
			body: 'Jolie',
			'm.relates_to': { 'm.in_reply_to': { event_id: image?.eventId } }
		});
		const reply = await waitForTeamsMessage(stack(), chat.id, guest);

		expect(reply.quotedMessageIds).toEqual([posted.messageId]);
	});

	it('reaches Teams as a message of its own when it answers an event the bridge did not carry, such as a notice of the bridge bot', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'fay', 'Max');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'refused' }]);
		await guest.user.matrix.sendText(room.roomId, 'Refusé');
		const [notice] = await waitForNotices(stack(), guest, room);

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.text',
			body: 'Et maintenant ?',
			'm.relates_to': { 'm.in_reply_to': { event_id: notice?.eventId } }
		});
		const sent = await waitForTeamsMessage(stack(), chat.id, guest);

		expect(sent.quotedMessageIds).toEqual([]);
		expect(sent.body).toEqual({ contentType: 'text', content: 'Et maintenant ?' });
	});

	it('sends an image that replies as an image, without the quote', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ivy', 'Pia');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une photo ?</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const url = await guest.user.matrix.uploadMedia(GIF, 'image/gif', 'reponse.gif');

		await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.image',
			body: 'reponse.gif',
			url,
			info: { mimetype: 'image/gif', size: GIF.length },
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
		const sent = await waitForTeamsMessage(stack(), chat.id, guest);

		expect(sent.images).toEqual([{ contentType: 'image/gif', base64: GIF.toString('base64') }]);
		expect(sent.quotedMessageIds).toEqual([]);
	});

	it('gets the failure notice of any message when Teams refuses the quoted reply', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gus', 'Noe');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		await stack().simulator.scriptFaults('sendReply', [{ kind: 'refused' }]);

		const replyId = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.text',
			body: 'Refusée',
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
		const [notice, ...others] = await waitForNotices(stack(), guest, room);

		expect(others).toEqual([]);
		expect(notice).toEqual({ eventId: expect.any(String), body: SEND_FAILED, inReplyTo: replyId });
	});
});

// The internal user's message in the Teams chat, once it came.
async function waitForTeamsMessage(
	stack: Stack,
	chatId: string,
	guest: LinkedGuest
): Promise<ChatMessage> {
	return waitForValue(async () => {
		const messages = await stack.simulator.listMessages(chatId);
		return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
	}, "the internal user's message in Teams");
}
