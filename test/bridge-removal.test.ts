import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, requestSignInUrls } from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { findLogLines } from './harness/log-lines.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import { fetchMetric } from './harness/metrics.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForGhosts,
	waitForLeave,
	type JoinedRoom
} from './harness/portal-rooms.js';
import { fetchLinkId } from './harness/postgres.js';
import {
	BRIDGE_REMOVED_TEXT,
	expectPortalRoomClosed,
	expectToldItsBridgeIsRemoved
} from './harness/removal-notices.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import {
	linkPartnerGuest,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitUntil } from './harness/wait.js';

// What the bridge bot tells an internal user once the allowlist no longer allows a link.
const LINKS_ENDED_NOTICE = /^La liste d’autorisation de la passerelle ne permet plus/;

// A portal room of a linked internal user, with the ghosts of the Teams users in it.
interface PortalRoom {
	readonly guest: LinkedGuest;
	readonly room: JoinedRoom;
	readonly ghostIds: readonly string[];
}

// The bridge starts once more, as the platform starts the one it deletes: told that it is being
// removed, it closes what it opened in Twake Chat.
describe('a bridge that starts as being removed', () => {
	const stack = useStack({ internalUsers: ['rose'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('ends every link whatever its allowlist says, and tells its internal user in the direct chat where they linked that the bridge is removed, not that the allowlist changed, before the bot leaves the chat', async () => {
		const rose = await linkPartnerGuest(stack(), 'rose');
		await waitForSubscription(stack(), rose.teamsUserId);

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });

		await expectToldItsBridgeIsRemoved(stack(), rose.user, rose.roomId);
		expect(await fetchLinkId(stack().databaseUrl, rose.teamsUserId)).toBeNull();
		expect(await stack().simulator.listSubscriptions()).toEqual([]);
		const said = await rose.user.matrix.fetchMessages(rose.roomId, stack().botUserId);
		expect(said.filter(({ body }) => LINKS_ENDED_NOTICE.test(body ?? ''))).toEqual([]);
	});
});

describe('a bridge that starts as being removed, with rooms in Twake Chat', () => {
	const stack = useStack({ internalUsers: ['lena', 'marc', 'nina'] });
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("closes each portal room, a 1:1's and a group's, with a notice that what is written there no longer reaches Teams, then the bot and the ghosts leave it, and keeps their internal users in it with its history, while a person who never linked is told in their direct chat too", async () => {
		const lena = await openOneOnOne(stack(), 'lena', 'Grace');
		const marc = await linkGuestWithSubscription(stack(), 'marc');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const group = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, marc.teamsUserId],
			'Projet'
		);
		await stack().simulator.postMessage(group.id, nora.id, '<p>Salut</p>');
		const marcRoom = await joinPortalRoom(marc);
		const marcGhostIds = await waitForGhosts(marc.user.matrix, marcRoom.roomId, 2);
		// Nina asked for her sign-in URLs and never used them.
		const nina = await stack().registerInternalUser('nina');
		const { roomId: ninaChatId } = await requestSignInUrls(stack(), nina);
		const portalRooms: PortalRoom[] = [
			lena,
			{ guest: marc, room: marcRoom, ghostIds: marcGhostIds }
		];

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });

		for (const { guest, room, ghostIds } of portalRooms) {
			await expectPortalRoomClosed(stack(), guest, room, ghostIds);
			expect(await guest.user.matrix.fetchMembership(room.roomId, guest.user.matrix.userId)).toBe(
				'join'
			);
		}
		const history = await lena.guest.user.matrix.fetchMessages(
			lena.room.roomId,
			lena.room.ghostUserId
		);
		expect(history.map(({ body }) => body)).toEqual(['Bonjour']);
		for (const { user, roomId } of [
			{ user: lena.guest.user, roomId: lena.guest.roomId },
			{ user: marc.user, roomId: marc.roomId },
			{ user: nina, roomId: ninaChatId }
		]) {
			await expectToldItsBridgeIsRemoved(stack(), user, roomId);
		}
	});
});

