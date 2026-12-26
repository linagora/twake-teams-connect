import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	LINK_BROKEN_NOTICE,
	linkAccount,
	relinkFromNotice
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import { findLogLines } from './harness/log-lines.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	registerGhostOf,
	waitForContents,
	waitForGhosts,
	waitForInboxPassToEnd,
	waitForInvite,
	waitForNotices,
	waitForTeamsMessages,
	type JoinedRoom,
	type TeamsUser
} from './harness/portal-rooms.js';
import { fetchLinkId, withRoomReviewsHeld } from './harness/postgres.js';
import type { CreatedChat } from './harness/simulator.js';
import { useStack, type InternalUser, type Stack } from './harness/stack.js';
import {
	waitForLinkCatchUp,
	waitForSubscription,
	type LinkedGuest
} from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

const SEND_FAILED = 'Ce message n’a pas pu être envoyé dans Teams.';
const SEND_LINK_BROKEN =
	'Ce message n’a pas été envoyé dans Teams : votre liaison est rompue. Pour la rétablir, ouvrez l’adresse de connexion que le bot de la passerelle vous a envoyée, ou envoyez-lui link ; renvoyez ensuite ce message.';

// An internal user with an account in each tenant: the guest account of the partner tenant, linked
// first, and the licensed account of the home tenant, linked after it.
interface TwoLinks {
	readonly user: InternalUser;
	readonly older: LinkedGuest;
	readonly newer: LinkedGuest;
}

// A 1:1 of the newer link's account, whose portal room the internal user joined, with the first
// message of the Teams user in it, as Teams and as the room hold it.
interface OpenedChat {
	readonly chat: CreatedChat;
	readonly room: JoinedRoom;
	readonly firstMessageId: string;
	readonly firstEventId: string;
}

// A group chat and the portal room the internal user joined.
interface OpenedGroup {
	readonly chat: CreatedChat;
	readonly roomId: string;
}

