import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { askBot, hideIssuedTokens } from './harness/linking.js';
import { PNG } from './harness/media.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	waitForContents,
	waitForInvite,
	type JoinedRoom,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// Another photo than PNG: the homeserver keeps the bytes it is given, which only need to differ.
const OTHER_PHOTO = Buffer.concat([PNG, Buffer.from('another photo')]);

describe("the profile photos of Teams users of the guest account's tenant", () => {
	const stack = useStack({ internalUsers: ['vera', 'wanda', 'xena', 'yara', 'zoe'] });
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("show on their ghost in a 1:1's portal room, as the avatar of its member event and of the room, where the tenant admin consented to User.ReadBasic.All", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'wanda');
		const { partner } = stack().teams;
		const teamsUser = await addTeamsUser(stack(), 'Ada', partner);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(teamsUser.id, PNG, 'image/png');

		const room = await postFirstMessage(stack(), guest, teamsUser);
		const avatarUrl = await waitForGhostAvatar(guest, room);
		const roomAvatarUrl = await waitForRoomAvatar(guest, room.roomId, avatarUrl);

		expect(avatarUrl).toMatch(/^mxc:\/\//);
		expect(await guest.user.matrix.downloadMedia(avatarUrl)).toEqual(PNG);
		expect(roomAvatarUrl).toBe(avatarUrl);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it("show on the ghost of each Teams user of a group chat's portal room, one who did not write included, each their own", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'xena');
		const { partner } = stack().teams;
		const ada = await addTeamsUser(stack(), 'Ada', partner);
		const bea = await addTeamsUser(stack(), 'Bea', partner);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(ada.id, PNG, 'image/png');
		await stack().simulator.setPhoto(bea.id, OTHER_PHOTO, 'image/png');
		const chat = await stack().simulator.createChat(
			'group',
			[ada.id, bea.id, guest.teamsUserId],
			'Photos'
		);

		await stack().simulator.postMessage(chat.id, ada.id, '<p>Bonjour à tous</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		const [fromAda, fromBea] = await waitForValue(async () => {
			const avatars = await fetchGhostAvatars(guest, invite.roomId, [ada, bea]);
			return avatars.every((avatarUrl) => avatarUrl !== null) ? avatars : null;
		}, "the ghosts' avatars");

		expect(await guest.user.matrix.downloadMedia(String(fromAda))).toEqual(PNG);
		expect(await guest.user.matrix.downloadMedia(String(fromBea))).toEqual(OTHER_PHOTO);
		// A group chat has no one photo: its room keeps the client's own avatar.
		expect(await guest.user.matrix.fetchRoomAvatarUrl(invite.roomId)).toBeNull();
	});

	it("show on the ghost of a Teams user added to a group chat after its portal room opened, as the room follows the chat's members", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'zoe');
		const { partner } = stack().teams;
		const ada = await addTeamsUser(stack(), 'Ada', partner);
		const bea = await addTeamsUser(stack(), 'Bea', partner);
		const cleo = await addTeamsUser(stack(), 'Cleo', partner);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(cleo.id, PNG, 'image/png');
		const chat = await stack().simulator.createChat(
			'group',
			[ada.id, bea.id, guest.teamsUserId],
			'Arrivée'
		);
		await stack().simulator.postMessage(chat.id, ada.id, '<p>Bonjour à tous</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);

		await stack().simulator.changeMembers(chat.id, { added: [cleo.id] });
		const [shown] = await waitForValue(async () => {
			const avatars = await fetchGhostAvatars(guest, invite.roomId, [cleo]);
			return avatars[0] === null ? null : avatars;
		}, "the new member's avatar");

		expect(await guest.user.matrix.downloadMedia(String(shown))).toEqual(PNG);
	});

	it('show on the ghost of a 1:1 the chat command opens, before the Teams user writes', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'vera');
		const { partner } = stack().teams;
		const email = `ida-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		const displayName = `Ida ${stack().logGuard.makeCanary()}`;
		const ida = await stack().simulator.addUser(partner.id, email, 'Member', [], displayName);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(ida, PNG, 'image/png');

		await askBot(stack(), guest.user, guest.roomId, `chat ${email}`);
		const room = await joinPortalRoom(guest);
		const avatarUrl = await waitForGhostAvatar(guest, room);

		expect(await guest.user.matrix.downloadMedia(avatarUrl)).toEqual(PNG);
		expect(await waitForRoomAvatar(guest, room.roomId, avatarUrl)).toBe(avatarUrl);
	});

	it('leave the ghost with the letter placeholder where the tenant admin did not consent to User.ReadBasic.All, where the Teams user has no photo, and for a Teams user of another tenant, and the messages cross', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'yara');
		const { home, partner } = stack().teams;
		const withoutConsent = await addTeamsUser(stack(), 'Cleo', partner);
		await stack().simulator.setPhoto(withoutConsent.id, PNG, 'image/png');
		await stack().simulator.setPhotoConsent(partner.id, false);
		const room = await postFirstMessage(stack(), guest, withoutConsent);
		// The ghost takes its photo, or none, before it posts the message.
		await waitForContents(guest, room, 1);
		await stack().simulator.setPhotoConsent(partner.id, true);
		const withoutPhoto = await addTeamsUser(stack(), 'Dina', partner);
		const ofAnotherTenant = await addTeamsUser(stack(), 'Erin', home);
		await stack().simulator.setPhoto(ofAnotherTenant.id, PNG, 'image/png');
		const rooms = [
			room,
			await postFirstMessage(stack(), guest, withoutPhoto),
			await postFirstMessage(stack(), guest, ofAnotherTenant)
		];

		for (const { roomId, ghostUserId } of rooms) {
			const [text] = await waitForContents(guest, { roomId, ghostUserId }, 1);

			expect(text?.content).toMatchObject({ msgtype: 'm.text', body: 'Bonjour' });
			expect(await guest.user.matrix.fetchAvatarUrl(roomId, ghostUserId)).toBeNull();
			expect(await guest.user.matrix.fetchRoomAvatarUrl(roomId)).toBeNull();
		}
	});
});

describe('the profile photo a Teams user changed or removed', () => {
	const REREAD_SECONDS = 5;
	const stack = useStack({
		internalUsers: ['uma', 'zoe'],
		env: { PHOTO_REREAD_SECONDS: String(REREAD_SECONDS) }
	});
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it("shows on their ghost once the bridge reads it again, past the time the bridge admin sets and no sooner, with the Teams user's next message, uploaded again only when it changed", async () => {
		const guest = await linkGuestWithSubscription(stack(), 'zoe');
		const { partner } = stack().teams;
		const teamsUser = await addTeamsUser(stack(), 'Ada', partner);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(teamsUser.id, PNG, 'image/png');
		const { chatId, room } = await openChat(stack(), guest, teamsUser);
		const first = await waitForGhostAvatar(guest, room);
		const reads = await countPhotoReads(stack());

		await stack().simulator.postMessage(chatId, teamsUser.id, '<p>Tout de suite</p>');
		await waitForContents(guest, room, 2);
		const readsSoon = await countPhotoReads(stack());
		await sleep(REREAD_SECONDS * 1_000);
		await stack().simulator.postMessage(chatId, teamsUser.id, '<p>Plus tard</p>');
		await waitForContents(guest, room, 3);
		const readsLater = await countPhotoReads(stack());
		const unchanged = await guest.user.matrix.fetchAvatarUrl(room.roomId, room.ghostUserId);
		await stack().simulator.setPhoto(teamsUser.id, OTHER_PHOTO, 'image/png');
		await sleep(REREAD_SECONDS * 1_000);
		await stack().simulator.postMessage(chatId, teamsUser.id, '<p>Encore</p>');
		const changed = await waitForValue(async () => {
			const avatarUrl = await guest.user.matrix.fetchAvatarUrl(room.roomId, room.ghostUserId);
			return avatarUrl === first ? null : avatarUrl;
		}, "the ghost's new avatar");

		expect(readsSoon).toBe(reads);
		expect(readsLater).toBe(reads + 1);
		expect(unchanged).toBe(first);
		expect(await guest.user.matrix.downloadMedia(String(changed))).toEqual(OTHER_PHOTO);
		expect(await waitForRoomAvatar(guest, room.roomId, changed)).toBe(changed);
	});

	it('takes the avatar away from the ghost of a Teams user who removed their photo, once the bridge reads it again', async () => {
		const guest = await linkGuestWithSubscription(stack(), 'uma');
		const { partner } = stack().teams;
		const teamsUser = await addTeamsUser(stack(), 'Bea', partner);
		await stack().simulator.setPhotoConsent(partner.id, true);
		await stack().simulator.setPhoto(teamsUser.id, PNG, 'image/png');
		const { chatId, room } = await openChat(stack(), guest, teamsUser);
		await waitForRoomAvatar(guest, room.roomId, await waitForGhostAvatar(guest, room));

		await stack().simulator.removePhoto(teamsUser.id);
		await sleep(REREAD_SECONDS * 1_000);
		await stack().simulator.postMessage(chatId, teamsUser.id, '<p>Sans photo</p>');
		const taken = await waitForValue(async () => {
			const avatarUrl = await guest.user.matrix.fetchAvatarUrl(room.roomId, room.ghostUserId);
			const roomAvatarUrl = await guest.user.matrix.fetchRoomAvatarUrl(room.roomId);
			return avatarUrl === null && roomAvatarUrl === null ? 'none' : null;
		}, "the ghost's and the room's avatars taken away");

		expect(taken).toBe('none');
	});
});

// The Teams user opens a 1:1 with the guest account and writes in it: the chat, and the portal room
// the internal user joins.
async function openChat(
	stack: Stack,
	guest: LinkedGuest,
	teamsUser: TeamsUser
): Promise<{ readonly chatId: string; readonly room: JoinedRoom }> {
	const chat = await stack.simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
	await stack.simulator.postMessage(chat.id, teamsUser.id, '<p>Bonjour</p>');
	return { chatId: chat.id, room: await joinPortalRoom(guest) };
}

async function postFirstMessage(
	stack: Stack,
	guest: LinkedGuest,
	teamsUser: TeamsUser
): Promise<JoinedRoom> {
	return (await openChat(stack, guest, teamsUser)).room;
}

// How many profile photos the bridge read at Graph so far.
async function countPhotoReads(stack: Stack): Promise<number> {
	const reads = await stack.simulator.listReads();
	return reads.filter(({ operation }) => operation === 'readUserPhoto').length;
}

// The avatar of the 1:1's portal room, once it is the one expected.
function waitForRoomAvatar(guest: LinkedGuest, roomId: string, expected: string): Promise<string> {
	return waitForValue(async () => {
		const roomAvatarUrl = await guest.user.matrix.fetchRoomAvatarUrl(roomId);
		return roomAvatarUrl === expected ? roomAvatarUrl : null;
	}, "the room's avatar");
}

// The avatar of the ghost's member event in the portal room, once it has one.
function waitForGhostAvatar(guest: LinkedGuest, room: JoinedRoom): Promise<string> {
	return waitForValue(
		() => guest.user.matrix.fetchAvatarUrl(room.roomId, room.ghostUserId),
		"the ghost's avatar"
	);
}

// The avatar of each Teams user's ghost in a group's portal room, found by its name there: null for
// a ghost not in the room yet, or without one.
async function fetchGhostAvatars(
	guest: LinkedGuest,
	roomId: string,
	teamsUsers: readonly TeamsUser[]
): Promise<(string | null)[]> {
	const members = await guest.user.matrix.fetchMembers(roomId);
	return Promise.all(
		teamsUsers.map(async ({ displayName }) => {
			const ghost = members.find((member) => member.displayName === `${displayName} (Teams)`);
			return ghost === undefined ? null : guest.user.matrix.fetchAvatarUrl(roomId, ghost.userId);
		})
	);
}
