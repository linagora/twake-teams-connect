import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens } from './harness/linking.js';
import { findLogLines } from './harness/log-lines.js';
import type { TimelineNotice } from './harness/matrix-user.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices,
	waitForTeamsMessages
} from './harness/portal-rooms.js';
import { forgetBotDirectChat, forgetPortalRoom } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

const ROOM_FORGOTTEN =
	'Ce message n’a pas été envoyé dans Teams : ce salon n’est plus relié à sa discussion Teams. Écrivez dans le salon le plus récent de cette discussion ; s’il n’y en a pas encore, il s’ouvrira au prochain message venu de Teams.';

describe('a bridge whose database was restored from a backup', () => {
	const stack = useStack({ internalUsers: ['ines', 'paul'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('answers each message of a portal room opened since that it did not reach Teams, and relays the chat in a new room', async () => {
		const makeText = (): string => stack().logGuard.makeCanary();
		const { guest, teamsUser: jules, chat } = await startChat(stack(), 'ines', 'Jules');
		await stack().simulator.postMessage(chat.id, jules.id, `<p>${makeText()}</p>`);
		const forgotten = await joinPortalRoom(guest);
		await waitForContents(guest, forgotten, 1);
		expect(await stack().stopBridge()).toBe(0);
		await forgetPortalRoom(stack().databaseUrl, forgotten.roomId);
		await stack().startBridgeAgain();

		const { matrix } = guest.user;
		const text = await matrix.sendText(forgotten.roomId, makeText());
		// A reaction, which gets no answer, comes between two messages that each get theirs.
		await matrix.sendReaction(forgotten.roomId, text, '👍');
		const sticker = await matrix.sendEvent(forgotten.roomId, 'm.sticker', {
			body: makeText(),
			info: {},
			url: 'mxc://hs1.test/sticker'
		});
		const answers = await waitForNotices(stack(), guest, forgotten, 2);
		expect(answers.map(describeAnswer)).toEqual([
			[text, ROOM_FORGOTTEN],
			[sticker, ROOM_FORGOTTEN]
		]);

		// The chat's next message opens the room that the answer tells of.
		await stack().simulator.postMessage(chat.id, jules.id, `<p>${makeText()}</p>`);
		const newest = await joinPortalRoom(guest);
		expect(newest.roomId).not.toBe(forgotten.roomId);
		const written = makeText();
		await matrix.sendText(newest.roomId, written);
		const sent = await waitForTeamsMessages(stack().simulator, chat.id, [guest.teamsUserId], 1);
		expect(sent.map(({ body }) => body.content)).toEqual([written]);
		expect(await matrix.fetchNotices(newest.roomId, stack().botUserId)).toEqual([]);
	});

	it('says nothing of Teams in a direct chat with its bot that the database does not hold either', async () => {
		const paul = await stack().registerInternalUser('paul');
		const roomId = await stack().openDirectChat(paul.matrix);
		await askBot(stack(), paul, roomId, 'help');
		const said = await paul.matrix.fetchMessages(roomId, stack().botUserId);
		await forgetBotDirectChat(stack().databaseUrl, roomId);

		await paul.matrix.sendText(roomId, 'help');

		await waitUntil(
			async () =>
				findLogLines(stack(), 'roomId', roomId, 'homeserver call done').some(
					({ kind }) => kind === 'portalRoomNotice'
				),
			'the bridge bot to look at what the room is'
		);
		expect(await paul.matrix.fetchMessages(roomId, stack().botUserId)).toEqual(said);
	});
});

function describeAnswer({ inReplyTo, body }: TimelineNotice): [string | null, string | null] {
	return [inReplyTo, body];
}