describe('the link that a message of an internal user with two links goes through', () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'bela',
			'carl',
			'dina',
			'eli',
			'fay',
			'gus',
			'hana',
			'ivy',
			'jay',
			'kay'
		]
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked,
	// and a fault a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.clearFaults();
	});

	it("is the link that last reached the chat: once a message went through the newer link, whose account is in the chat, the older link is asked nothing for the next, and the chat's members are read through the newer one", async () => {
		const links = await linkTwoAccounts(stack(), 'abel');
		const { chat, room } = await openOneOnOne(stack(), links, 'Judy');
		const { matrix } = links.user;

		await matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 1);
		const readsBefore = (await fetchMemberReaders(stack(), links, chat.id)).length;
		const eventId = await matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 2);

		const readers = await fetchMemberReaders(stack(), links, chat.id);
		expect(readers.slice(readsBefore)).toEqual(['newer']);
		expect(findWarnings(stack(), eventId)).toEqual([]);
	});

	it('is the same for a reaction, which a message that went through the newer link made cost nothing more, and for taking it back', async () => {
		const links = await linkTwoAccounts(stack(), 'bela');
		const { chat, room, firstMessageId, firstEventId } = await openOneOnOne(stack(), links, 'Kim');
		const { matrix } = links.user;
		await matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 1);

		const beforeReaction = (await fetchMemberReaders(stack(), links, chat.id)).length;
		const reaction = await matrix.sendReaction(room.roomId, firstEventId, '👍');
		await waitForReactions(stack(), chat.id, firstMessageId, 1);
		const readersOfReaction = (await fetchMemberReaders(stack(), links, chat.id)).slice(
			beforeReaction
		);
		const beforeTakingBack = (await fetchMemberReaders(stack(), links, chat.id)).length;
		await matrix.redact(room.roomId, reaction);
		await waitForReactions(stack(), chat.id, firstMessageId, 0);
		const readersOfTakingBack = (await fetchMemberReaders(stack(), links, chat.id)).slice(
			beforeTakingBack
		);

		// A notification of the reaction may list the members again, through the link it came by.
		expect(readersOfReaction).toContain('newer');
		expect(readersOfReaction).not.toContain('older');
		expect(readersOfTakingBack).toContain('newer');
		expect(readersOfTakingBack).not.toContain('older');
	});

	it('is the same for a ghost that the internal user invites to a group chat and then removes from it', async () => {
		const links = await linkTwoAccounts(stack(), 'carl');
		const nora = await addTeamsUser(stack(), 'Nora');
		const paul = await addTeamsUser(stack(), 'Paul');
		const { chat, roomId } = await openGroup(stack(), links, [nora], [links.newer]);
		const paulGhost = await registerGhostOf(stack(), paul.id);
		const { matrix } = links.user;
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 1);

		const beforeAddition = (await fetchMemberReaders(stack(), links, chat.id)).length;
		await matrix.inviteUser(roomId, paulGhost.userId);
		await waitForTeamsMember(stack(), chat.id, paul.id, true);
		const readersOfAddition = (await fetchMemberReaders(stack(), links, chat.id)).slice(
			beforeAddition
		);
		const beforeRemoval = (await fetchMemberReaders(stack(), links, chat.id)).length;
		await matrix.kickUser(roomId, paulGhost.userId);
		await waitForTeamsMember(stack(), chat.id, paul.id, false);
		const readersOfRemoval = (await fetchMemberReaders(stack(), links, chat.id)).slice(
			beforeRemoval
		);

		// The chat's own notifications of the change may list the members again, through the link
		// they came by.
		expect(readersOfAddition).toContain('newer');
		expect(readersOfAddition).not.toContain('older');
		expect(readersOfRemoval).toContain('newer');
		expect(readersOfRemoval).not.toContain('older');
	});

	it('goes through the other link of the person that reaches the chat once the account of the remembered link is out of it, and gets the notice it always had when no link is in it', async () => {
		const links = await linkTwoAccounts(stack(), 'dina');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		await rememberNewerLink(stack(), links, chat, roomId);
		const { matrix } = links.user;

		await withRoomReviewsHeld(stack().databaseUrl, async () => {
			// The newer account leaves the chat, which the older one stays in.
			await stack().simulator.changeMembers(chat.id, { removed: [links.newer.teamsUserId] });
			const beforeSecond = (await fetchMemberReaders(stack(), links, chat.id)).length;
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 1);
			const readersOfSecond = (await fetchMemberReaders(stack(), links, chat.id)).slice(
				beforeSecond
			);
			// The link found takes the place of the one that left: the next message asks the one only.
			const beforeThird = (await fetchMemberReaders(stack(), links, chat.id)).length;
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 2);
			const readersOfThird = (await fetchMemberReaders(stack(), links, chat.id)).slice(beforeThird);

			// The remembered link's members are read before the message, which is why it is passed over.
			expect(readersOfSecond).toContain('newer');
			expect(readersOfSecond).toContain('older');
			expect(readersOfThird).not.toContain('newer');
			expect(await listSenders(stack(), links, chat.id)).toEqual([
				'newer',
				'newer',
				'older',
				'older'
			]);

			// No account of the person is in the chat any more.
			await stack().simulator.changeMembers(chat.id, { removed: [links.older.teamsUserId] });
			const eventId = await matrix.sendText(roomId, stack().logGuard.makeCanary());
			const notice = await waitForNoticeTo(stack(), links, roomId, eventId);

			expect(notice.body).toBe(SEND_FAILED);
			expect(findNotSent(stack(), eventId)).toMatchObject({
				reason: 'no link of the sender in the chat'
			});
			expect(await listSenders(stack(), links, chat.id)).toEqual([
				'newer',
				'newer',
				'older',
				'older'
			]);
		});
	});

	it('goes through the other link of the person that reaches the chat once the remembered link is broken, which calls Teams no more, and gets the notice of a broken link when none reaches it', async () => {
		const links = await linkTwoAccounts(stack(), 'eli');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		await rememberNewerLink(stack(), links, chat, roomId);
		const { matrix } = links.user;
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(links.newer.teamsUserId);

		await withRoomReviewsHeld(stack().databaseUrl, async () => {
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 1);
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 2);
			expect(await listSenders(stack(), links, chat.id)).toEqual([
				'newer',
				'newer',
				'older',
				'older'
			]);

			// The older account leaves the chat, which the broken link may still read.
			await stack().simulator.changeMembers(chat.id, { removed: [links.older.teamsUserId] });
			const eventId = await matrix.sendText(roomId, stack().logGuard.makeCanary());
			const notice = await waitForNoticeTo(stack(), links, roomId, eventId);

			expect(notice.body).toBe(SEND_LINK_BROKEN);
			expect(findNotSent(stack(), eventId)).toMatchObject({ reason: 'link broken' });
			expect(await listSenders(stack(), links, chat.id)).toEqual([
				'newer',
				'newer',
				'older',
				'older'
			]);
		});
	});

	it('goes through the other link of the person that reaches the chat once the remembered link ended, and gets the notice it always had when none reaches it', async () => {
		const links = await linkTwoAccounts(stack(), 'fay');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		await rememberNewerLink(stack(), links, chat, roomId);
		const { matrix } = links.user;
		const { home } = stack().teams;
		expect(await askBot(stack(), links.user, links.older.roomId, `unlink ${home.name}`)).toMatch(
			/^Liaison supprimée : /
		);

		await withRoomReviewsHeld(stack().databaseUrl, async () => {
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 1);
			expect(await listSenders(stack(), links, chat.id)).toEqual(['newer', 'newer', 'older']);

			await stack().simulator.changeMembers(chat.id, { removed: [links.older.teamsUserId] });
			const eventId = await matrix.sendText(roomId, stack().logGuard.makeCanary());
			const notice = await waitForNoticeTo(stack(), links, roomId, eventId);

			expect(notice.body).toBe(SEND_FAILED);
			expect(findNotSent(stack(), eventId)).toMatchObject({
				reason: 'no link of the sender in the chat'
			});
			expect(await listSenders(stack(), links, chat.id)).toEqual(['newer', 'newer', 'older']);
		});
	});

	it('does not make the newer link stick when the search skipped the older one because Teams throttled it: the next message goes through the older link again, which stays the link of the chat', async () => {
		const links = await linkTwoAccounts(stack(), 'gus');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		const { matrix } = links.user;
		await waitForInboxPassToEnd(stack());
		await stack().simulator.scriptFaults('listMembers', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 1);
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 2);
		const beforeThird = (await fetchMemberReaders(stack(), links, chat.id)).length;
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 3);

		expect(await listSenders(stack(), links, chat.id)).toEqual(['newer', 'older', 'older']);
		const readersOfThird = (await fetchMemberReaders(stack(), links, chat.id)).slice(beforeThird);
		expect(readersOfThird).not.toContain('newer');
	});

	it('does not make the newer link stick when the search skipped the older one because it was broken: once it is relinked, the next message goes through it again', async () => {
		const links = await linkTwoAccounts(stack(), 'kay');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		const { matrix } = links.user;
		await waitForInboxPassToEnd(stack());
		await stack().simulator.revokeRefreshTokens(links.older.teamsUserId);

		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 1);
		const notice = await waitForBrokenLinkNotice(stack(), links);
		await relinkFromNotice(stack(), links.user, notice);
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 2);

		expect(await listSenders(stack(), links, chat.id)).toEqual(['newer', 'older']);
	});

	it("postpones a message with the cause of the oldest link when every link's listing was throttled, as it did before the bridge remembered a link", async () => {
		const links = await linkTwoAccounts(stack(), 'hana');
		const { chat, room } = await openOneOnOne(stack(), links, 'Lou');
		const { matrix } = links.user;
		await matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 1);
		const olderLinkId = await fetchLinkId(stack().databaseUrl, links.older.teamsUserId);
		await waitForInboxPassToEnd(stack());
		await stack().simulator.scriptFaults('listMembers', [
			{ kind: 'rate_limited', retryAfterSeconds: 1 },
			{ kind: 'rate_limited', retryAfterSeconds: 1 }
		]);

		const eventId = await matrix.sendText(room.roomId, stack().logGuard.makeCanary());
		const postponed = await waitForValue(
			async () => findLogLines(stack(), 'eventId', eventId, 'send postponed')[0] ?? null,
			'the message postponed'
		);
		await waitForTeamsMessages(stack().simulator, chat.id, [links.newer.teamsUserId], 2);

		expect(postponed).toMatchObject({ reason: 'members RATE_LIMITED', linkId: olderLinkId });
	});

	it('forgets the link of a chat that no link of the person reaches, so that once an account is back in it the next message asks the link that reaches it before any other', async () => {
		const links = await linkTwoAccounts(stack(), 'jay');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.older, links.newer]
		);
		await rememberNewerLink(stack(), links, chat, roomId);
		const { matrix } = links.user;

		await withRoomReviewsHeld(stack().databaseUrl, async () => {
			await stack().simulator.changeMembers(chat.id, {
				removed: [links.older.teamsUserId, links.newer.teamsUserId]
			});
			const eventId = await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForNoticeTo(stack(), links, roomId, eventId);
			await stack().simulator.changeMembers(chat.id, { added: [links.older.teamsUserId] });
			const before = (await fetchMemberReaders(stack(), links, chat.id)).length;
			await matrix.sendText(roomId, stack().logGuard.makeCanary());
			await waitForTeamsMessages(stack().simulator, chat.id, [links.older.teamsUserId], 1);

			const readers = (await fetchMemberReaders(stack(), links, chat.id)).slice(before);
			expect(readers).toContain('older');
			expect(readers).not.toContain('newer');
		});
	});

	// The one place where the memory changes which account speaks: before it, the next message
	// switched to the older account at once; with it, the messages stay under the newer account until
	// the bridge starts again, and then go through the older one, which is one switch either way.
	it('keeps the messages under the newer account when the older account joins the chat after the newer link was remembered, until the bridge starts again', async () => {
		const links = await linkTwoAccounts(stack(), 'ivy');
		const { chat, roomId } = await openGroup(
			stack(),
			links,
			[await addTeamsUser(stack(), 'Nora')],
			[links.newer]
		);
		const { matrix } = links.user;
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 1);

		await stack().simulator.changeMembers(chat.id, { added: [links.older.teamsUserId] });
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 2);
		const senders = await listSenders(stack(), links, chat.id);
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain();
		await matrix.sendText(roomId, stack().logGuard.makeCanary());
		await waitForTeamsMessages(stack().simulator, chat.id, accountsOf(links), 3);

		expect(senders).toEqual(['newer', 'newer']);
		expect(await listSenders(stack(), links, chat.id)).toEqual(['newer', 'newer', 'older']);
	}, 120_000);
});

