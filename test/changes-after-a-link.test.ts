import { afterEach, describe, expect, it } from 'vitest';

import { actAsBridgeBot, findMembership } from './harness/closed-rooms.js';
import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import { fetchNotificationCount } from './harness/metrics.js';
import {
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForLeave
} from './harness/portal-rooms.js';
import { fetchRoomReviewCount, withRoomReviewsHeld } from './harness/postgres.js';
import { useStack, type Stack } from './harness/stack.js';
import { addPartnerGuest, linkAddedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

const EDIT_NOT_SHOWN =
	'Ce message a été modifié dans Teams, mais la modification ne peut pas être affichée ici : ouvrez Teams pour la voir.';

describe('a change that an internal user who linked makes in Teams', () => {
	const stack = useStack({
		internalUsers: ['kim', 'lou', 'moe', 'nat', 'mia', 'ned', 'ora', 'pia', 'qui']
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('is told in the room, with no error, when it is the edit of a message their ghost posted before they linked, which the room cannot show since the ghost left', async () => {
		const { keeper, late, chat, posted, room, before } = await openRoomWithTeamsUser(
			stack(),
			'kim',
			'lou'
		);
		await linkAddedGuest(stack(), late);
		await waitForLeave(keeper.user.matrix, room.roomId, room.ghostUserId);
		const { metricsUrl } = stack().bridge;
		const failed = await fetchNotificationCount(metricsUrl, 'failed');

		await stack().simulator.editMessage(
			chat.id,
			posted.messageId,
			`<p>${stack().logGuard.makeCanary()}</p>`
		);
		const skipped = await waitForLogLine(stack(), posted.messageId, 'edit not shown', 1);
		await waitForInboxPassToEnd(stack());
		const notices = await keeper.user.matrix.fetchNotices(room.roomId, stack().botUserId);
		const fromGhost = await keeper.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);

		expect(skipped).toMatchObject({ reason: 'ghost left' });
		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[EDIT_NOT_SHOWN, before?.eventId]
		]);
		expect(fromGhost).toHaveLength(1);
		expect(await fetchNotificationCount(metricsUrl, 'failed')).toBe(failed);
	});

	it('is the replacement of that message by its ghost, as long as the ghost is in the room, when the room review of their link has not run', async () => {
		const { keeper, late, chat, posted, room, before } = await openRoomWithTeamsUser(
			stack(),
			'moe',
			'nat'
		);
		const second = stack().logGuard.makeCanary();

		const events = await withRoomReviewsHeld(stack().databaseUrl, async () => {
			await linkAddedGuest(stack(), late);
			await stack().simulator.editMessage(chat.id, posted.messageId, `<p>${second}</p>`);
			return waitForContents(keeper, room, 2);
		});

		expect(events[1]?.content).toMatchObject({
			'm.new_content': { msgtype: 'm.text', body: second },
			'm.relates_to': { rel_type: 'm.replace', event_id: before?.eventId }
		});
	});

	it("is the reaction that shows in a 1:1's room under their own account when it comes before the room review of their link, the room following its members first", async () => {
		const { keeper, late, chat, posted, room, before } = await openRoomWithTeamsUser(
			stack(),
			'mia',
			'ned'
		);
		const { databaseUrl } = stack();

		const during = await withRoomReviewsHeld(databaseUrl, async () => {
			const linked = await linkAddedGuest(stack(), late);
			await stack().simulator.addReaction(chat.id, posted.messageId, late.teamsUserId, '👍');
			const reactions = await waitForValue(async () => {
				const found = await keeper.user.matrix.fetchReactions(room.roomId);
				return found.length >= 1 ? found : null;
			}, 'the reaction in the portal room, under the account of the user who linked');
			return {
				linked,
				reactions,
				members: await actAsBridgeBot(stack()).fetchMembers(room.roomId),
				waiting: await fetchRoomReviewCount(databaseUrl, chat.id)
			};
		});

		// The review waited all along: the reaction made the room hold its members.
		expect(during.waiting).toBe(1);
		expect(during.reactions).toEqual([
			{
				eventId: expect.any(String),
				sender: during.linked.user.matrix.userId,
				relatesTo: before?.eventId,
				key: '👍'
			}
		]);
		expect(findMembership(during.members, room.ghostUserId)).toBe('leave');
		expect(findMembership(during.members, during.linked.user.matrix.userId)).toBe('join');
	});

	it("is the reaction that shows in a group's room under their own account when it comes before the room review of their link, the last of the chat's members to link", async () => {
		const keeper = await linkGuestWithSubscription(stack(), 'ora');
		const other = await linkGuestWithSubscription(stack(), 'qui');
		const late = await addPartnerGuest(stack(), 'pia');
		const chat = await stack().simulator.createChat(
			'group',
			[keeper.teamsUserId, other.teamsUserId, late.teamsUserId],
			'Projet'
		);
		const text = stack().logGuard.makeCanary();
		const posted = await stack().simulator.postMessage(chat.id, late.teamsUserId, `<p>${text}</p>`);
		const { roomId } = await waitForInvite(keeper);
		await keeper.user.matrix.joinRoom(roomId);
		await other.user.matrix.joinRoom((await waitForInvite(other)).roomId);
		const greeting = await waitForValue(async () => {
			const messages = await keeper.user.matrix.fetchRoomMessages(roomId);
			return messages.find(({ body }) => body === text) ?? null;
		}, 'the message of the Teams user who links later, in the portal room');
		const { databaseUrl } = stack();

		const during = await withRoomReviewsHeld(databaseUrl, async () => {
			const linked = await linkAddedGuest(stack(), late);
			await stack().simulator.addReaction(chat.id, posted.messageId, late.teamsUserId, '👍');
			const reactions = await waitForValue(async () => {
				const found = await keeper.user.matrix.fetchReactions(roomId);
				return found.length >= 1 ? found : null;
			}, 'the reaction in the portal room, under the account of the user who linked');
			return { linked, reactions, waiting: await fetchRoomReviewCount(databaseUrl, chat.id) };
		});

		expect(during.waiting).toBe(1);
		expect(during.reactions).toEqual([
			{
				eventId: expect.any(String),
				sender: during.linked.user.matrix.userId,
				relatesTo: greeting.eventId,
				key: '👍'
			}
		]);
	});
});

// A 1:1 between a linked internal user and the guest account of a Teams user that is not linked yet,
// whose message opened the portal room, which the internal user joined.
async function openRoomWithTeamsUser(stack: Stack, keeperName: string, lateName: string) {
	const keeper = await linkGuestWithSubscription(stack, keeperName);
	const late = await addPartnerGuest(stack, lateName);
	const chat = await stack.simulator.createChat('oneOnOne', [late.teamsUserId, keeper.teamsUserId]);
	const posted = await stack.simulator.postMessage(
		chat.id,
		late.teamsUserId,
		`<p>${stack.logGuard.makeCanary()}</p>`
	);
	const room = await joinPortalRoom(keeper);
	const [before] = await waitForContents(keeper, room, 1);
	return { keeper, late, chat, posted, room, before };
}
