import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { joinPortalRoom, startChat, waitForContents } from './harness/portal-rooms.js';
import { fetchSendState } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// A GIF of one pixel.
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

describe('a reply a Teams user writes in a 1:1', () => {
	const stack = useStack({ internalUsers: ['abel', 'bea', 'cyd', 'dina'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('shows in the portal room as a reply to the event of the message it quotes, its text without the quote', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'abel', 'Hugo');
		const question = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une question</p>'
		);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const answer = `La réponse ${stack().logGuard.makeCanary()}`;

		await stack().simulator.postReply(
			chat.id,
			teamsUser.id,
			[question.messageId],
			`<p>${answer}</p>`
		);
		const [, reply, ...others] = await waitForContents(guest, room, 2);

		expect(others).toEqual([]);
		expect(reply?.content).toEqual({
			msgtype: 'm.text',
			body: answer,
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a reply to the internal user's message as a reply to the internal user's event", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'bea', 'Ines');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(room.roomId, 'Une question de Bea');
		// The bridge holds the Teams id of the internal user's message once its send is recorded.
		await waitUntil(
			async () => (await fetchSendState(stack().databaseUrl, asked)) === 'sent',
			"the internal user's message sent"
		);
		const sent = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(chat.id);
			return messages.find(({ fromId }) => fromId === guest.teamsUserId) ?? null;
		}, "the internal user's message in Teams");

		await stack().simulator.postReply(chat.id, teamsUser.id, [sent.id], '<p>La réponse</p>');
		const [, reply] = await waitForContents(guest, room, 2);

		expect(reply?.content['m.relates_to']).toEqual({ 'm.in_reply_to': { event_id: asked } });
	});

	it('shows a reply to a message the bridge did not carry as a message of its own, and one that quotes several as a reply to the first the bridge carried', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cyd', 'Jade');
		const first = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Premier</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const second = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Second</p>');
		const [, shownSecond] = await waitForContents(guest, room, 2);
		// A message with nothing the bridge shows, as a file alone until #81, does not cross.
		const empty = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p></p>');

		await stack().simulator.postReply(chat.id, teamsUser.id, [empty.messageId], '<p>Seule</p>');
		await stack().simulator.postReply(
			chat.id,
			teamsUser.id,
			[empty.messageId, second.messageId, first.messageId],
			'<p>Citée</p>'
		);
		const [, , alone, quoting] = await waitForContents(guest, room, 4);

		expect(alone?.content).toEqual({ msgtype: 'm.text', body: 'Seule' });
		expect(quoting?.content).toEqual({
			msgtype: 'm.text',
			body: 'Citée',
			'm.relates_to': { 'm.in_reply_to': { event_id: shownSecond?.eventId } }
		});
	});

	it('answers with its image a reply that holds an image alone', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dina', 'Kim');
		const question = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une photo ?</p>'
		);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);

		await stack().simulator.postReply(chat.id, teamsUser.id, [question.messageId], '', [
			{ contentType: 'image/gif', bytes: GIF }
		]);
		const [, image] = await waitForContents(guest, room, 2);

		expect(image?.content).toMatchObject({
			msgtype: 'm.image',
			'm.relates_to': { 'm.in_reply_to': { event_id: shown?.eventId } }
		});
	});
});
