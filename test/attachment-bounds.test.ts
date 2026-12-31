import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import { PNG } from './harness/media.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

// What one handling of a message reads at most.
const IMAGES_READ = 20;
const FILES_READ = 10;

// The bridge spaces the reads of one chat's images by 1.2 seconds: twenty of them take about 25 seconds.
const SLOW_READS = { timeoutMs: 90_000 };

const ITEM_NOT_SHOWN =
	'Un élément d’un message envoyé dans Teams, une carte par exemple, ne peut pas être affiché ici : ouvrez Teams pour le voir.';

describe('the images and files of one Teams message', () => {
	const stack = useStack({ internalUsers: ['olga', 'paul', 'rita'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('are read up to a bound, and a notice tells the images beyond it, after the text and the images that crossed', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'olga', 'Grace');
		const word = stack().logGuard.makeCanary();
		const images = Array.from({ length: IMAGES_READ + 2 }, () => ({
			id: stack().logGuard.makeCanary(),
			contentType: 'image/png',
			bytes: PNG
		}));

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${word}</p>`,
			images
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room, 1, SLOW_READS);
		const contents = await waitForContents(guest, room, 1 + IMAGES_READ, SLOW_READS);
		const reads = (await stack().simulator.listReads()).filter(
			({ operation, messageId }) => operation === 'readImage' && messageId === posted.messageId
		);
		const unread = await waitForLogLine(stack(), posted.messageId, 'images left unread');

		expect(contents.map(({ content }) => content['msgtype'])).toEqual([
			'm.text',
			...Array.from({ length: IMAGES_READ }, () => 'm.image')
		]);
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: '2 images envoyées dans Teams n’ont pas pu être transmises : ouvrez Teams pour les voir.',
				inReplyTo: contents[0]?.eventId
			}
		]);
		expect(reads).toHaveLength(IMAGES_READ);
		expect(unread).toMatchObject({ images: IMAGES_READ + 2, unread: 2, reason: 'too many' });
	}, 180_000);

	it('are read up to a bound, and a notice names the files beyond it, after the files that crossed', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'paul', 'Hedy');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const word = stack().logGuard.makeCanary();
		// The files' names are canaries: logs and the database never hold them.
		const names = Array.from(
			{ length: FILES_READ + 2 },
			(_, index) => `Pièce ${String(index + 1)} ${stack().logGuard.makeCanary()}.pdf`
		);

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${word}</p>`,
			[],
			names.map((name) => ({ name, contentType: 'application/pdf', bytes: PDF }))
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room);
		const contents = await waitForContents(guest, room, 1 + FILES_READ);
		const reads = (await stack().simulator.listReads()).filter(
			({ operation, chatId }) => operation === 'readFile' && chatId === chat.id
		);
		const unread = await waitForLogLine(stack(), posted.messageId, 'files left unread');

		expect(contents.map(({ content }) => content['body'])).toEqual([
			word,
			...names.slice(0, FILES_READ)
		]);
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: `Les fichiers « ${names[10]} » et « ${names[11]} », envoyés dans Teams, n’ont pas pu être transmis : ouvrez Teams pour les voir.`,
				inReplyTo: contents[0]?.eventId
			}
		]);
		expect(reads).toHaveLength(FILES_READ);
		expect(unread).toMatchObject({ files: FILES_READ + 2, unread: 2, reason: 'too many' });
	}, 120_000);

	it('leave the notice of their files within the size of an event: it names as many as were read, and the items beyond are told apart', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'rita', 'Joan');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const word = stack().logGuard.makeCanary();
		// A thousand attachments hold a name each, which no notice carries whole.
		const names = Array.from(
			{ length: 1_000 },
			(_, index) => `Pièce ${String(index + 1)} ${stack().logGuard.makeCanary()}.pdf`
		);

		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${word}</p>`,
			[],
			names.map((name) => ({ name, contentType: 'application/pdf', bytes: PDF }))
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room, 2);
		const [first] = await waitForContents(guest, room, 1);

		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: expect.stringContaining(`« ${names[FILES_READ]} »`),
				inReplyTo: first?.eventId
			},
			{ eventId: expect.any(String), body: ITEM_NOT_SHOWN, inReplyTo: first?.eventId }
		]);
		const [firstNotice] = notices;
		expect(firstNotice?.body).not.toContain(names[FILES_READ + FILES_READ] ?? '');
		expect(firstNotice?.body?.length).toBeLessThan(4_000);
	}, 120_000);
});

describe('a Teams message whose handling used its time', () => {
	// A pass counts as stuck after two seconds, and its entry works for half of that.
	const stack = useStack({ internalUsers: ['quinn'], env: { WORKER_STUCK_SECONDS: '2' } });
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.setDelay(0);
	});

	it('crosses with its text, and a notice tells the images it had no time to read', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'quinn', 'Ines');
		const word = stack().logGuard.makeCanary();
		const images = Array.from({ length: 4 }, () => ({
			id: stack().logGuard.makeCanary(),
			contentType: 'image/png',
			bytes: PNG
		}));
		// Each call to Teams takes longer than the entry's time, which the calls before the images use.
		await stack().simulator.setDelay(1_500);

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${word}</p>`,
			images
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room, 1, SLOW_READS);
		const contents = await waitForContents(guest, room, 1, SLOW_READS);
		const reads = (await stack().simulator.listReads()).filter(
			({ operation, messageId }) => operation === 'readImage' && messageId === posted.messageId
		);
		const unread = await waitForLogLine(stack(), posted.messageId, 'images left unread');

		expect(contents.map(({ content }) => content['body'])).toEqual([word]);
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: '4 images envoyées dans Teams n’ont pas pu être transmises : ouvrez Teams pour les voir.',
				inReplyTo: contents[0]?.eventId
			}
		]);
		expect(reads).toEqual([]);
		expect(unread).toMatchObject({ images: 4, unread: 4, reason: 'out of time' });
	}, 120_000);
});
