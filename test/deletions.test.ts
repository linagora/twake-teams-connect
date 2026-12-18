import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import type { RoomMember, TimelineContent, TimelineReaction } from './harness/matrix-user.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite,
	waitForTeamsCopy,
	type JoinedRoom,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const PDF = Buffer.from('%PDF-1.4\n% A file a Teams user attached.\n%%EOF\n');

describe('a message a Teams user deletes in Teams', () => {
	const stack = useStack({ internalUsers: ['ada', 'ben', 'cyd', 'dot', 'eve'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("disappears from a 1:1's portal room: the ghost redacts its text, its image and its file, once", async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'ada', 'Rosa');
		await stack().simulator.setFileConsent(stack().teams.partner.id, true);
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(
			chat.id,
			teamsUser.id,
			`<p>${text}</p>`,
			[{ contentType: 'image/png', bytes: PNG }],
			[{ name: `${stack().logGuard.makeCanary()}.pdf`, contentType: 'application/pdf', bytes: PDF }]
		);
		const room = await joinPortalRoom(guest);
		const shown = await waitForContents(guest, room, 3);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redacted = await waitForRedacted(guest, room, 3);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const repeated = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);

		expect(shown.map(({ content }) => content['msgtype'])).toEqual(['m.text', 'm.image', 'm.file']);
		expect(redacted.map(({ eventId }) => eventId)).toEqual(shown.map(({ eventId }) => eventId));
		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 3, roomId: room.roomId });
		expect(repeated).toMatchObject({ outcome: 'duplicate' });
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("disappears from a group's portal room, where the member's ghost redacts its own message, and shows again when its writer undoes the deletion", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'ben');
		const [grace, hedy] = [
			await addTeamsUser(stack(), 'Grace'),
			await addTeamsUser(stack(), 'Hedy')
		];
		const chat = await stack().simulator.createChat('group', [
			grace.id,
			hedy.id,
			guest.teamsUserId
		]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Bonjour</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const posted = await stack().simulator.postMessage(chat.id, hedy.id, '<p>Salut</p>');
		const members = await waitForValue(async () => {
			const joined = await guest.user.matrix.fetchMembers(invite.roomId);
			return joined.some((member) => isGhostOf(member, hedy)) ? joined : null;
		}, "Hedy's ghost in the room");
		const room = { roomId: invite.roomId, ghostUserId: findGhostId(members, hedy) };
		await waitForContents(guest, room, 1);

		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		await waitForRedacted(guest, room, 1);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		const kept = await guest.user.matrix.fetchMessageContents(
			invite.roomId,
			findGhostId(members, grace)
		);
		await stack().simulator.undoMessageDeletion(chat.id, posted.messageId);
		const again = (await waitForContents(guest, room, 2)).slice(1);

		expect(handled).toMatchObject({ outcome: 'deleted', eventsRedacted: 1 });
		expect(kept.map(({ content }) => content['body'])).toEqual(['Bonjour']);
		expect(again.map(({ content }) => content['body'])).toEqual(['Salut']);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('leaves the portal room as it is when its writer undoes the deletion before the bridge reads the message', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'dot', 'Vera');
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${text}</p>`);
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);

		await stack().simulator.holdNextNotifications(2);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		await stack().simulator.undoMessageDeletion(chat.id, posted.messageId);
		await stack().simulator.releaseHeldNotifications();
		const deleted = await waitForLogLine(stack(), posted.messageId, 'notification handled', 2);
		const undone = await waitForLogLine(stack(), posted.messageId, 'notification handled', 3);
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect([deleted, undone]).toMatchObject([
			{ outcome: 'unsupported' },
			{ outcome: 'unsupported' }
		]);
		expect(contents.map(({ content }) => content['body'])).toEqual([text]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('changes nothing in the portal room when it is a message the internal user sent from Twake Chat', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'eve', 'Wren');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const text = stack().logGuard.makeCanary();
		const asked = await guest.user.matrix.sendText(room.roomId, text);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await stack().simulator.deleteMessage(chat.id, sent);
		const handled = await waitForLogLine(stack(), sent, 'notification handled', 2);
		const contents = await guest.user.matrix.fetchMessageContents(
			room.roomId,
			guest.user.matrix.userId
		);

		expect(handled).toMatchObject({ outcome: 'unsupported' });
		expect(contents.map(({ content }) => content['body'])).toEqual([text]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('shows again as new events, its reactions on them, when its writer undoes the deletion, and disappears again at a new deletion', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'cyd', 'Tess');
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, teamsUser.id, `<p>${text}</p>`, [
			{ contentType: 'image/png', bytes: PNG }
		]);
		const room = await joinPortalRoom(guest);
		const first = await waitForContents(guest, room, 2);
		await stack().simulator.addReaction(chat.id, posted.messageId, teamsUser.id, '👍');
		await waitForReactionCount(guest, room, 1);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		await waitForRedacted(guest, room, 2);
		await waitForNoReaction(guest, room);

		await stack().simulator.undoMessageDeletion(chat.id, posted.messageId);
		const again = (await waitForContents(guest, room, 4)).slice(2);
		const handled = await waitForLogLine(stack(), posted.messageId, 'notification handled', 4);
		const [reaction] = await waitForReactionCount(guest, room, 1);
		await stack().simulator.deleteMessage(chat.id, posted.messageId);
		const redacted = await waitForRedacted(guest, room, 4);

		expect(again.map(({ content }) => [content['msgtype'], content['body']])).toEqual([
			['m.text', text],
			['m.image', expect.any(String)]
		]);
		expect(again.map(({ eventId }) => eventId)).not.toContain(first[0]?.eventId);
		expect(handled).toMatchObject({ outcome: 'relayed' });
		expect(reaction).toMatchObject({ relatesTo: again[0]?.eventId, key: '👍' });
		expect(redacted.map(({ eventId }) => eventId).slice(2)).toEqual(
			again.map(({ eventId }) => eventId)
		);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});
});

// The room's reactions that were not redacted, once there are as many as expected.
async function waitForReactionCount(
	guest: LinkedGuest,
	room: JoinedRoom,
	expected: number
): Promise<TimelineReaction[]> {
	return waitForValue(async () => {
		const reactions = await guest.user.matrix.fetchReactions(room.roomId);
		return reactions.length >= expected ? reactions : null;
	}, `${expected} reaction(s)`);
}

// Until the room shows no reaction: the bridge takes a deleted message's reactions back only after
// it redacts the message's events.
async function waitForNoReaction(guest: LinkedGuest, room: JoinedRoom): Promise<void> {
	await waitUntil(
		async () => (await guest.user.matrix.fetchReactions(room.roomId)).length === 0,
		'the reactions to be taken back'
	);
}

// The ghost's messages in the room once as many as expected were redacted, which keeps them, emptied.
async function waitForRedacted(
	guest: LinkedGuest,
	room: JoinedRoom,
	expected: number
): Promise<TimelineContent[]> {
	return waitForValue(async () => {
		const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
		const redacted = contents.filter(({ content }) => Object.keys(content).length === 0);
		return redacted.length >= expected ? redacted : null;
	}, `${expected} message(s) of the ghost redacted`);
}

function isGhostOf(member: RoomMember, teamsUser: TeamsUser): boolean {
	return member.membership === 'join' && member.displayName === `${teamsUser.displayName} (Teams)`;
}

function findGhostId(members: readonly RoomMember[], teamsUser: TeamsUser): string {
	const ghost = members.find((member) => isGhostOf(member, teamsUser));
	if (ghost === undefined) throw new Error('No ghost of the Teams user among the members');
	return ghost.userId;
}