describe('a bridge that starts as being removed, with a room its bot left before', () => {
	const stack = useStack({ internalUsers: ['olga', 'paul'] });
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('closes the other rooms and ends its work, whatever it is refused in the room it is not in, where the ghosts leave but no notice can be written', async () => {
		const olga = await openOneOnOne(stack(), 'olga', 'Grace');
		const paul = await openOneOnOne(stack(), 'paul', 'Hedy');
		const bot = TestMatrixUser.actingAs(
			stack().homeserverUrl,
			stack().appserviceToken,
			stack().botUserId
		);
		await bot.leaveRoom(olga.room.roomId);

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });

		await expectPortalRoomClosed(stack(), paul.guest, paul.room, paul.ghostIds);
		for (const { guest } of [olga, paul]) {
			await expectToldItsBridgeIsRemoved(stack(), guest.user, guest.roomId);
		}
		// The homeserver lets a member who left read the members as they were, so that the ghosts leave.
		await waitForLeave(olga.guest.user.matrix, olga.room.roomId, olga.room.ghostUserId);
		await waitUntil(
			async () =>
				(await fetchMetric(
					stack().bridge.metricsUrl,
					'teams_connect_homeserver_outbox_pending'
				)) === 0,
			'no call left in the homeserver outbox'
		);
		const refusals = findLogLines(stack(), 'roomId', olga.room.roomId, 'homeserver call refused');
		expect(refusals.map(({ kind, status, errcode }) => ({ kind, status, errcode }))).toEqual([
			{ kind: 'notice', status: 403, errcode: 'M_FORBIDDEN' }
		]);
		expect(await olga.guest.user.matrix.fetchNotices(olga.room.roomId, stack().botUserId)).toEqual(
			[]
		);
	});
});

describe('a bridge that starts as being removed once more, after a start that left calls pending', () => {
	const stack = useStack({ internalUsers: ['quentin', 'rita'], homeserverProxy: true });
	afterEach(async () => {
		await hideIssuedTokens(stack());
		getHomeserverProxy(stack()).setSendFault('none');
		getHomeserverProxy(stack()).setRoomFault('none');
	});

	it('tells no one twice and leaves no room out, whichever call the first start left to the homeserver', async () => {
		const quentin = await openOneOnOne(stack(), 'quentin', 'Grace');
		const rita = await openOneOnOne(stack(), 'rita', 'Hedy');
		const proxy = getHomeserverProxy(stack());
		// The homeserver refuses, for now, the notice of each direct chat and every call in Quentin's
		// portal room.
		proxy.setSendFault({ body: BRIDGE_REMOVED_TEXT, times: 1000, answer: 'server_error' });
		proxy.setRoomFault({ roomId: quentin.room.roomId });
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });
		await waitUntil(
			async () => proxy.countFaultedSends() > 0 && proxy.countFaultedRoomCalls() > 0,
			'the homeserver to refuse a call of each kind'
		);
		// Rita's portal room, which the homeserver does not refuse, is closed.
		await waitForLeave(rita.guest.user.matrix, rita.room.roomId, stack().botUserId);
		expect(await stack().stopBridge()).toBe(0);
		proxy.setSendFault('none');
		proxy.setRoomFault('none');

		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });

		for (const { guest, room, ghostIds } of [quentin, rita]) {
			await expectPortalRoomClosed(stack(), guest, room, ghostIds);
			await expectToldItsBridgeIsRemoved(stack(), guest.user, guest.roomId);
		}
		// The second start asked the homeserver for what the first left, and for nothing more: it would
		// otherwise write each notice again to a room whose bot left, and be refused.
		expect(
			parseLogLines(stack().bridge.process).filter(
				(line) => line['msg'] === 'homeserver call refused'
			)
		).toEqual([]);
	});
});

describe('a bridge that starts as being removed, and is invited to a chat', () => {
	const stack = useStack({ internalUsers: ['sara'] });

	it('declines the invite of a direct chat and writes nothing in it, so that no chat comes after the removal', async () => {
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({ BEING_REMOVED: 'true' });
		const sara = await stack().registerInternalUser('sara');

		const roomId = await sara.matrix.createDirectChat(stack().botUserId);

		await waitForLeave(sara.matrix, roomId, stack().botUserId);
		expect(await sara.matrix.fetchMessages(roomId, stack().botUserId)).toEqual([]);
	});
});

// A linked internal user's 1:1 with a Teams user, and its portal room once they joined it, where
// the Teams user wrote "Bonjour".
async function openOneOnOne(
	running: Stack,
	internalUser: string,
	teamsUserName: string
): Promise<PortalRoom> {
	const { guest, teamsUser, chat } = await startChat(running, internalUser, teamsUserName);
	await running.simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
	const room = await joinPortalRoom(guest);
	return { guest, room, ghostIds: [room.ghostUserId] };
}