// Links the guest account of the partner tenant, then the licensed account of the home tenant, each
// once its subscription made its first catch-up, which reads the link's chats at once.
async function linkTwoAccounts(stack: Stack, name: string): Promise<TwoLinks> {
	const user = await stack.registerInternalUser(name);
	const { home, partner } = stack.teams;
	const olderId = await stack.simulator.addUser(partner.id, user.entry.email, 'Guest');
	const newerId = await stack.simulator.addUser(home.id, user.entry.email, 'Member');
	const olderRoomId = await linkAccount(stack, user, partner.name);
	await waitForSubscription(stack, olderId);
	await waitForLinkCatchUp(stack, olderId);
	const newerRoomId = await linkAccount(stack, user, home.name);
	await waitForSubscription(stack, newerId);
	await waitForLinkCatchUp(stack, newerId);
	return {
		user,
		older: { user, teamsUserId: olderId, roomId: olderRoomId },
		newer: { user, teamsUserId: newerId, roomId: newerRoomId }
	};
}

function accountsOf(links: TwoLinks): string[] {
	return [links.older.teamsUserId, links.newer.teamsUserId];
}

// A Teams user writes to the newer link's account, and the internal user joins the portal room.
async function openOneOnOne(
	stack: Stack,
	links: TwoLinks,
	teamsUserName: string
): Promise<OpenedChat> {
	const teamsUser = await addTeamsUser(stack, teamsUserName);
	const chat = await stack.simulator.createChat('oneOnOne', [
		teamsUser.id,
		links.newer.teamsUserId
	]);
	const posted = await stack.simulator.postMessage(
		chat.id,
		teamsUser.id,
		`<p>${stack.logGuard.makeCanary()}</p>`
	);
	const room = await joinPortalRoom(links.newer);
	const [shown] = await waitForContents(links.newer, room, 1);
	if (shown === undefined) throw new Error("The Teams user's message is not in the portal room");
	return { chat, room, firstMessageId: posted.messageId, firstEventId: shown.eventId };
}

