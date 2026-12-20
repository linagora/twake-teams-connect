import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { waitForRoomLogLine } from './harness/log-lines.js';
import type { Invite, TestMatrixUser } from './harness/matrix-user.js';
import { useStack } from './harness/stack.js';
import { addPartnerGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const CHECKED = 'bridge bot direct chat checked';
const ENCRYPTION = { algorithm: 'm.megolm.v1.aes-sha2' };
// The bridge bot's notice in the chat it opens, which names the encrypted chat it cannot read.
const ENCRYPTED_CHAT_NOTICE = /chiffrée/;

// Twake Chat's web client makes a direct chat end-to-end encrypted, and the bridge bot reads no
// encrypted message: a user who wrote link there got no answer (development platform, 2026-12-19).
describe('the bridge bot in an encrypted direct chat', () => {
	const stack = useStack({ internalUsers: ['nina', 'omar', 'pia'] });

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// The bridge bot's invite to a direct chat other than the one the user made.
	const waitForBotChat = (user: TestMatrixUser, ownRoomId: string): Promise<Invite> =>
		waitForValue(
			async () =>
				(await user.fetchInvites()).find(
					({ roomId, inviter, isDirect }) =>
						roomId !== ownRoomId && inviter === stack().botUserId && isDirect
				) ?? null,
			"the bridge bot's unencrypted direct chat"
		);

	it('opens an unencrypted direct chat with a user who invited it into an encrypted one, says there that it reads their commands there, and links them from it', async () => {
		const { user: nina } = await addPartnerGuest(stack(), 'nina');
		const encrypted = await nina.matrix.createDirectChat(stack().botUserId, { encrypted: true });

		const invite = await waitForBotChat(nina.matrix, encrypted);
		await nina.matrix.joinRoom(invite.roomId);

		expect(await nina.matrix.fetchState(invite.roomId, 'm.room.encryption')).toBeNull();
		await expect(
			nina.matrix.sendState(invite.roomId, 'm.room.encryption', ENCRYPTION)
		).rejects.toThrow(/failed with 403/);
		const notice = await waitForBotMessage(stack(), nina, invite.roomId, ENCRYPTED_CHAT_NOTICE);
		expect(notice.msgtype).toBe('m.notice');
		expect(notice.body).toMatch(/il lit vos commandes ici/);
		const answer = await askBot(stack(), nina, invite.roomId, 'link');
		const url = readSignInUrls(stack(), answer).get(stack().teams.partner.name) ?? '';
		await signIn(stack(), url, nina.entry.email);
		await waitForBotMessage(stack(), nina, invite.roomId, /^Liaison établie/);
		expect(await waitForRoomLogLine(stack(), encrypted, CHECKED)).toMatchObject({
			encrypted: true,
			openedRoomId: invite.roomId
		});
		expect(await nina.matrix.fetchMessages(encrypted, stack().botUserId)).toEqual([]);
	});

	it('opens no other chat for a user whose direct chat is not encrypted', async () => {
		const omar = await stack().registerInternalUser('omar');
		const roomId = await stack().openDirectChat(omar.matrix);

		expect(await waitForRoomLogLine(stack(), roomId, CHECKED)).toMatchObject({ encrypted: false });
		const invites = await omar.matrix.fetchInvites();
		expect(invites.filter(({ inviter }) => inviter === stack().botUserId)).toEqual([]);
	});

	it('opens an unencrypted direct chat with a user who turns encryption on in their direct chat with it', async () => {
		const pia = await stack().registerInternalUser('pia');
		const roomId = await stack().openDirectChat(pia.matrix);
		expect(await waitForRoomLogLine(stack(), roomId, CHECKED)).toMatchObject({ encrypted: false });

		await pia.matrix.sendState(roomId, 'm.room.encryption', ENCRYPTION);

		const invite = await waitForBotChat(pia.matrix, roomId);
		await pia.matrix.joinRoom(invite.roomId);
		// The bot's notice goes through the homeserver outbox, after its invite: asked before it shows,
		// help would take the notice for its answer, the bot's first message.
		await waitForBotMessage(stack(), pia, invite.roomId, ENCRYPTED_CHAT_NOTICE);
		expect(await askBot(stack(), pia, invite.roomId, 'help')).toMatch(/^Commandes/);
	});
});
