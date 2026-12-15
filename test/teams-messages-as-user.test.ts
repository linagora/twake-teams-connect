import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { parseLogLines, type LogLine } from './harness/log-guard.js';
import { waitForLogLine } from './harness/log-lines.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	linkGuestWithSubscription,
	waitForInvite,
	waitForRoomMessages
} from './harness/portal-rooms.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file an internal user attached in Teams.\n%%EOF\n');

describe('a message a linked internal user writes in Teams', () => {
	const stack = useStack({
		internalUsers: ['alice', 'bob', 'carol', 'dave', 'erin', 'fay'],
		homeserverProxy: true
	});

	it("shows once in a 1:1's portal room under the internal user's own account, and goes back to Teams no more", async () => {
		const alice = await linkGuestWithSubscription(stack(), 'alice');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, alice.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(alice);
		await alice.user.matrix.joinRoom(room.roomId);

		await stack().simulator.postMessage(chat.id, alice.teamsUserId, '<p>Écrit dans Teams</p>');
		const shown = await waitForRoomMessages(alice, room.roomId, 3);
		await alice.user.matrix.sendText(room.roomId, 'Depuis Twake Chat');
		const inTeams = await waitForTeamsBodies(stack(), chat.id, alice, 2);

		expect(
			shown.filter(({ sender }) => sender === alice.user.matrix.userId).map(({ body }) => body)
		).toEqual(['Écrit dans Teams']);
		expect(inTeams).toEqual(['<p>Écrit dans Teams</p>', 'Depuis Twake Chat']);
	});

	it("shows once in a group's portal room under the internal user's own account, and goes back to Teams no more", async () => {
		const bob = await linkGuestWithSubscription(stack(), 'bob');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, bob.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour à tous</p>');
		const room = await waitForInvite(bob);
		await bob.user.matrix.joinRoom(room.roomId);

		await stack().simulator.postMessage(chat.id, bob.teamsUserId, '<p>De Bob dans Teams</p>');
		const shown = await waitForRoomMessages(bob, room.roomId, 3);
		await bob.user.matrix.sendText(room.roomId, 'Depuis Twake Chat');
		const inTeams = await waitForTeamsBodies(stack(), chat.id, bob, 2);

		expect(
			shown.filter(({ sender }) => sender === bob.user.matrix.userId).map(({ body }) => body)
		).toEqual(['De Bob dans Teams']);
		expect(inTeams).toEqual(['<p>De Bob dans Teams</p>', 'Depuis Twake Chat']);
	});

	it("shows the image it holds and the file it attaches once, under the internal user's own account and holding their bytes, and sends them back to Teams no more", async () => {
		const fay = await linkGuestWithSubscription(stack(), 'fay');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, fay.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(fay);
		await fay.user.matrix.joinRoom(room.roomId);
		// The file's name is a canary: logs and the database never hold it.
		const name = `Devis ${stack().logGuard.makeCanary()}.pdf`;

		await stack().simulator.postMessage(
			chat.id,
			fay.teamsUserId,
			'<p>Voici</p>',
			[{ contentType: 'image/png', bytes: PNG, width: 200, height: 100 }],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const [text, image, file, ...others] = await waitForValue(async () => {
			const own = await fay.user.matrix.fetchMessageContents(room.roomId, fay.user.matrix.userId);
			return own.length >= 3 ? own : null;
		}, "Fay's text, image and file");
		await fay.user.matrix.sendText(room.roomId, 'Depuis Twake Chat');
		const inTeams = await waitForTeamsBodies(stack(), chat.id, fay, 2);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: 'Voici' });
		expect(image?.content).toMatchObject({
			msgtype: 'm.image',
			body: 'image-1.png',
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'image/png', size: PNG.length, w: 200, h: 100 }
		});
		expect(file?.content).toMatchObject({
			msgtype: 'm.file',
			body: name,
			filename: name,
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'application/pdf', size: PDF.length }
		});
		expect(await fay.user.matrix.downloadMedia(String(image?.content['url']))).toEqual(PNG);
		expect(await fay.user.matrix.downloadMedia(String(file?.content['url']))).toEqual(PDF);
		// No ghost shows them as well.
		const media = (await fay.user.matrix.fetchRoomMessages(room.roomId)).filter(
			({ msgtype }) => msgtype === 'm.image' || msgtype === 'm.file'
		);
		expect(media.map(({ sender }) => sender)).toEqual([
			fay.user.matrix.userId,
			fay.user.matrix.userId
		]);
		// The Teams message's body holds the image and the file after its text.
		expect(inTeams).toEqual([expect.stringMatching(/^<p>Voici<\/p>/), 'Depuis Twake Chat']);
	});

	it("finds that Synapse answers a transaction id sent again in a linked internal user's name with the event it already sent", async () => {
		const carol = await stack().registerInternalUser('carol');
		const roomId = await carol.matrix.createRoom([]);
		const asCarol = new TestMatrixUser(
			stack().homeserverUrl,
			carol.matrix.userId,
			stack().doublePuppetToken,
			true
		);
		const transactionId = randomUUID();

		const first = await asCarol.sendText(roomId, 'once', transactionId);
		const second = await asCarol.sendText(roomId, 'once', transactionId);

		expect(second).toBe(first);
		expect(await carol.matrix.fetchMessages(roomId, carol.matrix.userId)).toHaveLength(1);
	});

	it("logs a message the homeserver refuses for good to post in the internal user's name, which shows nowhere", async () => {
		const dave = await linkGuestWithSubscription(stack(), 'dave');
		const grace = await addTeamsUser(stack(), 'Grace');
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, dave.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const room = await waitForInvite(dave);
		await dave.user.matrix.joinRoom(room.roomId);
		getHomeserverProxy(stack()).setSendFault({ body: 'Refusé', times: 1, answer: 'forbidden' });

		const posted = await stack().simulator.postMessage(chat.id, dave.teamsUserId, '<p>Refusé</p>');
		await waitForLogLine(stack(), posted.messageId, 'notification failed');

		const own = (await dave.user.matrix.fetchRoomMessages(room.roomId)).filter(
			({ sender }) => sender === dave.user.matrix.userId
		);
		expect(own).toEqual([]);
	});

	it('leaves the message and its reactions as the room shows them when the internal user edits it, then deletes it, in Teams, changes that wait for the fourth slice', async () => {
		const erin = await linkGuestWithSubscription(stack(), 'erin');
		const grace = await addTeamsUser(stack(), 'Grace');
		const hedy = await addTeamsUser(stack(), 'Hedy');
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, erin.teamsUserId],
			'Équipe'
		);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour à tous</p>');
		const room = await waitForInvite(erin);
		await erin.user.matrix.joinRoom(room.roomId);
		const posted = await stack().simulator.postMessage(
			chat.id,
			erin.teamsUserId,
			'<p>Première version</p>'
		);
		await waitForValue(async () => {
			const own = await erin.user.matrix.fetchMessages(room.roomId, erin.user.matrix.userId);
			return own.length === 1 ? own : null;
		}, "Erin's message");
		await stack().simulator.addReaction(chat.id, posted.messageId, grace.id, '👍');
		await waitForValue(async () => {
			const reactions = await erin.user.matrix.fetchReactions(room.roomId);
			return reactions.length === 1 ? reactions : null;
		}, "Grace's reaction");

		await stack().simulator.editMessage(chat.id, posted.messageId, '<p>Seconde version</p>');
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const ends = await waitForNotificationEnds(stack(), posted.messageId, 4);

		const own = await erin.user.matrix.fetchMessages(room.roomId, erin.user.matrix.userId);
		expect(own.map(({ body }) => body)).toEqual(['Première version']);
		expect(await erin.user.matrix.fetchReactions(room.roomId)).toHaveLength(1);
		// The message's creation and Grace's reaction come first; then the edit and the deletion.
		expect(ends.slice(2).map(({ msg, outcome }) => [msg, outcome])).toEqual([
			['notification handled', 'unsupported'],
			['notification handled', 'unsupported']
		]);
	});
});

// The lines that end the handling of the Teams message's notifications, once there are as many,
// whether it went or failed.
async function waitForNotificationEnds(
	stack: Stack,
	messageId: string,
	expected: number
): Promise<LogLine[]> {
	return waitForValue(async () => {
		const ends = parseLogLines(stack.bridge.process).filter(
			({ messageId: id, msg }) =>
				id === messageId && (msg === 'notification handled' || msg === 'notification failed')
		);
		return ends.length >= expected ? ends : null;
	}, `${expected} notification(s) of the message handled`);
}

// The bodies of the messages the internal user's Teams account holds in the chat, once there are
// as many as expected: a message the bridge sent back to Teams would come before a later one, as
// the send queue keeps a chat's order.
async function waitForTeamsBodies(
	stack: Stack,
	chatId: string,
	guest: LinkedGuest,
	expected: number
): Promise<string[]> {
	return waitForValue(async () => {
		const bodies = (await stack.simulator.listMessages(chatId))
			.filter(({ fromId }) => fromId === guest.teamsUserId)
			.map(({ body }) => body.content);
		return bodies.length >= expected ? bodies : null;
	}, `${expected} message(s) of the internal user's Teams account`);
}
