import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import type { RoomMember } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite,
	waitForTeamsCopy,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

describe('a message a Teams user edits in Teams', () => {
	const stack = useStack({ internalUsers: ['fay', 'gus', 'hal', 'ivy', 'joe'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("shows its new text in a 1:1's portal room, as its ghost's replacement of the text event, once per edit", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'fay', 'Lena');
		const [first, second, third] = [1, 2, 3].map(() => stack().logGuard.makeCanary());
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${first}</p>`);
		const room = await joinPortalRoom(guest);
		const [original] = await waitForContents(guest, room, 1);

		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${second}</p>`);
		const edited = await waitForContents(guest, room, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		// A reaction moves the message again, without a new edit.
		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		const reacted = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);
		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${third}</p>`);
		const editedAgain = await waitForContents(guest, room, 3);

		expect(edited[1]?.content).toEqual({
			msgtype: 'm.text',
			body: `* ${second}`,
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId }
		});
		expect(handled).toMatchObject({ outcome: 'edited', eventId: original?.eventId });
		expect(reacted).toMatchObject({ outcome: 'reactions' });
		expect(editedAgain).toHaveLength(3);
		expect(editedAgain[2]?.content).toMatchObject({
			'm.new_content': { body: third },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId }
		});
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("shows a group member's new text as that member's ghost's replacement", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'gus');
		const [kim, lou] = [await addTeamsUser(stack(), 'Kim'), await addTeamsUser(stack(), 'Lou')];
		const chat = await stack().simulator.createChat('group', [kim.id, lou.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, kim.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, lou.id, '<p>Salut</p>');
		const members = await waitForValue(async () => {
			const joined = await guest.user.matrix.fetchMembers(invite.roomId);
			return joined.some((member) => isGhostOf(member, lou)) ? joined : null;
		}, "Lou's ghost in the room");
		const room = { roomId: invite.roomId, ghostUserId: findGhostId(members, lou) };
		const [original] = await waitForContents(guest, room, 1);

		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${text}</p>`);
		const edited = await waitForContents(guest, room, 2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);

		expect(edited[1]?.content).toMatchObject({
			'm.new_content': { msgtype: 'm.text', body: text },
			'm.relates_to': { rel_type: 'm.replace', event_id: original?.eventId }
		});
		expect(handled).toMatchObject({ outcome: 'edited' });
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('changes nothing when the message showed no text, or when the edit leaves its text as it was', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'hal', 'Mona');
		const imageOnly = await stack().simulator.postMessage(chat.id, teamsUser.id, '<p></p>', [
			{ contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${text}</p>`);
		await waitForContents(guest, room, 2);

		await stack().simulator.editMessage(chat.id, imageOnly.messageId, '<p>Une légende</p>');
		const noText = await waitForLogLine(stack(), imageOnly.messageId, 'edit not shown', 1);
		await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${text}</p>`);
		const unchanged = await waitForLogLine(stack(), posted.messageId, 'edit not shown', 1);
		await stack().simulator.editMessage(chat.id, posted.messageId, '<p></p>');
		const emptied = await waitForLogLine(stack(), posted.messageId, 'edit not shown', 2);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(noText).toMatchObject({ reason: 'text not shown', roomId: room.roomId });
		expect(unchanged).toMatchObject({ reason: 'text unchanged', roomId: room.roomId });
		expect(emptied).toMatchObject({ reason: 'text emptied', roomId: room.roomId });
		expect(contents).toHaveLength(2);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('takes the replacements of its text away with it when its writer then deletes it, past a page of five', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'joe', 'Olga');
		const first = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${first}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		// Synapse pages relations by five when no limit reaches it.
		for (let shown = 2; shown <= 7; shown += 1) {
			const text = stack().logGuard.makeCanary();
			await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${text}</p>`);
			await waitForContents(guest, room, shown);
		}
		const edited = await waitForContents(guest, room, 7);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 8);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 7 });
		expect(contents.map(({ eventId, content }) => [eventId, Object.keys(content)])).toEqual(
			edited.map(({ eventId }) => [eventId, []])
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('changes nothing in the portal room when it is a message the internal user sent from Twake Chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ivy', 'Nora');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const text = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(room.roomId, text);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.editMessage(chat.id, sent, `<p>${stack().logGuard.makeCanary()}</p>`);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		const contents = await guest.user.matrix.fetchMessageContents(
			room.roomId,
			guest.user.matrix.userId
		);

		expect(handled).toMatchObject({ outcome: 'unsupported' });
		expect(contents.map(({ content }) => content['body'])).toEqual([text]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});
});

function isGhostOf(member: RoomMember, teamsUser: TeamsUser): boolean {
	return member.membership === 'join' && member.displayName === `${teamsUser.displayName} (Teams)`;
}

function findGhostId(members: readonly RoomMember[], teamsUser: TeamsUser): string {
	const ghost = members.find((member) => isGhostOf(member, teamsUser));
	if (ghost === undefined) throw new Error('No ghost of the Teams user among the members');
	return ghost.userId;
}
