import { afterEach, describe, expect, it } from 'vitest';

import { hideIssuedTokens, requestSignInUrls, waitForBotMessage } from './harness/linking.js';
import { findLogLines } from './harness/log-lines.js';
import { parseLogLines } from './harness/log-guard.js';
import { fetchMetric } from './harness/metrics.js';
import { TestMatrixUser } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForLeave,
	waitForNotices,
	type JoinedRoom
} from './harness/portal-rooms.js';
import { fetchLinkId } from './harness/postgres.js';
import { getHomeserverProxy, useStack, type Stack } from './harness/stack.js';
import {
	linkPartnerGuest,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// What the bridge bot tells an internal user in their direct chat once their bridge is removed.
const BRIDGE_REMOVED_TEXT =
	'La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible, et la passerelle n’agit plus dans Teams en votre nom. Vos salons reliés à des discussions Teams restent ici avec leur historique, mais ce qui s’y écrit n’arrive plus dans Teams. Je quitte cette discussion : je ne répondrai plus à vos commandes.';
const BRIDGE_REMOVED_NOTICE =
	/^La passerelle entre Twake Chat et Microsoft Teams est supprimée : plus aucune liaison avec Teams n’est possible/;
// What it tells them once the allowlist no longer allows a link.
const LINKS_ENDED_NOTICE = /^La liste d’autorisation de la passerelle ne permet plus/;
// What it says in each portal room, the last thing it says there.
const ROOM_UNBRIDGED_NOTICE =
	'La passerelle entre Twake Chat et Microsoft Teams est supprimée : ce salon n’est plus relié à sa discussion Teams. Ce qui s’y écrit n’arrive plus dans Teams, et les messages de Teams n’y arrivent plus. Le salon et son historique restent ici ; les personnes de Teams et le bot de la passerelle le quittent.';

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

		await waitForBotMessage(stack(), rose.user, rose.roomId, BRIDGE_REMOVED_NOTICE);
		await waitUntil(
			async () =>
				(await rose.user.matrix.fetchMembership(rose.roomId, stack().botUserId)) === 'leave',
			'the bridge bot out of the direct chat'
		);
		expect(await fetchLinkId(stack().databaseUrl, rose.teamsUserId)).toBeNull();
		expect(await stack().simulator.listSubscriptions()).toEqual([]);
		const said = await rose.user.matrix.fetchMessages(rose.roomId, stack().botUserId);
		expect(said.filter(({ body }) => LINKS_ENDED_NOTICE.test(body ?? ''))).toEqual([]);
		expect(said.filter(({ body }) => BRIDGE_REMOVED_NOTICE.test(body ?? ''))).toHaveLength(1);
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
			const notices = await waitForNotices(stack(), guest, room);
			expect(notices.map(({ body }) => body)).toEqual([ROOM_UNBRIDGED_NOTICE]);
			for (const userId of [stack().botUserId, ...ghostIds]) {
				await waitForLeave(guest.user.matrix, room.roomId, userId);
			}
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
			await waitForBotMessage(stack(), user, roomId, BRIDGE_REMOVED_NOTICE);
			await waitForLeave(user.matrix, roomId, stack().botUserId);
			const said = await user.matrix.fetchMessages(roomId, stack().botUserId);
			expect(said.filter(({ body }) => BRIDGE_REMOVED_NOTICE.test(body ?? ''))).toHaveLength(1);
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

		const notices = await waitForNotices(stack(), paul.guest, paul.room);
		expect(notices.map(({ body }) => body)).toEqual([ROOM_UNBRIDGED_NOTICE]);
		for (const userId of [stack().botUserId, ...paul.ghostIds]) {
			await waitForLeave(paul.guest.user.matrix, paul.room.roomId, userId);
		}
		for (const { guest } of [olga, paul]) {
			await waitForBotMessage(stack(), guest.user, guest.roomId, BRIDGE_REMOVED_NOTICE);
			await waitForLeave(guest.user.matrix, guest.roomId, stack().botUserId);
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
			for (const userId of [stack().botUserId, ...ghostIds]) {
				await waitForLeave(guest.user.matrix, room.roomId, userId);
			}
			const notices = await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId);
			expect(notices.map(({ body }) => body)).toEqual([ROOM_UNBRIDGED_NOTICE]);
			await waitForBotMessage(stack(), guest.user, guest.roomId, BRIDGE_REMOVED_NOTICE);
			await waitForLeave(guest.user.matrix, guest.roomId, stack().botUserId);
			const said = await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId);
			expect(said.filter(({ body }) => BRIDGE_REMOVED_NOTICE.test(body ?? ''))).toHaveLength(1);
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

// The Teams users' ghosts that joined the room, once there are as many as expected.
async function waitForGhosts(
	user: TestMatrixUser,
	roomId: string,
	expected: number
): Promise<string[]> {
	return waitForValue(
		async () => {
			const ghostIds = (await user.fetchMembers(roomId))
				.filter(({ userId, membership }) => membership === 'join' && userId.startsWith('@teams_'))
				.map(({ userId }) => userId);
			return ghostIds.length >= expected ? ghostIds : null;
		},
		`${String(expected)} ghosts in the room`
	);
}
