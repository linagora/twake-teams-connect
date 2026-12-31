import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import {
	TestMatrixUser,
	type Invite,
	type RoomMember,
	type TimelineContent,
	type TimelineMessage,
	type TimelineNotice
} from './matrix-user.js';
import { fetchSendState, isInboxPassRunning } from './postgres.js';
import type { ChatMessage, CreatedChat, SimulatorControl } from './simulator.js';
import type { Stack } from './stack.js';
import {
	linkPartnerGuest,
	waitForLinkCatchUp,
	waitForSubscription,
	type LinkedGuest
} from './subscriptions.js';
import type { TestTenant } from './teams.js';
import { waitForValue, waitUntil, type WaitOptions } from './wait.js';

// A Teams user without a link.
export interface TeamsUser {
	readonly id: string;
	readonly displayName: string;
	readonly email: string;
}

// A 1:1 between a linked internal user and a Teams user without a link, before either wrote.
export interface StartedChat {
	readonly guest: LinkedGuest;
	readonly teamsUser: TeamsUser;
	readonly chat: CreatedChat;
}

// The portal room the internal user joined, and the ghost that invited them.
export interface JoinedRoom {
	readonly roomId: string;
	readonly ghostUserId: string;
}

export async function startChat(
	stack: Stack,
	internalUser: string,
	teamsUserName: string
): Promise<StartedChat> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const teamsUser = await addTeamsUser(stack, teamsUserName);
	const chat = await stack.simulator.createChat('oneOnOne', [teamsUser.id, guest.teamsUserId]);
	return { guest, teamsUser, chat };
}

// A linked internal user in a group chat with two Teams users without a link, whose portal room
// they joined once the first message of the chat opened it, which Grace wrote.
export interface StartedGroup {
	readonly guest: LinkedGuest;
	readonly chat: CreatedChat;
	readonly roomId: string;
	readonly grace: TeamsUser;
	readonly greeting: { readonly messageId: string; readonly eventId: string };
}

export async function startGroup(stack: Stack, internalUser: string): Promise<StartedGroup> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const [grace, hedy] = [await addTeamsUser(stack, 'Grace'), await addTeamsUser(stack, 'Hedy')];
	const chat = await stack.simulator.createChat(
		'group',
		[grace.id, hedy.id, guest.teamsUserId],
		'Projet'
	);
	const text = stack.logGuard.makeCanary();
	const { messageId } = await stack.simulator.postMessage(chat.id, grace.id, `<p>${text}</p>`);
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	const eventId = await waitForValue(async () => {
		const messages = await guest.user.matrix.fetchRoomMessages(invite.roomId);
		return messages.find(({ body }) => body === text)?.eventId ?? null;
	}, "Grace's message");
	return { guest, chat, roomId: invite.roomId, grace, greeting: { messageId, eventId } };
}

// The ghost of a Teams user, registered as the bridge registers one.
export async function registerGhostOf(stack: Stack, teamsUserId: string): Promise<TestMatrixUser> {
	return TestMatrixUser.registerGhost(
		stack.homeserverUrl,
		stack.appserviceToken,
		`teams_${teamsUserId}`
	);
}

export async function joinPortalRoom(guest: LinkedGuest): Promise<JoinedRoom> {
	const invite = await waitForInvite(guest);
	await guest.user.matrix.joinRoom(invite.roomId);
	return { roomId: invite.roomId, ghostUserId: invite.inviter };
}

// The Teams id of the internal user's message, once the bridge recorded its send, with which it maps
// the message: a reply or a reaction to it then finds it in the message map.
export async function waitForTeamsCopy(
	stack: Stack,
	chatId: string,
	guest: LinkedGuest,
	eventId: string
): Promise<string> {
	await waitUntil(
		async () => (await fetchSendState(stack.databaseUrl, eventId)) === 'sent',
		"the internal user's message sent"
	);
	const messages = await stack.simulator.listMessages(chatId);
	const sent = messages.find(({ fromId }) => fromId === guest.teamsUserId);
	if (sent === undefined) throw new Error("The internal user's message is not in Teams");
	return sent.id;
}

// The bridge bot's notices in the room, once there are as many as expected, one by default.
export async function waitForNotices(
	stack: Stack,
	guest: LinkedGuest,
	room: Pick<JoinedRoom, 'roomId'>,
	expected = 1,
	options: WaitOptions = {}
): Promise<TimelineNotice[]> {
	return waitForValue(
		async () => {
			const notices = await guest.user.matrix.fetchNotices(room.roomId, stack.botUserId);
			return notices.length >= expected ? notices : null;
		},
		`${String(expected)} notice(s) of the bridge bot`,
		options
	);
}

// The ghost's messages in the room, once there are as many as expected.
export async function waitForContents(
	guest: LinkedGuest,
	room: JoinedRoom,
	expected: number,
	options: WaitOptions = {}
): Promise<TimelineContent[]> {
	return waitForValue(
		async () => {
			const contents = await guest.user.matrix.fetchMessageContents(room.roomId, room.ghostUserId);
			return contents.length >= expected ? contents : null;
		},
		`${expected} message(s) of the ghost`,
		options
	);
}