// A Teams user writes in a group chat that holds the given accounts of the internal user, and the
// internal user joins the portal room, once its ghosts are in it.
async function openGroup(
	stack: Stack,
	links: TwoLinks,
	teamsUsers: readonly [TeamsUser, ...TeamsUser[]],
	accounts: readonly LinkedGuest[]
): Promise<OpenedGroup> {
	const [writer] = teamsUsers;
	const chat = await stack.simulator.createChat(
		'group',
		[...teamsUsers.map(({ id }) => id), ...accounts.map(({ teamsUserId }) => teamsUserId)],
		'Projet'
	);
	const text = stack.logGuard.makeCanary();
	await stack.simulator.postMessage(chat.id, writer.id, `<p>${text}</p>`);
	const invite = await waitForInvite(links.newer);
	await links.user.matrix.joinRoom(invite.roomId);
	await waitForValue(async () => {
		const messages = await links.user.matrix.fetchRoomMessages(invite.roomId);
		return messages.some(({ body }) => body === text) ? messages : null;
	}, "the Teams user's message in the portal room");
	await waitForGhosts(links.user.matrix, invite.roomId, teamsUsers.length);
	return { chat, roomId: invite.roomId };
}

// The newer link is the link of the chat although both accounts are in it: the internal user's first
// message goes through it since Teams refuses the older link's listing, which says that the older
// link does not read the chat, and the second asks the newer link alone, which shows that the bridge
// remembered it, before a test changes what it remembers.
async function rememberNewerLink(
	stack: Stack,
	links: TwoLinks,
	chat: CreatedChat,
	roomId: string
): Promise<void> {
	await waitForInboxPassToEnd(stack);
	await stack.simulator.scriptFaults('listMembers', [{ kind: 'refused' }]);
	await links.user.matrix.sendText(roomId, stack.logGuard.makeCanary());
	await waitForTeamsMessages(stack.simulator, chat.id, [links.newer.teamsUserId], 1);
	const readsBefore = (await fetchMemberReaders(stack, links, chat.id)).length;
	await links.user.matrix.sendText(roomId, stack.logGuard.makeCanary());
	await waitForTeamsMessages(stack.simulator, chat.id, accountsOf(links), 2);
	const readers = (await fetchMemberReaders(stack, links, chat.id)).slice(readsBefore);
	expect(readers).toEqual(['newer']);
}

