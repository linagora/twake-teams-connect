import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, LINK_BROKEN_NOTICE, waitForBotMessage } from './harness/linking.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForNotices,
	type TeamsUser
} from './harness/portal-rooms.js';
import type { AttachedFile } from './harness/simulator.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

interface Group {
	readonly first: LinkedGuest;
	readonly second: LinkedGuest;
	readonly grace: TeamsUser;
	readonly chatId: string;
}

// A group chat of two linked internal users and a Teams user, in a tenant whose admin consented to
// the bridge reading files.
async function makeGroup(stack: Stack, firstName: string, secondName: string): Promise<Group> {
	const first = await linkGuestWithSubscription(stack, firstName);
	const second = await linkGuestWithSubscription(stack, secondName);
	const grace = await addTeamsUser(stack, 'Grace');
	const chat = await stack.simulator.createChat(
		'group',
		[grace.id, first.teamsUserId, second.teamsUserId],
		'Projet'
	);
	await stack.simulator.setFileConsent(stack.teams.partner.id, true);
	return { first, second, grace, chatId: chat.id };
}

// The file's name is a canary: logs and the database never hold it.
function makeFile(stack: Stack, elsewhere?: AttachedFile['elsewhere']): AttachedFile {
	return {
		name: `Budget ${stack.logGuard.makeCanary()}.pdf`,
		contentType: 'application/pdf',
		bytes: PDF,
		...(elsewhere === undefined ? {} : { elsewhere })
	};
}

// What the room shows of the chat: each message of its ghosts and its members, by its type and
// body, oldest first, once there are as many as expected.
async function waitForShown(
	stack: Stack,
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<string[]> {
	return waitForValue(
		async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(roomId);
			const shown = messages.filter(({ sender }) => sender !== stack.botUserId);
			return shown.length >= expected
				? shown.map(({ msgtype, body }) => `${String(msgtype)} ${String(body)}`)
				: null;
		},
		`${String(expected)} message(s) in the portal room`
	);
}

describe('a file that a message of Teams names without its sender having made it', () => {
	const stack = useStack({
		internalUsers: ['amy', 'ben', 'cleo', 'dan', 'eve', 'fay', 'gus']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it('does not reach a portal room that shows it to an internal user who may not open it in Teams, whichever account the bridge read it with, and a notice names it', async () => {
		const { first, second, grace, chatId } = await makeGroup(stack(), 'amy', 'ben');
		// One of the two accounts opens each file: the bridge reads both files with one of the two.
		const opensFirst = makeFile(stack(), {
			creatorId: randomUUID(),
			readerIds: [first.teamsUserId]
		});
		const opensSecond = makeFile(stack(), { creatorId: null, readerIds: [second.teamsUserId] });

		await stack().simulator.postMessage(
			chatId,
			grace.id,
			'<p>Les budgets</p>',
			[],
			[opensFirst, opensSecond]
		);
		const room = await joinPortalRoom(first);
		const notices = await waitForNotices(stack(), first, room);
		const shown = await waitForShown(stack(), first, room.roomId, 1);

		expect(shown).toEqual(['m.text Les budgets']);
		expect(notices.map(({ body }) => body)).toEqual([
			`Les fichiers « ${opensFirst.name} » et « ${opensSecond.name} », envoyés dans Teams, n’ont pas pu être transmis : ouvrez Teams pour les voir.`
		]);
	});

	it("crosses once each of the chat's internal users opens it in Teams, asked again when Teams throttles the question", async () => {
		const { first, second, grace, chatId } = await makeGroup(stack(), 'cleo', 'dan');
		const file = makeFile(stack(), {
			creatorId: randomUUID(),
			readerIds: [first.teamsUserId, second.teamsUserId]
		});
		await stack().simulator.scriptFaults('findFile', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await stack().simulator.postMessage(chatId, grace.id, '<p>Le budget</p>', [], [file]);
		const room = await joinPortalRoom(first);
		const shown = await waitForShown(stack(), first, room.roomId, 2);

		expect(shown).toEqual(['m.text Le budget', `m.file ${file.name}`]);
		expect(await first.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('is held back while the link of one of them is broken, unlike a file that the sender made', async () => {
		const { first, second, grace, chatId } = await makeGroup(stack(), 'eve', 'fay');
		await stack().simulator.postMessage(chatId, grace.id, '<p>Bonjour</p>');
		const { roomId } = await waitForInvite(second);
		await second.user.matrix.joinRoom(roomId);
		await waitForInvite(first);
		await first.user.matrix.joinRoom(roomId);
		// Revoked once no pass keeps the access token it made for the link, so that the link's next use
		// breaks it, as in broken-link.test.ts: a message of its own user.
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(second.teamsUserId);
		await second.user.matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForBotMessage(stack(), second.user, second.roomId, LINK_BROKEN_NOTICE);
		const own = makeFile(stack());
		const other = makeFile(stack(), {
			creatorId: randomUUID(),
			readerIds: [first.teamsUserId, second.teamsUserId]
		});

		await stack().simulator.postMessage(chatId, grace.id, '<p>Les budgets</p>', [], [own, other]);
		const shown = await waitForShown(stack(), first, roomId, 4);
		const notice = await waitForValue(async () => {
			const notices = await first.user.matrix.fetchNotices(roomId, stack().botUserId);
			return notices.find(({ body }) => body?.includes(other.name)) ?? null;
		}, 'the notice that names the file held back');

		expect(shown.slice(2)).toEqual(['m.text Les budgets', `m.file ${own.name}`]);
		expect(notice.body).toBe(
			`Le fichier « ${other.name} », envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`
		);
	});

	it('crosses in a chat that holds one internal user, whose account opens it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'gus', 'Hedy');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const file = makeFile(stack(), { creatorId: null, readerIds: [guest.teamsUserId] });

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Le budget</p>', [], [file]);
		const room = await joinPortalRoom(guest);
		const shown = await waitForShown(stack(), guest, room.roomId, 2);

		expect(shown).toEqual(['m.text Le budget', `m.file ${file.name}`]);
	});
});
