import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DomUtils, parseDocument } from 'htmlparser2';
import { afterEach, describe, expect, it } from 'vitest';

import { visit } from './harness/browser.js';
import {
	expectPageInLanguage,
	LANGUAGE_CHOICES,
	LANGUAGES,
	type Language
} from './harness/languages.js';
import { askBot, hideIssuedTokens } from './harness/linking.js';
import { saveStoredFileUrl, type UploadedFile } from './harness/file-urls.js';
import { fetchMetric } from './harness/metrics.js';
import { makePagePolicy } from './harness/page-look.js';
import { countFileUrls, dumpDatabase, fetchSendState } from './harness/postgres.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite,
	waitForNotices,
	type JoinedRoom
} from './harness/portal-rooms.js';
import type { ChatMessage } from './harness/simulator.js';
import {
	getHomeserverProxy,
	getTwakeChat,
	hideTwakeChatTokens,
	useStack,
	type Stack
} from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The bytes of a PDF, 12,345 of them, which the Teams message gives as 12,3 ko.
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(12_336, 0x25)]);
// The file of the URLs tests store as the bridge stores the URLs it makes.
const STORED_FILE: UploadedFile = {
	bytes: PDF,
	contentType: 'application/pdf',
	fileName: 'ordre-du-jour.pdf'
};
// A page that would change its title if a browser ran it.
const PAGE = Buffer.from('<!doctype html><title>page</title><script>document.title="ran"</script>');
// The bytes of a video and of a sound, 2,500 and 1,000 of them, which the Teams message gives as
// 2,5 ko and 1 ko.
const VIDEO = Buffer.concat([Buffer.from('\0\0\0\x18ftypmp42'), Buffer.alloc(2_488, 0)]);
const SOUND = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(996, 0)]);
// The largest image the bridge sends to Teams, and one a byte past it, which the message gives as
// 3 Mo.
const LARGEST_SENT_IMAGE = Buffer.alloc(3_000_000, 1);
const LARGE_IMAGE = Buffer.alloc(3_000_001, 1);
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1_000;
// The title of the page of a file URL that serves nothing, in each language of the pages.
const NO_FILE_TITLES: Readonly<Record<Language, string>> = {
	de: 'Datei nicht gefunden',
	en: 'File not found',
	es: 'Archivo no encontrado',
	fr: 'Fichier introuvable',
	it: 'File non trovato',
	ru: 'Файл не найден',
	vi: 'Không tìm thấy tệp'
};

