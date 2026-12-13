import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';

const ATTACHMENTS_NOT_SHOWN =
	'Un élément d’un message envoyé dans Teams, une carte par exemple, ne peut pas être affiché ici : ouvrez Teams pour le voir.';

describe('a Teams message with an attachment the bridge cannot show, as a card', () => {
	const stack = useStack({ internalUsers: ['nina', 'omar'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('opens the portal room with a notice of the bridge bot alone when the card is all it holds, once when Graph notifies it again', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'nina', 'Paul');
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '', [], [], 1);
		const room = await joinPortalRoom(guest);
		const [notice] = await waitForNotices(stack(), guest, room);

		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		const repeated = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		const notices = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(notice).toMatchObject({ body: ATTACHMENTS_NOT_SHOWN, inReplyTo: null });
		expect(repeated).toMatchObject({ outcome: 'duplicate' });
		expect(notices).toHaveLength(1);
		expect(contents).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('shows the text of a message that holds a card, followed by the notice in reply to it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'omar', 'Rosa');
		const text = `Voici le formulaire ${stack().logGuard.makeCanary()}`;
		await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${text}</p>`, [], [], 1);
		const room = await joinPortalRoom(guest);
		const [shown] = await waitForContents(guest, room, 1);
		const [notice] = await waitForNotices(stack(), guest, room);

		expect(shown?.content['body']).toBe(text);
		expect(notice).toMatchObject({ body: ATTACHMENTS_NOT_SHOWN, inReplyTo: shown?.eventId });
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});
});
