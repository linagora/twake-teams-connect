import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
	findGhostId,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForJoined,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

// A name as somebody in Teams may write it: on two lines, with a character that reorders what is
// shown and one that shows nothing.
function writeOtherwise(name: string): string {
	return `\u200B${name.replace(' ', '\r\n\u202E')}\t`;
}

// The names that people choose in Teams, which the bridge writes in a portal room.
describe('the names that come from Teams', () => {
	const stack = useStack({ internalUsers: ['amy'] });

	const makeName = (word: string): string => `${word} ${stack().logGuard.makeCanary()}`;
	const addPerson = async (word: string): Promise<TeamsUser> => {
		const { id: tenantId, emailDomain } = stack().teams.home;
		const displayName = makeName(word);
		const email = `${randomUUID().slice(0, 8)}@${emailDomain}`;
		const written = writeOtherwise(displayName);
		const id = await stack().simulator.addUser(tenantId, email, 'Member', [], written);
		return { id, displayName, email };
	};

	it('show in the portal room as one line of what they say: the chat, its people and a file', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'amy');
		const [topic, file] = [makeName('Projet'), makeName('Budget')];
		const [grace, hedy] = [await addPerson('Grace'), await addPerson('Hedy')];
		const chat = await stack().simulator.createChat(
			'group',
			[grace.id, hedy.id, guest.teamsUserId],
			writeOtherwise(topic)
		);
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);

		await stack().simulator.postMessage(
			chat.id,
			grace.id,
			'<p>Le budget</p>',
			[],
			[{ name: writeOtherwise(`${file}.pdf`), contentType: 'application/pdf', bytes: PDF }]
		);
		const { roomId } = await joinPortalRoom(guest);
		const { matrix } = guest.user;
		const members = await waitForJoined(() => matrix.fetchMembers(roomId), 4, [grace, hedy]);
		const ghostUserId = findGhostId(members, grace);
		const written = await waitForValue(async () => {
			const messages = await matrix.fetchRoomMessages(roomId);
			const ofGrace = messages.filter(({ sender }) => sender === ghostUserId);
			return ofGrace.length >= 2 ? ofGrace : null;
		}, 'the message and its file in the portal room');

		expect(await matrix.fetchRoomName(roomId)).toBe(topic);
		expect(written.map(({ body }) => body)).toEqual(['Le budget', `${file}.pdf`]);
	});
});