describe('files an internal user sends in a portal room', () => {
	const stack = useStack({
		internalUsers: [
			'ada',
			'bea',
			'cid',
			'dan',
			'eve',
			'fay',
			'hal',
			'ivy',
			'jon',
			'kai',
			'lea',
			'mia'
		],
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
		const proxy = getHomeserverProxy(stack());
		proxy.setDownloadFault('none');
		proxy.releaseDownloads();
	});

	it("reach the Teams chat from the internal user's account as a message that gives the file at its file URL, the caption, then the file's name, which opens the URL, its size and the day the URL expires, seven days on, with no notice, and the URL shows a PDF to whoever opens it", async () => {
		const room = await openPortalRoom(stack(), 'ada', 'Nora');
		// The caption and the file's name are canaries: logs and the database never hold them.
		const caption = stack().logGuard.makeCanary();
		const name = `${stack().logGuard.makeCanary()}.pdf`;
		const sentAfter = new Date();

		await sendFile(room, { bytes: PDF, type: 'application/pdf', name, caption });
		const message = await waitForFileMessage(stack(), room, name);
		const sentBefore = new Date();
		const fileUrl = new URL(message.href);
		const secret = stack().logGuard.addCanary(fileUrl.pathname.slice('/files/'.length));
		// Whoever has the URL opens it, without a sign-in.
		const opened = await fetch(fileUrl);

		expect(message.caption).toBe(caption);
		expect(fileUrl.origin).toBe(new URL(stack().bridge.httpUrl).origin);
		expect(fileUrl.pathname).toMatch(/^\/files\/[A-Za-z0-9_-]{43}$/);
		expect(describeFileDetailsBetween('12,3 ko', sentAfter, sentBefore)).toContain(message.details);
		expect(opened.status).toBe(200);
		expect((await readBytes(opened)).equals(PDF)).toBe(true);
		expect(readSafetyHeaders(opened)).toEqual({
			type: 'application/pdf',
			disposition: 'inline',
			...SAFETY_HEADERS
		});
		expect(await holdsNone(stack(), [caption, name, secret])).toBe(true);
		expect(await room.guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it("download under the file's name when a browser would not show their type, a page included, and give no size the event does not", async () => {
		const room = await openPortalRoom(stack(), 'bea', 'Olga');
		const name = `${stack().logGuard.makeCanary()} été.html`;
		const sentAfter = new Date();

		await sendFile(room, { bytes: PAGE, type: 'text/html', name, declaredSize: null });
		const message = await waitForFileMessage(stack(), room, name);
		const sentBefore = new Date();
		const opened = await fetch(message.href);

		expect(message.caption).toBe('');
		expect(describeFileDetailsBetween(null, sentAfter, sentBefore)).toContain(message.details);
		expect(opened.status).toBe(200);
		expect((await readBytes(opened)).equals(PAGE)).toBe(true);
		expect(readSafetyHeaders(opened)).toEqual({
			type: expect.stringMatching(/^text\/html\b/),
			disposition: 'attachment',
			...SAFETY_HEADERS
		});
		expect(readFileName(opened)).toBe(name);
	});

	it("answer an unknown URL, and any other address under /files, with one page in the reader's language, French when it names none of the seven, and a 404", async () => {
		const unknown = makeUnknownUrl(stack());
		const others = [new URL(`${unknown.href}/`), new URL('/files', unknown)];

		const answer = await fetch(unknown);
		const page = await answer.text();
		const otherAnswers = await Promise.all(others.map(async (url) => fetch(url)));
		const inEachLanguage = await Promise.all(
			LANGUAGE_CHOICES.map(async ([acceptLanguage, language]) => ({
				acceptLanguage,
				language,
				page: await visit(unknown, { 'accept-language': acceptLanguage })
			}))
		);

		expect(answer.status).toBe(404);
		expect(readSafetyHeaders(answer)).toEqual(makePageSafetyHeaders(page));
		expect(page).toContain('Aucun fichier n’est disponible à cette adresse');
		expect(page).not.toContain('No file is available at this address');
		for (const other of otherAnswers) {
			expect(other.status).toBe(404);
			expect(readSafetyHeaders(other)).toEqual(readSafetyHeaders(answer));
			expect(await other.text()).toBe(page);
		}
		for (const { acceptLanguage, language, page: inLanguage } of inEachLanguage) {
			expect(inLanguage.status, acceptLanguage).toBe(404);
			expect(inLanguage.html, acceptLanguage).toContain(`<h1>${NO_FILE_TITLES[language]}</h1>`);
			// One language alone: the title of no other language is on the page.
			for (const other of LANGUAGES.filter((candidate) => candidate !== language)) {
				expect(inLanguage.html, acceptLanguage).not.toContain(NO_FILE_TITLES[other]);
			}
			expectPageInLanguage(inLanguage, language, acceptLanguage);
		}
	});

	it('reach Teams once when Teams throttles their first send, at the one URL the store keeps for the event, which serves the file', async () => {
		const room = await openPortalRoom(stack(), 'cid', 'Pia');
		await stack().simulator.scriptFaults('sendFileUrl', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);
		const name = `${stack().logGuard.makeCanary()}.pdf`;

		const eventId = await sendFile(room, { bytes: PDF, type: 'application/pdf', name });
		const message = await waitForFileMessage(stack(), room, name);
		const opened = await fetch(message.href);
		const fromGuest = (await stack().simulator.listMessages(room.chatId)).filter(
			({ fromId }) => fromId === room.guest.teamsUserId
		);

		expect(fromGuest).toHaveLength(1);
		expect(await countFileUrls(stack().databaseUrl, eventId)).toBe(1);
		expect(opened.status).toBe(200);
		expect((await readBytes(opened)).equals(PDF)).toBe(true);
	});

	it('answer a file Teams refuses with the failure notice in reply', async () => {
		const room = await openPortalRoom(stack(), 'dan', 'Rose');
		await stack().simulator.scriptFaults('sendFileUrl', [{ kind: 'refused' }]);

		const eventId = await sendFile(room, {
			bytes: PDF,
			type: 'application/pdf',
			name: 'compte-rendu.pdf'
		});
		const notices = await waitForNotices(stack(), room.guest, room);

		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: 'Ce message n’a pas pu être envoyé dans Teams.',
				inReplyTo: eventId
			}
		]);
	});

	it('cross as a reply without the fallback that quotes the message it answers', async () => {
		const room = await openPortalRoom(stack(), 'eve', 'Sara');
		const [first] = await room.guest.user.matrix.fetchMessages(room.roomId, room.ghostUserId);
		const caption = stack().logGuard.makeCanary();
		const name = `${stack().logGuard.makeCanary()}.pdf`;

		await sendFile(room, {
			bytes: PDF,
			type: 'application/pdf',
			name,
			caption: `> <${room.ghostUserId}> Bonjour\n\n${caption}`,
			inReplyTo: first?.eventId ?? ''
		});
		const message = await waitForFileMessage(stack(), room, name);

		expect(message.caption).toBe(caption);
	});

	it('reach the Teams chat at their file URLs when they send a video or a sound, which download under their names', async () => {
		const room = await openPortalRoom(stack(), 'hal', 'Tara');
		const caption = stack().logGuard.makeCanary();
		const videoName = `${stack().logGuard.makeCanary()}.mp4`;
		const soundName = `${stack().logGuard.makeCanary()}.ogg`;
		const sentAfter = new Date();

		await sendFile(room, {
			msgtype: 'm.video',
			bytes: VIDEO,
			type: 'video/mp4',
			name: videoName,
			caption
		});
		await sendFile(room, { msgtype: 'm.audio', bytes: SOUND, type: 'audio/ogg', name: soundName });
		const video = await waitForFileMessage(stack(), room, videoName);
		const sound = await waitForFileMessage(stack(), room, soundName);
		const sentBefore = new Date();
		const openedVideo = await fetch(video.href);
		const openedSound = await fetch(sound.href);

		expect([video.caption, sound.caption]).toEqual([caption, '']);
		expect(describeFileDetailsBetween('2,5 ko', sentAfter, sentBefore)).toContain(video.details);
		expect(describeFileDetailsBetween('1 ko', sentAfter, sentBefore)).toContain(sound.details);
		expect((await readBytes(openedVideo)).equals(VIDEO)).toBe(true);
		expect((await readBytes(openedSound)).equals(SOUND)).toBe(true);
		expect([openedVideo, openedSound].map(readSafetyHeaders)).toEqual([
			{ type: 'video/mp4', disposition: 'attachment', ...SAFETY_HEADERS },
			{ type: 'audio/ogg', disposition: 'attachment', ...SAFETY_HEADERS }
		]);
		expect([openedVideo, openedSound].map(readFileName)).toEqual([videoName, soundName]);
		expect(await room.guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('reach the Teams chat at its file URL, with no notice, when an image is past the 3 MB the bridge sends, whether its event says so or the bridge finds it as it downloads it, and show it to whoever opens it, while an image of 3 MB still shows in its message', async () => {
		const room = await openPortalRoom(stack(), 'ivy', 'Uma');
		const caption = stack().logGuard.makeCanary();
		const declaredName = `${stack().logGuard.makeCanary()}.png`;
		const unsizedName = `${stack().logGuard.makeCanary()}.png`;
		const understatedName = `${stack().logGuard.makeCanary()}.png`;
		const sentAfter = new Date();

		const large = { msgtype: 'm.image', bytes: LARGE_IMAGE, type: 'image/png' } as const;
		await sendFile(room, { ...large, name: declaredName, caption });
		await sendFile(room, { ...large, name: unsizedName, declaredSize: null });
		await sendFile(room, { ...large, name: understatedName, declaredSize: 1_000 });
		await sendFile(room, {
			msgtype: 'm.image',
			bytes: LARGEST_SENT_IMAGE,
			type: 'image/png',
			name: 'plan.png'
		});
		const declared = await waitForFileMessage(stack(), room, declaredName);
		const unsized = await waitForFileMessage(stack(), room, unsizedName);
		const understated = await waitForFileMessage(stack(), room, understatedName);
		const shown = await waitForValue(
			async () =>
				(await stack().simulator.listMessages(room.chatId)).find(
					({ fromId, images }) => fromId === room.guest.teamsUserId && images.length > 0
				) ?? null,
			'the image of 3 MB in the Teams chat'
		);
		const sentBefore = new Date();
		const opened = await fetch(declared.href);

		expect(declared.caption).toBe(caption);
		expect(describeFileDetailsBetween('3 Mo', sentAfter, sentBefore)).toContain(declared.details);
		expect(describeFileDetailsBetween(null, sentAfter, sentBefore)).toContain(unsized.details);
		expect(describeFileDetailsBetween(null, sentAfter, sentBefore)).toContain(understated.details);
		expect(opened.status).toBe(200);
		expect((await readBytes(opened)).equals(LARGE_IMAGE)).toBe(true);
		expect(readSafetyHeaders(opened)).toEqual({
			type: 'image/png',
			disposition: 'inline',
			...SAFETY_HEADERS
		});
		expect(shown.images).toEqual([
			{ contentType: 'image/png', base64: LARGEST_SENT_IMAGE.toString('base64') }
		]);
		expect(await room.guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it("reach a group chat from its portal room the same way, a file, a video, a sound and a large image, from the internal user's account", async () => {
		const room = await openGroupPortalRoom(stack(), 'jon');
		const files: readonly FileToSend[] = [
			{ msgtype: 'm.file', bytes: PDF, type: 'application/pdf', name: 'ordre-du-jour.pdf' },
			{ msgtype: 'm.video', bytes: VIDEO, type: 'video/mp4', name: 'atelier.mp4' },
			{ msgtype: 'm.audio', bytes: SOUND, type: 'audio/ogg', name: 'message.ogg' },
			{ msgtype: 'm.image', bytes: LARGE_IMAGE, type: 'image/png', name: 'plan.png' }
		];
		const sizes = ['12,3 ko', '2,5 ko', '1 ko', '3 Mo'];
		const sentAfter = new Date();

		for (const file of files) await sendFile(room, file);
		const messages = await Promise.all(
			files.map(async ({ name }) => waitForFileMessage(stack(), room, name))
		);
		const sentBefore = new Date();
		const served = await Promise.all(
			messages.map(async ({ href }) => readBytes(await fetch(href)))
		);

		for (const [index, message] of messages.entries()) {
			expect(describeFileDetailsBetween(sizes[index] ?? null, sentAfter, sentBefore)).toContain(
				message.details
			);
			expect(served[index]?.equals(files[index]?.bytes ?? Buffer.alloc(0))).toBe(true);
		}
		expect(await room.guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it("answer the 404 page at once when the internal user deletes the file's event, leave its Teams message, and keep serving their other files once their link ends", async () => {
		const room = await openPortalRoom(stack(), 'fay', 'Vera');
		const keptName = `${stack().logGuard.makeCanary()}.pdf`;
		const deletedName = `${stack().logGuard.makeCanary()}.pdf`;
		await sendFile(room, { bytes: PDF, type: 'application/pdf', name: keptName });
		const deletedEventId = await sendFile(room, {
			bytes: PDF,
			type: 'application/pdf',
			name: deletedName
		});
		const kept = await waitForFileMessage(stack(), room, keptName);
		const deleted = await waitForFileMessage(stack(), room, deletedName);
		const servedBefore = await fetch(deleted.href);
		await servedBefore.arrayBuffer();

		await room.guest.user.matrix.redact(room.roomId, deletedEventId);
		const ended = await waitForValue(async () => {
			const answer = await fetch(deleted.href);
			return answer.status === 404 ? answer : null;
		}, "the deleted file's URL to end");
		const unknown = await fetch(makeUnknownUrl(stack()));
		// The link still stands: the Teams message would go now if the bridge forwarded deletions.
		const teamsMessages = await stack().simulator.listMessages(room.chatId);
		const unlinked = await askBot(stack(), room.guest.user, room.guest.roomId, 'unlink');
		const servedOnceUnlinked = await fetch(kept.href);

		expect(servedBefore.status).toBe(200);
		expect(await ended.text()).toBe(await unknown.text());
		expect(
			teamsMessages
				.filter(({ fromId }) => fromId === room.guest.teamsUserId)
				.map((message) => readFileUrlMessage(message).linkText)
		).toEqual([keptName, deletedName]);
		expect(unlinked).toBe(
			`Liaison supprimée : ${stack().teams.partner.name}. Vous quittez les salons de ce tenant.`
		);
		expect(servedOnceUnlinked.status).toBe(200);
		expect((await readBytes(servedOnceUnlinked)).equals(PDF)).toBe(true);
	});

	it('answer the 404 page for a URL whose media the homeserver does not have, and count it not found', async () => {
		const room = await openPortalRoom(stack(), 'kai', 'Wanda');
		const name = `${stack().logGuard.makeCanary()}.pdf`;
		const notFound = await fetchOpenings(stack(), 'not_found');

		await sendFile(room, { bytes: PDF, type: 'application/pdf', name, missingMedia: true });
		const message = await waitForFileMessage(stack(), room, name);
		const opened = await fetch(message.href);
		const unknown = await fetch(makeUnknownUrl(stack()));

		expect(opened.status).toBe(404);
		expect(await opened.text()).toBe(await unknown.text());
		expect(await fetchOpenings(stack(), 'not_found')).toBe(notFound + 2);
	});

	it("answer a page in the reader's language that asks to retry, with a 503, while the homeserver fails or does not answer, then serve the file once it answers again, and count each opening", async () => {
		const room = await openPortalRoom(stack(), 'lea', 'Xena');
		const name = `${stack().logGuard.makeCanary()}.pdf`;
		await sendFile(room, { bytes: PDF, type: 'application/pdf', name });
		const message = await waitForFileMessage(stack(), room, name);
		const served = await fetchOpenings(stack(), 'served');
		const unavailable = await fetchOpenings(stack(), 'unavailable');
		const proxy = getHomeserverProxy(stack());

		proxy.setDownloadFault('server_error');
		const failing = await fetch(message.href);
		const failingForGerman = await fetch(message.href, {
			headers: { 'accept-language': 'de-DE,de;q=0.9,en;q=0.5' }
		});
		proxy.setDownloadFault('no_answer');
		const silent = await fetch(message.href);
		proxy.setDownloadFault('none');
		const answering = await fetch(message.href);

		const page = await failing.text();
		const pageForGerman = await failingForGerman.text();
		expect([failing.status, failingForGerman.status, silent.status, answering.status]).toEqual([
			503, 503, 503, 200
		]);
		expect(page).toContain(
			'Ce fichier est momentanément indisponible. Réessayez dans quelques minutes.'
		);
		expect(page).not.toContain('This file is unavailable for now');
		expect(pageForGerman).toContain(
			'Diese Datei ist vorübergehend nicht verfügbar. Versuchen Sie es in einigen Minuten erneut.'
		);
		expect(pageForGerman).not.toContain('Ce fichier est momentanément indisponible');
		expect(await silent.text()).toBe(page);
		expect(readSafetyHeaders(failing)).toEqual(makePageSafetyHeaders(page));
		expect(failing.headers.get('content-language')).toBe('fr');
		expect(failingForGerman.headers.get('content-language')).toBe('de');
		expect((await readBytes(answering)).equals(PDF)).toBe(true);
		expect(await fetchOpenings(stack(), 'served')).toBe(served + 1);
		expect(await fetchOpenings(stack(), 'unavailable')).toBe(unavailable + 3);
	});

	// The send queue reads an image's event before it downloads the image: a deletion during the
	// download comes before the URL is saved, and finds none to delete.
	it('make no Teams message, and keep no file URL, of an image whose event the internal user deletes while the bridge downloads it to find it past 3 MB', async () => {
		const room = await openPortalRoom(stack(), 'mia', 'Yara');
		const proxy = getHomeserverProxy(stack());
		proxy.setDownloadFault('held');

		const eventId = await sendFile(room, {
			msgtype: 'm.image',
			bytes: LARGE_IMAGE,
			type: 'image/png',
			name: 'plan.png',
			declaredSize: null
		});
		await waitUntil(async () => proxy.countHeldDownloads() > 0, 'the image download held');
		await room.guest.user.matrix.redact(room.roomId, eventId);
		proxy.setDownloadFault('none');
		proxy.releaseDownloads();
		const ended = await waitForValue(async () => {
			const state = await fetchSendState(stack().databaseUrl, eventId);
			return state === 'sent' || state === 'failed' ? state : null;
		}, 'the send to end');

		expect(ended).toBe('failed');
		expect(await countFileUrls(stack().databaseUrl, eventId)).toBe(0);
		expect(
			(await stack().simulator.listMessages(room.chatId)).filter(
				({ fromId }) => fromId === room.guest.teamsUserId
			)
		).toEqual([]);
	});

	// The tests of a bridge that makes no file URL store one this way.
	it('serve the file of a URL stored as the bridge stores the URLs it makes', async () => {
		const uploader = await stack().registerUser('nia');
		const secret = await saveStoredFileUrl(stack(), uploader, STORED_FILE);

		const opened = await fetch(makeFileUrl(stack(), secret));

		expect(opened.status).toBe(200);
		expect((await readBytes(opened)).equals(PDF)).toBe(true);
	});
});

// What follows the name of a file in the Teams message is read by the Teams users of the chat, so
// it is in the bridge's language, whichever one the person who sent the file reads (#352).
describe('files an internal user sends in a portal room of an Italian bridge', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['nina'],
		env: { BRIDGE_LANGUAGE: 'it' }
	});
	hideTwakeChatTokens(stack);
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("reach the Teams chat with their size and the day their URL expires in the bridge's Italian, whatever the person who sent them reads", async () => {
		const room = await openPortalRoom(stack(), 'nina', 'Nora');
		getTwakeChat(stack()).setLanguage(room.guest.user.matrix.userId, 'de');
		const name = `${stack().logGuard.makeCanary()}.pdf`;
		const sentAfter = new Date();

		await sendFile(room, { bytes: PDF, type: 'application/pdf', name });
		const message = await waitForFileMessage(stack(), room, name);
		const sentBefore = new Date();

		expect(
			describeFileDetailsBetween('12,3 kB', sentAfter, sentBefore, SEVEN_DAYS_MS, ITALIAN)
		).toContain(message.details);
	});
});

describe('file URLs the bridge admin turned off', () => {
	const stack = useStack({ internalUsers: ['max'], env: { FILE_URLS_ENABLED: 'false' } });
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('leave a file, a video and a sound out of the Teams chat, each answered with a notice that the bridge sends no files there, make no file URL, send an image of 3 MB as before, and answer a larger one with the notice of its size, whether its event gives it or not', async () => {
		const room = await openPortalRoom(stack(), 'max', 'Nora');
		// The names are canaries: logs and the database never hold them.
		const name = (extension: string): string => `${stack().logGuard.makeCanary()}.${extension}`;
		const largeImage = { msgtype: 'm.image', bytes: LARGE_IMAGE, type: 'image/png' } as const;
		const files: readonly FileToSend[] = [
			{ msgtype: 'm.file', bytes: PDF, type: 'application/pdf', name: name('pdf') },
			{ msgtype: 'm.video', bytes: VIDEO, type: 'video/mp4', name: name('mp4') },
			{ msgtype: 'm.audio', bytes: SOUND, type: 'audio/ogg', name: name('ogg') },
			{ ...largeImage, name: name('png') },
			{ ...largeImage, name: name('png'), declaredSize: null }
		];
		const noFiles =
			'Ce fichier n’a pas été envoyé dans Teams : la passerelle n’y envoie pas de fichiers.';
		const tooLarge =
			'Cette image n’a pas été envoyée dans Teams : elle dépasse 3 Mo, la taille que la passerelle peut y envoyer.';

		const eventIds: string[] = [];
		for (const file of files) eventIds.push(await sendFile(room, file));
		await sendFile(room, {
			msgtype: 'm.image',
			bytes: LARGEST_SENT_IMAGE,
			type: 'image/png',
			name: 'plan.png'
		});
		const notices = await waitForValue(async () => {
			const found = await room.guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
			return found.length >= files.length ? found : null;
		}, 'a notice for each file and for the large image');
		const fromGuest = await waitForValue(async () => {
			const messages = await stack().simulator.listMessages(room.chatId);
			const sent = messages.filter(({ fromId }) => fromId === room.guest.teamsUserId);
			return sent.length > 0 ? sent : null;
		}, 'the image of 3 MB in the Teams chat');

		expect(new Map(notices.map(({ inReplyTo, body }) => [inReplyTo, body]))).toEqual(
			new Map([
				[eventIds[0], noFiles],
				[eventIds[1], noFiles],
				[eventIds[2], noFiles],
				[eventIds[3], tooLarge],
				[eventIds[4], tooLarge]
			])
		);
		expect(notices).toHaveLength(files.length);
		expect(fromGuest.map(({ images }) => images)).toEqual([
			[{ contentType: 'image/png', base64: LARGEST_SENT_IMAGE.toString('base64') }]
		]);
		for (const eventId of eventIds) {
			expect(await countFileUrls(stack().databaseUrl, eventId)).toBe(0);
		}
		expect(
			await holdsNone(
				stack(),
				files.map((file) => file.name)
			)
		).toBe(true);
	});

	it('answer the 404 page for a URL the store holds, as one made before they were turned off', async () => {
		const uploader = await stack().registerUser('ned');
		const secret = await saveStoredFileUrl(stack(), uploader, STORED_FILE);

		const opened = await fetch(makeFileUrl(stack(), secret));
		const unknown = await fetch(makeUnknownUrl(stack()));
		const page = await opened.text();

		expect(opened.status).toBe(404);
		expect(page).toBe(await unknown.text());
		expect(readSafetyHeaders(opened)).toEqual(makePageSafetyHeaders(page));
	});
});

describe('file URLs past the lifetime the bridge admin sets', () => {
	const LIFETIME_SECONDS = 10;
	const stack = useStack({
		internalUsers: ['gil'],
		env: { FILE_URL_LIFETIME_SECONDS: String(LIFETIME_SECONDS) }
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('answer the page of an unknown URL once expired, and forget its record', async () => {
		const room = await openPortalRoom(stack(), 'gil', 'Nora');
		const name = `${stack().logGuard.makeCanary()}.pdf`;

		const eventId = await sendFile(room, { bytes: PDF, type: 'application/pdf', name });
		const message = await waitForFileMessage(stack(), room, name);
		// The URL was made before its message reached Teams.
		const expiredBy = Date.now() + LIFETIME_SECONDS * 1_000;
		const served = await fetch(message.href);
		await served.arrayBuffer();
		await sleep(expiredBy - Date.now() + 500);
		const expired = await fetch(message.href);
		const unknown = await fetch(makeUnknownUrl(stack()));

		expect(served.status).toBe(200);
		expect(expired.status).toBe(404);
		expect(await expired.text()).toBe(await unknown.text());
		await waitUntil(
			async () => (await countFileUrls(stack().databaseUrl, eventId)) === 0,
			"the expired URL's record to go"
		);
	});
});

// A portal room the internal user joined, and the Teams chat it stands for.
interface PortalRoom {
	readonly guest: LinkedGuest;
	readonly chatId: string;
	readonly roomId: string;
}

// A 1:1's portal room the internal user joined, once the Teams user's first message showed there,
// with the ghost of the Teams user.
async function openPortalRoom(
	stack: Stack,
	internalUser: string,
	teamsUserName: string
): Promise<PortalRoom & JoinedRoom> {
	const started = await startChat(stack, internalUser, teamsUserName);
	await stack.simulator.postMessage(started.chat.id, started.teamsUser.id, '<p>Bonjour</p>');
	const room = await joinPortalRoom(started.guest);
	await waitForContents(started.guest, room, 1);
	return { guest: started.guest, chatId: started.chat.id, ...room };
}

// A group chat's portal room the internal user joined, once the bridge bot invited them to it.
async function openGroupPortalRoom(stack: Stack, internalUser: string): Promise<PortalRoom> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const kurt = await addTeamsUser(stack, 'Kurt');
	const lena = await addTeamsUser(stack, 'Lena');
	const chat = await stack.simulator.createChat(
		'group',
		[kurt.id, lena.id, guest.teamsUserId],
		'Équipe'
	);
	await stack.simulator.postMessage(chat.id, kurt.id, '<p>Bonjour</p>');
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	return { guest, chatId: chat.id, roomId: invite.roomId };
}

interface FileToSend {
	// The message type, m.file unless told otherwise.
	readonly msgtype?: 'm.file' | 'm.video' | 'm.audio' | 'm.image';
	readonly bytes: Buffer;
	readonly type: string;
	readonly name: string;
	// The body, when it is no caption but the file's name.
	readonly caption?: string;
	readonly inReplyTo?: string;
	// The size the event's info gives, none for null: the file's unless told otherwise.
	readonly declaredSize?: number | null;
	// Whether the event names, rather than the upload, a media of the homeserver that it does not
	// have, as a media it purged.
	readonly missingMedia?: boolean;
}

// The internal user uploads the file and sends it; its event id.
async function sendFile(to: PortalRoom, file: FileToSend): Promise<string> {
	const { matrix } = to.guest.user;
	const uploaded = await matrix.uploadMedia(file.bytes, file.type, file.name);
	const url =
		file.missingMedia === true
			? uploaded.replace(/[^/]+$/, randomBytes(16).toString('hex'))
			: uploaded;
	const reply =
		file.inReplyTo === undefined
			? {}
			: { 'm.relates_to': { 'm.in_reply_to': { event_id: file.inReplyTo } } };
	const declared = file.declaredSize === undefined ? file.bytes.length : file.declaredSize;
	const size = declared === null ? {} : { size: declared };
	return matrix.sendMessage(to.roomId, {
		msgtype: file.msgtype ?? 'm.file',
		body: file.caption ?? file.name,
		filename: file.name,
		url,
		info: { mimetype: file.type, ...size },
		...reply
	});
}

// The message of the internal user's account in the Teams chat that gives the named file.
async function waitForFileMessage(
	stack: Stack,
	from: PortalRoom,
	name: string
): Promise<FileUrlMessage> {
	return waitForValue(async () => {
		const messages = await stack.simulator.listMessages(from.chatId);
		const fromGuest = messages.filter(({ fromId }) => fromId === from.guest.teamsUserId);
		return fromGuest.map(readFileUrlMessage).find(({ linkText }) => linkText === name) ?? null;
	}, "the internal user's file in the Teams chat");
}

interface FileUrlMessage {
	readonly caption: string;
	readonly href: string;
	readonly linkText: string;
	// What follows the link, its white space made plain.
	readonly details: string;
}

// The parts of a message that gives a file at its file URL: the caption's paragraph, if any, then
// the paragraph that holds the link.
function readFileUrlMessage(message: ChatMessage): FileUrlMessage {
	const document = parseDocument(message.body.content);
	const paragraphs = DomUtils.getElementsByTagName('p', document);
	const linkParagraph = paragraphs.at(-1);
	const [link, ...others] = DomUtils.getElementsByTagName('a', document);
	if (linkParagraph === undefined || link === undefined || others.length > 0) {
		throw new Error('The message holds no single link');
	}
	const linkText = DomUtils.textContent(link);
	const paragraphText = DomUtils.textContent(linkParagraph);
	return {
		caption: paragraphs
			.slice(0, -1)
			.map((p) => DomUtils.textContent(p))
			.join('\n'),
		href: DomUtils.getAttributeValue(link, 'href') ?? '',
		linkText,
		details: paragraphText
			.slice(paragraphText.indexOf(linkText) + linkText.length)
			.replace(/\s/g, ' ')
	};
}

// How a bridge of a language writes the day its file URL expires in the file details.
interface DayWording {
	readonly until: string;
	readonly months: readonly string[];
	// The first of a month, which French writes 1er.
	readonly first: string;
}

const FRENCH: DayWording = {
	until: 'disponible jusqu’au',
	months: [
		'janvier',
		'février',
		'mars',
		'avril',
		'mai',
		'juin',
		'juillet',
		'août',
		'septembre',
		'octobre',
		'novembre',
		'décembre'
	],
	first: '1er'
};

const ITALIAN: DayWording = {
	until: 'disponibile fino al giorno',
	months: [
		'gennaio',
		'febbraio',
		'marzo',
		'aprile',
		'maggio',
		'giugno',
		'luglio',
		'agosto',
		'settembre',
		'ottobre',
		'novembre',
		'dicembre'
	],
	first: '1'
};

// The file details the message may give when its URL was made between the two times, which may
// fall on either side of midnight in Paris.
function describeFileDetailsBetween(
	size: string | null,
	sentAfter: Date,
	sentBefore: Date,
	lifetimeMs = SEVEN_DAYS_MS,
	wording = FRENCH
): string[] {
	return [sentAfter, sentBefore].map((at) => describeFileDetails(size, at, lifetimeMs, wording));
}

// The file details the message gives: the size, when given, and the day the URL, made at that
// time, expires in Paris.
function describeFileDetails(
	size: string | null,
	madeAt: Date,
	lifetimeMs: number,
	wording: DayWording
): string {
	const parts = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'numeric',
		timeZone: 'Europe/Paris'
	}).formatToParts(new Date(madeAt.getTime() + lifetimeMs));
	const day = Number(parts.find(({ type }) => type === 'day')?.value);
	const month = Number(parts.find(({ type }) => type === 'month')?.value);
	const until = `${wording.until} ${day === 1 ? wording.first : String(day)} ${wording.months[month - 1] ?? ''}`;
	return ` (${size === null ? until : `${size}, ${until}`})`;
}

async function readBytes(answer: Response): Promise<Buffer> {
	return Buffer.from(await answer.arrayBuffer());
}

// A URL under the bridge's files that no file URL has.
function makeUnknownUrl(stack: Stack): URL {
	return makeFileUrl(stack, randomBytes(32).toString('base64url'));
}

function makeFileUrl(stack: Stack, secret: string): URL {
	return new URL(`/files/${secret}`, stack.bridge.httpUrl);
}

// What a file goes with, whatever its type: the browser guesses no other type, runs nothing the file
// holds, keeps no copy, and sends no referrer, since the secret is in the address. A PDF and an image
// show under this policy in Chrome (check of 2026-12-12).
const SAFETY_HEADERS = {
	noSniff: 'nosniff',
	policy:
		"sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
	cache: 'no-store',
	referrer: 'no-referrer'
};

// What a page goes with at the address of a file: the same, but for the policy, which is that of every
// page of the bridge.
function makePageSafetyHeaders(html: string): Record<string, string | null> {
	return {
		type: 'text/html; charset=utf-8',
		disposition: null,
		...SAFETY_HEADERS,
		policy: makePagePolicy(html)
	};
}

// The type of an answer, the disposition its file goes with, and its safety headers.
function readSafetyHeaders(answer: Response): Record<string, string | null> {
	const { headers } = answer;
	return {
		type: headers.get('content-type'),
		disposition: headers.get('content-disposition')?.split(';')[0] ?? null,
		noSniff: headers.get('x-content-type-options'),
		policy: headers.get('content-security-policy'),
		cache: headers.get('cache-control'),
		referrer: headers.get('referrer-policy')
	};
}

// The name a browser saves a downloaded file under: the disposition's filename* in UTF-8, which
// RFC 6266 puts before its filename, or its filename.
function readFileName(answer: Response): string | null {
	const disposition = answer.headers.get('content-disposition') ?? '';
	const extended = /filename\*=utf-8''([^;]+)/i.exec(disposition);
	if (extended?.[1] !== undefined) return decodeURIComponent(extended[1]);
	const plain = /filename="?([^";]+)"?/i.exec(disposition);
	return plain?.[1] ?? null;
}

// Whether the database holds none of the values.
async function holdsNone(stack: Stack, values: readonly string[]): Promise<boolean> {
	const dump = await dumpDatabase(stack.databaseUrl);
	return values.every((value) => !dump.includes(value));
}

// The openings of file URLs the bridge counted so far with the outcome.
async function fetchOpenings(
	stack: Stack,
	outcome: 'served' | 'not_found' | 'unavailable'
): Promise<number> {
	return (
		(await fetchMetric(stack.bridge.metricsUrl, 'teams_connect_file_url_openings_total', {
			outcome
		})) ?? 0
	);
}
