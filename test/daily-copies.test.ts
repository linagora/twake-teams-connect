import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForNotices,
	waitForRedacted
} from './harness/portal-rooms.js';
import { endCopyDay, fetchCopiedBytes, setCopiedBytes } from './harness/postgres.js';
import { useStack } from './harness/stack.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

// What the bridge copies of the images and files of one chat in a day at most.
const MAX_DAILY_COPIED_BYTES = 1024 * 1024 * 1024;

describe('the images and files that the bridge copies from one Teams chat in a day', () => {
	const stack = useStack({
		internalUsers: ['olga', 'paul', 'quinn', 'rita', 'sam', 'tess', 'uma']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	// A chat whose portal room is open, and what the bridge copied of it today.
	async function startCopiedChat(internalUser: string, teamsUserName: string, copiedBytes: number) {
		const started = await startChat(stack(), internalUser, teamsUserName);
		const { guest, teamsUser, chat } = started;
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await setCopiedBytes(stack().databaseUrl, chat.id, copiedBytes);
		return { ...started, room };
	}

	// A file's name is a canary: logs and the database never hold it.
	function makePdf(bytes = PDF) {
		const name = `Pièce ${stack().logGuard.makeCanary()}.pdf`;
		return { name, contentType: 'application/pdf', bytes };
	}

	function makeFileNotice(name: string): string {
		return `Le fichier « ${name} », envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`;
	}

	it('cross up to a bound: a notice tells the files and the images beyond it, which the bridge does not read, and the texts go on', async () => {
		const { guest, teamsUser, chat, room } = await startCopiedChat(
			'olga',
			'Grace',
			MAX_DAILY_COPIED_BYTES - 2 * PDF.byteLength
		);
		const files = [makePdf(), makePdf(), makePdf()] as const;

		const withFiles = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Les pièces</p>',
			[],
			files
		);
		const unreadFiles = await waitForLogLine(stack(), withFiles.messageId, 'files left unread');
		const withImage = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>La photo</p>',
			[{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }]
		);
		const unreadImages = await waitForLogLine(stack(), withImage.messageId, 'images left unread');
		const notices = await waitForNotices(stack(), guest, room, 2);
		const contents = await waitForContents(guest, room, 5);
		const reads = (await stack().simulator.listReads()).filter(({ chatId }) => chatId === chat.id);

		expect(contents.map(({ content }) => content['body'])).toEqual([
			'Bonjour',
			'Les pièces',
			files[0].name,
			files[1].name,
			'La photo'
		]);
		expect(notices.map(({ body }) => body)).toEqual([
			makeFileNotice(files[2].name),
			'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.'
		]);
		expect(reads.filter(({ operation }) => operation === 'readFile')).toHaveLength(2);
		expect(reads.filter(({ operation }) => operation === 'readImage')).toEqual([]);
		expect(unreadFiles).toMatchObject({ files: 3, unread: 1, reason: 'day used' });
		expect(unreadImages).toMatchObject({ images: 1, unread: 1, reason: 'day used' });
	});

	it('leave one larger than what the day still takes to Teams, and a smaller one after it crosses', async () => {
		const { guest, teamsUser, chat, room } = await startCopiedChat(
			'paul',
			'Hedy',
			MAX_DAILY_COPIED_BYTES - PDF.byteLength
		);
		const large = makePdf(Buffer.concat([PDF, PDF]));
		const small = makePdf(PDF.subarray(0, PDF.byteLength - 1));

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Les pièces</p>',
			[],
			[large, small]
		);
		const notRead = await waitForLogLine(stack(), posted.messageId, 'file not read');
		// One byte is left, which no image holds in.
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>La photo</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		const notices = await waitForNotices(stack(), guest, room, 2);
		const contents = await waitForContents(guest, room, 4);

		expect(contents.map(({ content }) => content['body'])).toEqual([
			'Bonjour',
			'Les pièces',
			small.name,
			'La photo'
		]);
		expect(notices.map(({ body }) => body)).toEqual([
			makeFileNotice(large.name),
			'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.'
		]);
		expect(notRead).toMatchObject({ failure: 'UNSUPPORTED', maxBytes: PDF.byteLength });
		expect(await fetchCopiedBytes(stack().databaseUrl, chat.id)).toBe(MAX_DAILY_COPIED_BYTES - 1);
	});

	it('cross again the next day', async () => {
		const { guest, teamsUser, chat, room } = await startCopiedChat(
			'quinn',
			'Ada',
			MAX_DAILY_COPIED_BYTES
		);
		const file = makePdf();
		await endCopyDay(stack().databaseUrl, chat.id);

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une pièce</p>', [], [file]);
		const contents = await waitForContents(guest, room, 3);

		expect(contents.at(-1)?.content).toMatchObject({ msgtype: 'm.file', body: file.name });
		expect(await fetchCopiedBytes(stack().databaseUrl, chat.id)).toBe(PDF.byteLength);
	});

	it('count for their own chat: those of another chat of the same person cross', async () => {
		const { guest, chat } = await startCopiedChat('rita', 'Mary', MAX_DAILY_COPIED_BYTES);
		const other = await addTeamsUser(stack(), 'Joan');
		const otherChat = await stack().simulator.createChat('oneOnOne', [other.id, guest.teamsUserId]);
		const file = makePdf();

		await stack().simulator.postMessage(otherChat.id, other.id, '<p>Une pièce</p>', [], [file]);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 2);

		expect(contents.at(-1)?.content).toMatchObject({ msgtype: 'm.file', body: file.name });
		const { databaseUrl } = stack();
		expect(await fetchCopiedBytes(databaseUrl, otherChat.id)).toBe(PDF.byteLength);
		expect(await fetchCopiedBytes(databaseUrl, chat.id)).toBe(MAX_DAILY_COPIED_BYTES);
	});

	it('count for the earlier messages that a portal room opens with', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'uma');
		const teamsUser = await addTeamsUser(stack(), 'Kate');
		const { simulator } = stack();
		await simulator.setFileConsent(stack().teams.partner.id, true);
		// Graph loses the notifications of the chat and of its first message, which only the history of
		// the room that the next message opens shows.
		await simulator.dropNextNotifications(1);
		const chat = await simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
		await simulator.dropNextNotifications(1);
		await simulator.postMessage(chat.id, teamsUser.id, '<p>Avant</p>', [], [makePdf()]);

		await simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 3);

		expect(contents.map(({ content }) => content['msgtype'])).toEqual([
			'm.text',
			'm.file',
			'm.text'
		]);
		expect(await fetchCopiedBytes(stack().databaseUrl, chat.id)).toBe(PDF.byteLength);
	});

	it('count again when a message shows again, its deletion undone', async () => {
		const { guest, teamsUser, chat, room } = await startCopiedChat(
			'sam',
			'Lise',
			MAX_DAILY_COPIED_BYTES - PDF.byteLength
		);
		const file = makePdf();

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une pièce</p>',
			[],
			[file]
		);
		await waitForContents(guest, room, 3);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		await waitForRedacted(guest, room, 2);
		await stack().simulator.undoMessageDeletion(chat.id, posted.messageId);
		const [notice] = await waitForNotices(stack(), guest, room, 1);

		expect(notice?.body).toBe(makeFileNotice(file.name));
	});

	it('count once when a message is handled again after a failure', async () => {
		const { guest, teamsUser, chat, room } = await startCopiedChat('tess', 'Rosa', 0);
		// The image is copied, then Teams throttles the file's read, and the whole message goes again.
		await stack().simulator.scriptFaults('readFile', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>La photo et sa pièce</p>',
			[{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }],
			[makePdf()]
		);
		await waitForLogLine(stack(), posted.messageId, 'notification postponed');
		await waitForContents(guest, room, 4);
		await waitForLogLine(stack(), posted.messageId, 'notification handled');

		expect(await fetchCopiedBytes(stack().databaseUrl, chat.id)).toBe(
			PNG.byteLength + PDF.byteLength
		);
	});
});