// The ghost's messages in the room that a redaction emptied, once there are as many as expected.
export async function waitForRedacted(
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

// Once the inbox worker runs no pass, as seen at one instant: another may start right after, with
// no access token yet. A pass keeps the access token it refreshed for a link until it ends, and
// Graph takes an access token until it expires: a pass that relayed the message a test waited for,
// and still runs, reads the next message with that token. The refresh token that a test revoked
// meanwhile, or the account it deleted, then breaks nothing, and the link does not break.
export async function waitForInboxPassToEnd(stack: Stack): Promise<void> {
	await waitUntil(
		async () => !(await isInboxPassRunning(stack.databaseUrl)),
		'the inbox worker to end its pass'
	);
}

export async function linkGuestWithSubscription(stack: Stack, name: string): Promise<LinkedGuest> {
	const guest = await linkPartnerGuest(stack, name);
	await waitForSubscription(stack, guest.teamsUserId);
	await waitForLinkCatchUp(stack, guest.teamsUserId);
	return guest;
}

// A member of the tenant, the home tenant unless another is given. The display name is a canary:
// logs and the database never hold it.
export async function addTeamsUser(
	stack: Stack,
	name: string,
	tenant: TestTenant = stack.teams.home
): Promise<TeamsUser> {
	const displayName = `${name} ${stack.logGuard.makeCanary()}`;
	const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@${tenant.emailDomain}`;
	const id = await stack.simulator.addUser(tenant.id, email, 'Member', [], displayName);
	return { id, displayName, email };
}

export async function waitForInvite(guest: LinkedGuest): Promise<Invite> {
	return waitForValue(
		async () => (await guest.user.matrix.fetchInvites())[0] ?? null,
		'an invite to a portal room'
	);
}

// The messages of the portal room's ghost, once there are as many as expected.
export async function waitForMessages(
	guest: LinkedGuest,
	invite: Invite,
	expected = 1
): Promise<TimelineMessage[]> {
	return waitForValue(async () => {
		const messages = await guest.user.matrix.fetchMessages(invite.roomId, invite.inviter);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) in the portal room`);
}

// The room's messages, whoever sent them, the bridge bot's notices included, once there are as many
// as expected.
export async function waitForRoomMessages(
	guest: LinkedGuest,
	roomId: string,
	expected: number
): Promise<TimelineMessage[]> {
	return waitForValue(
		async () => {
			const messages = await guest.user.matrix.fetchRoomMessages(roomId);
			return messages.length >= expected ? messages : null;
		},
		`${String(expected)} messages in the room`
	);
}

// Once the user is out of the room, as after a revoked or a declined invite.
export async function waitForLeave(
	member: TestMatrixUser,
	roomId: string,
	userId: string
): Promise<void> {
	await waitUntil(
		async () => (await member.fetchMembership(roomId, userId)) === 'leave',
		`${userId} out of the room`
	);
}

// The ghosts of the Teams users that joined the room, as its member reads them, once there are as
// many as expected.
export async function waitForGhosts(
	member: TestMatrixUser,
	roomId: string,
	expected: number
): Promise<string[]> {
	return waitForValue(
		async () => {
			const ghostIds = (await member.fetchMembers(roomId))
				.filter(({ userId, membership }) => membership === 'join' && userId.startsWith('@teams_'))
				.map(({ userId }) => userId);
			return ghostIds.length >= expected ? ghostIds : null;
		},
		`${String(expected)} ghosts in the room`
	);
}

// The room's joined members, once as many have joined and the ghost of each Teams user carries
// their name followed by "(Teams)". A ghost the homeserver refuses a display name joins under its
// localpart, and the bridge gives it its name in the room just after.
export async function waitForJoined(
	fetchMembers: () => Promise<RoomMember[]>,
	expected: number,
	teamsUsers: readonly TeamsUser[]
): Promise<RoomMember[]> {
	return waitForValue(async () => {
		const joined = (await fetchMembers()).filter(({ membership }) => membership === 'join');
		const names = new Set(joined.map(({ displayName }) => displayName));
		return joined.length >= expected &&
			teamsUsers.every(({ displayName }) => names.has(`${displayName} (Teams)`))
			? joined
			: null;
	}, `${expected} members joined, the ghosts named`);
}

// The Teams user's ghost among the room's members.
export function findGhostId(members: readonly RoomMember[], teamsUser: TeamsUser): string {
	const ghost = members.find(
		({ displayName }) => displayName === `${teamsUser.displayName} (Teams)`
	);
	if (ghost === undefined) throw new Error('No ghost of the Teams user among the members');
	return ghost.userId;
}

// The messages the senders wrote in the Teams chat, once there are as many.
export async function waitForTeamsMessages(
	simulator: SimulatorControl,
	chatId: string,
	senderIds: readonly string[],
	expected: number
): Promise<ChatMessage[]> {
	return waitForValue(async () => {
		const messages = (await simulator.listMessages(chatId)).filter(
			({ fromId }) => fromId !== null && senderIds.includes(fromId)
		);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) of the internal users in the Teams chat`);
}

// A room's power levels, whose other keys pass on as they came.
const powerLevelsContent = z.looseObject({
	users: z.record(z.string(), z.number()),
	events: z.record(z.string(), z.number())
});

export type PowerLevels = z.infer<typeof powerLevelsContent>;

// The room's power levels, as the member reads them.
export async function fetchPowerLevels(
	member: TestMatrixUser,
	roomId: string
): Promise<PowerLevels> {
	return powerLevelsContent.parse(await member.fetchState(roomId, 'm.room.power_levels'));
}

// The room's creator, a ghost or the bridge bot, changes the room's power levels, as the bridge
// itself never does.
export async function changePowerLevels(
	stack: Stack,
	creatorUserId: string,
	roomId: string,
	change: (levels: PowerLevels) => PowerLevels
): Promise<void> {
	const creator = TestMatrixUser.actingAs(
		stack.homeserverUrl,
		stack.appserviceToken,
		creatorUserId
	);
	const levels = await fetchPowerLevels(creator, roomId);
	await creator.sendState(roomId, 'm.room.power_levels', change(levels));
}
