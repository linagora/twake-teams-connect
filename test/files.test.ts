import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { computeLogTimeMs, waitForLogLine, waitForLogLines } from './harness/log-lines.js';
import { PNG } from './harness/media.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import { dumpDatabase } from './harness/postgres.js';
import { useStack } from './harness/stack.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

// The largest upload the suite's homeserver takes, in Synapse's notation and in bytes.
const MAX_UPLOAD_SIZE = '64K';
const MAX_UPLOAD_BYTES = 64 * 1024;

describe('files a Teams user attaches in a 1:1', () => {
	const stack = useStack({
		internalUsers: ['olga', 'paul', 'quinn', 'rita', 'sam', 'tess', 'uma', 'vera'],
		maxUploadSize: MAX_UPLOAD_SIZE
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("show in the portal room from the Teams user's ghost, after the message's text, each as an m.file with its name, type and size, holding the file's bytes", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'olga', 'Grace');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const word = stack().logGuard.makeCanary();
		// The file's name is a canary: logs and the database never hold it.
		const name = `Compte rendu ${stack().logGuard.makeCanary()}.pdf`;

		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>Voici ${word}</p>`,
			[],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const room = await joinPortalRoom(guest);
		const [text, file, ...others] = await waitForContents(guest, room, 2);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: `Voici ${word}` });
		expect(file?.content).toMatchObject({
			msgtype: 'm.file',
			body: name,
			filename: name,
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'application/pdf', size: PDF.length }
		});
		expect(await guest.user.matrix.downloadMedia(String(file?.content['url']))).toEqual(PDF);
		expect(await dumpDatabase(stack().databaseUrl)).not.toContain(name);
	});

	it('show a PNG, JPEG, GIF or WebP file that a message holds alone as an m.image with its name, type and size', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'paul', 'Hedy');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const name = `QR ${stack().logGuard.makeCanary()}.png`;

		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'',
			[],
			[{ name, contentType: 'image/png', bytes: PNG }]
		);
		const room = await joinPortalRoom(guest);
		const [image, ...others] = await waitForContents(guest, room, 1);

		expect(others).toEqual([]);
		expect(image?.content).toMatchObject({
			msgtype: 'm.image',
			body: name,
			url: expect.stringMatching(/^mxc:\/\//),
			info: { mimetype: 'image/png', size: PNG.length }
		});
		expect(image?.content['info']).not.toHaveProperty('w');
		expect(await guest.user.matrix.downloadMedia(String(image?.content['url']))).toEqual(PNG);
	});

	it("leave their names to a notice of the bridge bot, in reply to the message's text, in a tenant whose admin did not consent to the bridge reading files", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'quinn', 'Ada');
		await stack().simulator.setFileConsent(stack().teams.partner.id, false);
		const budget = `Budget ${stack().logGuard.makeCanary()}.xlsx`;
		const plan = `Plan ${stack().logGuard.makeCanary()}.pptx`;

		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Les documents</p>',
			[],
			[
				{ name: budget, contentType: XLSX, bytes: PDF },
				{ name: plan, contentType: PPTX, bytes: PDF }
			]
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room);
		const [text, ...others] = await waitForContents(guest, room, 1);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: 'Les documents' });
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: `Les fichiers « ${budget} » et « ${plan} », envoyés dans Teams, n’ont pas pu être transmis : ouvrez Teams pour les voir.`,
				inReplyTo: text?.eventId
			}
		]);
	});

	it('leave a file Teams will not serve to a notice that names it, after the files of the message that crossed', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'rita', 'Joan');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const refused = `Contrat ${stack().logGuard.makeCanary()}.pdf`;
		const served = `Annexe ${stack().logGuard.makeCanary()}.pdf`;
		await stack().simulator.scriptFaults('readFile', [{ kind: 'refused' }]);

		await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'',
			[],
			[
				{ name: refused, contentType: 'application/pdf', bytes: PDF },
				{ name: served, contentType: 'application/pdf', bytes: PDF }
			]
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room);
		const [file, ...others] = await waitForContents(guest, room, 1);

		expect(others).toEqual([]);
		expect(file?.content).toMatchObject({ msgtype: 'm.file', body: served });
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: `Le fichier « ${refused} », envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`,
				inReplyTo: file?.eventId
			}
		]);
	});

	it('leave a file larger than the homeserver takes to a notice that names it, without reading it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'vera', 'Kate');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const name = `Rapport ${stack().logGuard.makeCanary()}.pdf`;

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Le rapport</p>',
			[],
			[{ name, contentType: 'application/pdf', bytes: Buffer.alloc(MAX_UPLOAD_BYTES + 1) }]
		);
		const room = await joinPortalRoom(guest);
		const notices = await waitForNotices(stack(), guest, room);
		const [text, ...others] = await waitForContents(guest, room, 1);
		const notRead = await waitForLogLine(stack(), posted.messageId, 'file not read');

		expect(others).toEqual([]);
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: `Le fichier « ${name} », envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`,
				inReplyTo: text?.eventId
			}
		]);
		// The adapter refused the file by its size, which it reads before any byte of the file.
		expect(notRead).toMatchObject({ failure: 'UNSUPPORTED' });
	});

	it('show each file once when Graph notifies the message again, and when Teams updates it', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'sam', 'Mary');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const name = `Rapport ${stack().logGuard.makeCanary()}.pdf`;

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Le rapport</p>',
			[],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 2);
		await stack().simulator.repeatNotification(chat.id, posted.messageId);
		await stack().simulator.updateMessage(chat.id, posted.messageId, '<p>Le rapport</p>');
		const handled = await waitForLogLines(stack(), posted.messageId, 'notification handled', 3);

		expect(handled.map((line) => line['filesShown'] ?? 0)).toEqual([1, 0, 0]);
		expect(
			await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId)
		).toHaveLength(2);
	});

	it('show a file that comes with an update of a message the bridge relayed, after its text', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'tess', 'Lise');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const name = `Devis ${stack().logGuard.makeCanary()}.pdf`;

		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Le devis</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		await stack().simulator.updateMessage(
			chat.id,
			posted.messageId,
			'<p>Le devis</p>',
			[],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const [text, file, ...others] = await waitForContents(guest, room, 2);

		expect(others).toEqual([]);
		expect(text?.content).toMatchObject({ msgtype: 'm.text', body: 'Le devis' });
		expect(file?.content).toMatchObject({ msgtype: 'm.file', body: name });
	});

	it('hold the whole message back while Teams throttles a file read, then cross with it once', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'uma', 'Rosa');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		await stack().simulator.scriptFaults('readFile', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Un fichier</p>',
			[],
			[
				{
					name: `Note ${stack().logGuard.makeCanary()}.pdf`,
					contentType: 'application/pdf',
					bytes: PDF
				}
			]
		);
		const room = await joinPortalRoom(guest);
		const [text, file, ...others] = await waitForContents(guest, room, 2);
		const postponed = await waitForLogLine(stack(), posted.messageId, 'notification postponed');

		expect(others).toEqual([]);
		expect([text?.content['msgtype'], file?.content['msgtype']]).toEqual(['m.text', 'm.file']);
		expect(postponed).toMatchObject({ reason: 'file RATE_LIMITED', delayMs: 1_000 });
		// Nothing of the message was posted before the read was made again, a second later.
		expect(text?.sentAt).toBeGreaterThan(computeLogTimeMs(postponed) + 500);
	});
});