// The links the bridge listed the chat's members through, in order, by their age: each is a link it
// asked whether its account is in the chat.
async function fetchMemberReaders(
	stack: Stack,
	links: TwoLinks,
	chatId: string
): Promise<string[]> {
	const reads = await stack.simulator.listAccountReads();
	return reads
		.filter((read) => read.operation === 'listMembers' && read.chatId === chatId)
		.map(({ accountId }) => nameLink(links, accountId));
}

function nameLink(links: TwoLinks, accountId: string | null): string {
	if (accountId === links.older.teamsUserId) return 'older';
	return accountId === links.newer.teamsUserId ? 'newer' : 'another';
}

// The link each message of the internal user in the Teams chat went through, in order.
async function listSenders(stack: Stack, links: TwoLinks, chatId: string): Promise<string[]> {
	const messages = await stack.simulator.listMessages(chatId);
	return messages.map(({ fromId }) => nameLink(links, fromId)).filter((name) => name !== 'another');
}

// The warnings the bridge logged while it handled the Matrix event, which is what Graph's refusal
// of a call is for the Graph client: the simulator logs none.
function findWarnings(stack: Stack, eventId: string): unknown[] {
	return parseLogLines(stack.bridge.process).filter(
		(line) => line['correlationId'] === eventId && line['level'] === 'warn'
	);
}

// The bridge's log line that ends the message without sending it.
function findNotSent(stack: Stack, eventId: string): unknown {
	return findLogLines(stack, 'eventId', eventId, 'message not sent')[0];
}

// The bridge bot's notice of a broken link, in whichever direct chat of the internal user it wrote.
async function waitForBrokenLinkNotice(stack: Stack, links: TwoLinks): Promise<TimelineMessage> {
	return waitForValue(async () => {
		for (const roomId of [links.older.roomId, links.newer.roomId]) {
			const messages = await links.user.matrix.fetchMessages(roomId, stack.botUserId);
			const notice = messages.find(({ body }) => LINK_BROKEN_NOTICE.test(body ?? ''));
			if (notice !== undefined) return notice;
		}
		return null;
	}, "the bridge bot's notice of the broken link");
}

// The bridge bot's notice in reply to the event, once it is in the room.
async function waitForNoticeTo(stack: Stack, links: TwoLinks, roomId: string, eventId: string) {
	const notices = await waitForValue(async () => {
		const posted = await waitForNotices(stack, links.newer, { roomId });
		const answers = posted.filter(({ inReplyTo }) => inReplyTo === eventId);
		return answers.length > 0 ? answers : null;
	}, 'the notice of the bridge bot in reply to the message');
	const [notice] = notices;
	if (notice === undefined) throw new Error('No notice answers the message');
	return notice;
}

// Once the Teams message holds as many reactions as expected.
async function waitForReactions(
	stack: Stack,
	chatId: string,
	messageId: string,
	expected: number
): Promise<void> {
	await waitUntil(async () => {
		const messages = await stack.simulator.listMessages(chatId);
		return messages.find(({ id }) => id === messageId)?.reactions.length === expected;
	}, `${expected} reaction(s) on the Teams message`);
}

// Once the Teams chat holds the user, or no longer does.
async function waitForTeamsMember(
	stack: Stack,
	chatId: string,
	userId: string,
	isMember: boolean
): Promise<void> {
	await waitUntil(
		async () =>
			(await stack.simulator.listChatsOf(userId)).some(({ id }) => id === chatId) === isMember,
		isMember ? 'the user in the Teams chat' : 'the user out of the Teams chat'
	);
}
