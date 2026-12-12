import { afterEach, describe, expect, it } from 'vitest';

import type { HomeserverProxy } from './harness/homeserver-proxy.js';
import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import { PNG } from './harness/media.js';
import {
	joinPortalRoom,
	startChat,
	waitForContents,
	waitForNotices
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

const ONE_IMAGE_NOT_SHOWN =
	'Une image envoyée dans Teams n’a pas pu être transmise : ouvrez Teams pour la voir.';
// Few enough attempts for an upload the homeserver keeps failing to reach its last within a test.
const RETRY_ATTEMPTS = 2;

describe('media uploads the homeserver keeps failing', () => {
	const stack = useStack({
		internalUsers: ['olga', 'paul', 'quinn'],
		env: { TEAMS_RETRY_ATTEMPTS: String(RETRY_ATTEMPTS) },
		homeserverProxy: true
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		findProxy(stack()).setUploadFault('none');
	});

	it("leave out an image whose upload the homeserver answers with a server error once the retry bounds are reached, tell it in the notice, and let the chat's next message follow", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'olga', 'Grace');
		const proxy = findProxy(stack());
		proxy.setUploadFault('server_error');
		const faulted = proxy.countFaultedUploads();

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Une image refusée</p>',
			[{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }]
		);
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>La suite</p>');
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 2);
		const notices = await waitForNotices(stack(), guest, room);
		const missed = await waitForLogLine(stack(), posted.messageId, 'image not uploaded');

		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Une image refusée'],
			['m.text', 'La suite']
		]);
		expect(notices).toEqual([
			{ eventId: expect.any(String), body: ONE_IMAGE_NOT_SHOWN, inReplyTo: contents[0]?.eventId }
		]);
		expect(missed).toMatchObject({ status: 500, errcode: 'M_UNKNOWN' });
		expect(proxy.countFaultedUploads()).toBe(faulted + RETRY_ATTEMPTS);
	});

	it('leave out a file whose upload the homeserver answers with a server error once the retry bounds are reached, and name it in the notice', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'paul', 'Hedy');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const proxy = findProxy(stack());
		proxy.setUploadFault('server_error');
		// The file's name is a canary: logs and the database never hold it.
		const name = `Rapport ${stack().logGuard.makeCanary()}.pdf`;

		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			'<p>Le rapport</p>',
			[],
			[{ name, contentType: 'application/pdf', bytes: PDF }]
		);
		const room = await joinPortalRoom(guest);
		const contents = await waitForContents(guest, room, 1);
		const notices = await waitForNotices(stack(), guest, room);
		const missed = await waitForLogLine(stack(), posted.messageId, 'file not uploaded');

		expect(contents.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', 'Le rapport']
		]);
		expect(notices).toEqual([
			{
				eventId: expect.any(String),
				body: `Le fichier « ${name} », envoyé dans Teams, n’a pas pu être transmis : ouvrez Teams pour le voir.`,
				inReplyTo: contents[0]?.eventId
			}
		]);
		expect(missed).toMatchObject({ status: 500, errcode: 'M_UNKNOWN' });
	});

	it('hold back an image whose upload the homeserver does not answer past the retry bounds, and show it once the homeserver answers', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'quinn', 'Ines');
		const proxy = findProxy(stack());
		proxy.setUploadFault('no_answer');
		const faulted = proxy.countFaultedUploads();

		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Une image en attente</p>', [
			{ id: stack().logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
		]);
		await waitUntil(
			async () => proxy.countFaultedUploads() > faulted + RETRY_ATTEMPTS,
			'uploads past the retry bounds'
		);
		proxy.setUploadFault('none');
		const room = await joinPortalRoom(guest);
		const [text, image, ...others] = await waitForContents(guest, room, 2);

		expect(others).toEqual([]);
		expect([text?.content['msgtype'], image?.content['msgtype']]).toEqual(['m.text', 'm.image']);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});
});

function findProxy(running: Stack): HomeserverProxy {
	if (running.homeserverProxy === null) throw new Error('The stack has no homeserver proxy');
	return running.homeserverProxy;
}
