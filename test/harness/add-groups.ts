import { fetchBotAnswers, type LinkingBridge } from './linking.js';
import { waitForLogLines } from './log-lines.js';
import { waitForJoined, type TeamsUser } from './portal-rooms.js';
import type { CreatedChat } from './simulator.js';
import type { InternalUser, Stack } from './stack.js';
import type { LinkedGuest } from './subscriptions.js';
import { waitForValue } from './wait.js';

// Past the pace of a chat's additions, which an addition that waits is held for.
export const LONG_WAIT_MS = 60_000;

// A group the internal user is in, as the add command lists it: the Teams chat, its portal room,
// and the name the room has, which is the chat's topic, or else the display names of its Teams users.
export interface OpenedGroup {
	readonly chatId: string;
	readonly roomId: string;
	readonly name: string;
}

// A group chat of the internal user's guest account and the Teams users, whose portal room a message
// of the first of them opens, and where each ghost joined and the internal user did too.
export async function openGroup(
	stack: Stack,
	guest: LinkedGuest,
	teamsUsers: readonly [TeamsUser, ...TeamsUser[]],
	topic: string | null
): Promise<OpenedGroup> {
	const [writer] = teamsUsers;
	const chat = await stack.simulator.createChat(
		'group',
		[...teamsUsers.map(({ id }) => id), guest.teamsUserId],
		topic
	);
	await stack.simulator.postMessage(chat.id, writer.id, `<p>${stack.logGuard.makeCanary()}</p>`);
	// The invite of a group's room, which the internal user may hold beside that of a 1:1's, which the
	// test did not join.
	const invite = await waitForValue(
		async () => (await guest.user.matrix.fetchInvites()).find(({ isDirect }) => !isDirect) ?? null,
		"an invite to the group's portal room"
	);
	await guest.user.matrix.joinRoom(invite.roomId);
	await waitForJoined(
		() => guest.user.matrix.fetchMembers(invite.roomId),
		2 + teamsUsers.length,
		teamsUsers
	);
	const name = topic ?? teamsUsers.map(({ displayName }) => displayName).join(', ');
	return { chatId: chat.id, roomId: invite.roomId, name };
}

// Starts a Teams chat of the asker's guest account and the others', where the first of the others
// writes, and waits for each link to read its members, which records the people the link sees. A
// chat of linked people alone is not bridged, so that nothing else shows it.
export async function startChatSeenByLinks(
	stack: Stack,
	asker: LinkedGuest,
	others: readonly [LinkedGuest, ...LinkedGuest[]]
): Promise<CreatedChat> {
	const members = [asker, ...others];
	const chat = await stack.simulator.createChat(
		members.length === 2 ? 'oneOnOne' : 'group',
		members.map(({ teamsUserId }) => teamsUserId)
	);
	const posted = await stack.simulator.postMessage(
		chat.id,
		others[0].teamsUserId,
		`<p>${stack.logGuard.makeCanary()}</p>`
	);
	await waitForLogLines(stack, posted.messageId, 'notification handled', members.length);
	return chat;
}

// Sends the text to the bridge bot, and gives how many answers it had written before, which the
// answers to this text follow.
export async function sendToBot(
	stack: LinkingBridge,
	user: Pick<InternalUser, 'matrix'>,
	roomId: string,
	text: string
): Promise<number> {
	const before = (await fetchBotAnswers(stack, user, roomId)).length;
	await user.matrix.sendText(roomId, text);
	return before;
}

// The bot's answers after the first `before`, once there are as many as expected.
export async function waitForBotAnswers(
	stack: LinkingBridge,
	user: Pick<InternalUser, 'matrix'>,
	roomId: string,
	before: number,
	expected: number
): Promise<string[]> {
	const answers = await waitForValue(
		async () => {
			const found = (await fetchBotAnswers(stack, user, roomId)).slice(before);
			return found.length >= expected ? found : null;
		},
		`${String(expected)} answer(s) of the bridge bot`,
		{ timeoutMs: LONG_WAIT_MS }
	);
	return answers.map(({ body }) => body ?? '');
}

// The bridge bot's answer to the text, waited for as long as an addition may take: one that Teams
// made wait, or that failed, goes again after the pace of the chat's additions, which `askBot`'s
// wait does not outlast.
export async function askBotSlowly(
	stack: LinkingBridge,
	user: Pick<InternalUser, 'matrix'>,
	roomId: string,
	text: string
): Promise<string> {
	const before = await sendToBot(stack, user, roomId, text);
	const [answer] = await waitForBotAnswers(stack, user, roomId, before, 1);
	return answer ?? '';
}

// The time at which the Teams chat held the user, once it does.
export async function waitForTeamsMember(
	stack: Stack,
	chatId: string,
	userId: string
): Promise<number> {
	return waitForValue(
		async () => {
			const chats = await stack.simulator.listChatsOf(userId);
			return chats.some(({ id }) => id === chatId) ? Date.now() : null;
		},
		'the user in the Teams chat',
		{ timeoutMs: LONG_WAIT_MS, intervalMs: 100 }
	);
}
