import { afterEach, describe, expect, it } from 'vitest';

import { askBot, fetchBotAnswers, hideIssuedTokens, waitForBotMessage } from './harness/linking.js';
import { waitForRoomLogLine } from './harness/log-lines.js';
import { FRENCH_OPENING_NOTICE } from './harness/matrix-user.js';
import {
	addTeamsUser,
	waitForContents,
	waitForRoomMessages,
	waitForTeamsCopy,
	type JoinedRoom,
	type TeamsUser
} from './harness/portal-rooms.js';
import { ageReopenOffer } from './harness/postgres.js';
import {
	FIRST_MESSAGE,
	LAST_MESSAGE,
	makeNotOpened,
	makeNotTold,
	makeNothingToReopen,
	makeOffer,
	makeReopened,
	makeRunning,
	makeStarted,
	makeWrongNumber,
	NOTHING_TO_REOPEN,
	REOPEN_USAGE
} from './harness/reopen-answers.js';
import { useStack, type Stack } from './harness/stack.js';
import { linkBothAccounts, waitForSubscription, type TwoLinks } from './harness/subscriptions.js';
import { waitForValue } from './harness/wait.js';

// The end of a request: the chats that go on, or those that do not.
const REQUEST_ENDED = /^(?:Une discussion continue|\d+ discussions continuent|Aucune discussion)/;

// A 1:1 of the internal user's licensed account, whose Teams user's message opened its portal room.
interface OldChat {
	readonly chatId: string;
	readonly room: JoinedRoom;
	readonly partner: TeamsUser;
	// As the bridge bot names it in a list: the person's name, and their tenant's.
	readonly name: string;
}

// An internal user with both accounts linked, and a 1:1 of the licensed one with each new Teams user
// of the names given, in the partner tenant, or in the home tenant for the last ones.
interface Scene {
	readonly links: TwoLinks;
	readonly chats: readonly OldChat[];
}

async function startScene(
	stack: Stack,
	name: string,
	partners: readonly string[],
	colleagues: readonly string[] = []
): Promise<Scene> {
	const links = await linkBothAccounts(stack, await stack.registerInternalUser(name));
	const { home, partner } = stack.teams;
	const people = [
		...partners.map((person) => ({ person, tenant: partner })),
		...colleagues.map((person) => ({ person, tenant: home }))
	];
	const chats: OldChat[] = [];
	for (const { person, tenant } of people) {
		const teamsUser = await addTeamsUser(stack, person, tenant);
		const { id } = await stack.simulator.createChat('oneOnOne', [
			teamsUser.id,
			links.licensed.teamsUserId
		]);
		await stack.simulator.postMessage(id, teamsUser.id, '<p>Avant</p>');
		const room = await joinRoomOtherThan(
			links,
			chats.map((chat) => chat.room.roomId)
		);
		await waitForContents(links.licensed, room, 1);
		chats.push({
			chatId: id,
			room,
			partner: teamsUser,
			name: `${teamsUser.displayName} (${tenant.name})`
		});
	}
	return { links, chats };
}

function takeChat({ chats: [chat] }: Scene): OldChat {
	if (chat === undefined) throw new Error('The scene has no chat');
	return chat;
}

function takeTwo({ chats: [first, second] }: Scene): readonly [OldChat, OldChat] {
	if (first === undefined || second === undefined) throw new Error('The scene has no two chats');
	return [first, second];
}

// The portal room the internal user is in, or invited to, other than those given.
async function joinRoomOtherThan(
	links: TwoLinks,
	roomIds: readonly string[],
	ghostUserId: string | null = null
): Promise<JoinedRoom> {
	const { matrix } = links.guest.user;
	const invite = await waitForValue(
		async () =>
			(await matrix.fetchInvites()).find(
				({ roomId, inviter }) =>
					!roomIds.includes(roomId) && (ghostUserId === null || inviter === ghostUserId)
			) ?? null,
		'another portal room'
	);
	await matrix.joinRoom(invite.roomId);
	return { roomId: invite.roomId, ghostUserId: invite.inviter };
}

// The 1:1 of the guest account with the chat's Teams user, and its portal room.
async function findNewChat(
	stack: Stack,
	links: TwoLinks,
	{ partner, room, chatId }: OldChat
): Promise<{ readonly chatId: string; readonly room: JoinedRoom }> {
	const newRoom = await joinRoomOtherThan(links, [room.roomId], room.ghostUserId);
	const others = (await stack.simulator.listChatsOf(partner.id)).filter(({ id }) => id !== chatId);
	const [newChat] = others;
	if (newChat === undefined || others.length > 1) {
		throw new Error(`${String(others.length)} new chats of the Teams user`);
	}
	expect([...newChat.memberIds].sort()).toEqual([links.guest.teamsUserId, partner.id].sort());
	return { chatId: newChat.id, room: newRoom };
}

// The messages of a Teams chat in their order, once there are as many as expected: each by its
// writer's Teams id, with its content.
async function waitForTeamsContents(
	stack: Stack,
	chatId: string,
	expected: number
): Promise<(string | null)[][]> {
	return waitForValue(
		async () => {
			const messages = (await stack.simulator.listMessages(chatId)).filter(
				({ isSystemEvent }) => !isSystemEvent
			);
			return messages.length >= expected
				? messages.map(({ fromId, body }) => [fromId, body.content])
				: null;
		},
		`${String(expected)} message(s) in the Teams chat`
	);
}

async function countChatsOf(stack: Stack, { partner }: OldChat): Promise<number> {
	return (await stack.simulator.listChatsOf(partner.id)).length;
}

async function ask(stack: Stack, { links }: Scene, text: string): Promise<string> {
	return askBot(stack, links.guest.user, links.guest.roomId, text);
}

// The bridge bot's answer once none of the request's chats waits, the `nth` such answer of the chat.
async function waitForEnding(stack: Stack, { links }: Scene, nth = 1): Promise<string> {
	const { user, roomId } = links.guest;
	const { body } = await waitForBotMessage(stack, user, roomId, REQUEST_ENDED, nth);
	return body ?? '';
}

describe('the reopen command', () => {
	const stack = useStack({
		internalUsers: ['ada', 'bea', 'cleo', 'dora', 'elsa', 'fanny', 'gina', 'hana', 'ida', 'jill']
	});
	afterEach(async () => {
		await stack().simulator.clearFaults();
		await hideIssuedTokens(stack());
	});

	it('offers the 1:1s that a guest account reaches, with the two messages, sends nothing before the answer, then opens each through the guest account, writes there first, and last in the old chat', async () => {
		const scene = await startScene(stack(), 'ada', ['Pia', 'Paul'], ['Hugo']);
		const { links, chats } = scene;
		const [pia, paul] = takeTwo(scene);
		const lost = chats.slice(2).map(({ name }) => name);
		const { matrix } = links.guest.user;

		const offer = await ask(stack(), scene, 'reopen');
		const chatsBefore = [await countChatsOf(stack(), pia), await countChatsOf(stack(), paul)];
		const messagesBefore = await waitForTeamsContents(stack(), pia.chatId, 1);
		const started = await ask(stack(), scene, 'reopen yes');
		const ending = await waitForEnding(stack(), scene);

		expect(offer).toBe(makeOffer({ chats: [pia.name, paul.name], lost }));
		expect(chatsBefore).toEqual([1, 1]);
		expect(messagesBefore).toEqual([[pia.partner.id, '<p>Avant</p>']]);
		expect(started).toBe(makeStarted(2));
		expect(ending).toBe(makeReopened(2));
		for (const old of [pia, paul]) {
			const opened = await findNewChat(stack(), links, old);
			expect(await waitForTeamsContents(stack(), opened.chatId, 1)).toEqual([
				[links.guest.teamsUserId, FIRST_MESSAGE]
			]);
			expect(await waitForTeamsContents(stack(), old.chatId, 2)).toEqual([
				[old.partner.id, '<p>Avant</p>'],
				[links.licensed.teamsUserId, LAST_MESSAGE]
			]);
			// What the person reads in Twake Chat: their messages, in their own name.
			const inNewRoom = await waitForRoomMessages(links.guest, opened.room.roomId, 2);
			expect(inNewRoom.map(({ sender, body }) => [sender, body])).toEqual([
				[stack().botUserId, FRENCH_OPENING_NOTICE],
				[matrix.userId, FIRST_MESSAGE]
			]);
			const inOldRoom = await waitForRoomMessages(links.licensed, old.room.roomId, 4);
			expect(inOldRoom.map(({ sender }) => sender)).toEqual([
				stack().botUserId,
				old.room.ghostUserId,
				stack().botUserId,
				matrix.userId
			]);
			expect(inOldRoom.at(-1)?.body).toBe(LAST_MESSAGE);
			// The chat goes on both ways through the guest account.
			await stack().simulator.postMessage(opened.chatId, old.partner.id, '<p>Bien reçu</p>');
			await waitForContents(links.guest, opened.room, 1);
			const written = await matrix.sendText(opened.room.roomId, 'Merci');
			await waitForTeamsCopy(stack(), opened.chatId, links.guest, written);
		}
		expect(await ask(stack(), scene, 'reopen')).toBe(makeNothingToReopen(lost));
	});

	it('reopens the chats that the numbers pick, with the words of the person, whose text its database never holds, and offers the others again', async () => {
		const scene = await startScene(stack(), 'bea', ['Rita', 'Rose']);
		const { links } = scene;
		const [rita, rose] = takeTwo(scene);
		const newWords = `Salut ${stack().logGuard.makeCanary()}, je suis passée par ici`;
		const oldWords = `Je déménage ${stack().logGuard.makeCanary()}`;
		const chats = [rita.name, rose.name];

		await ask(stack(), scene, 'reopen');
		const withNewWords = await ask(stack(), scene, `reopen new ${newWords}`);
		const withBoth = await ask(stack(), scene, `Reopen OLD  ${oldWords}`);
		const wrong = await ask(stack(), scene, 'reopen 1 3');
		const unreadable = await ask(stack(), scene, 'reopen maybe');
		const started = await ask(stack(), scene, 'reopen 2');
		const ending = await waitForEnding(stack(), scene);

		expect(withNewWords).toBe(makeOffer({ chats, firstMessage: newWords }));
		expect(withBoth).toBe(makeOffer({ chats, firstMessage: newWords, lastMessage: oldWords }));
		expect(wrong).toBe(makeWrongNumber(2));
		expect(unreadable).toBe(REOPEN_USAGE);
		expect(started).toBe(makeStarted(1));
		expect(ending).toBe(makeReopened(1));
		const opened = await findNewChat(stack(), links, rose);
		expect(await waitForTeamsContents(stack(), opened.chatId, 1)).toEqual([
			[links.guest.teamsUserId, newWords]
		]);
		expect((await waitForTeamsContents(stack(), rose.chatId, 2)).at(-1)).toEqual([
			links.licensed.teamsUserId,
			oldWords
		]);
		expect(await countChatsOf(stack(), rita)).toBe(1);
		expect(await ask(stack(), scene, 'reopen')).toBe(makeOffer({ chats: [rita.name] }));
	});

	it('reopens the chats of an account whose licence is gone, and writes nothing in the old ones', async () => {
		const scene = await startScene(stack(), 'cleo', ['Sam']);
		const { links } = scene;
		const sam = takeChat(scene);
		const { id: subscriptionId } = await waitForSubscription(stack(), links.licensed.teamsUserId);
		await stack().simulator.setTeamsLicence(links.licensed.teamsUserId, false);
		await stack().simulator.sendLifecycleEvent(subscriptionId, 'reauthorizationRequired');
		const { user, roomId } = links.licensed;
		const broken = await waitForBotMessage(stack(), user, roomId, /est rompue/);

		const offer = await ask(stack(), scene, 'reopen');
		await ask(stack(), scene, 'reopen yes');
		const ending = await waitForEnding(stack(), scene);

		expect(broken.body).toContain('envoyez reopen');
		expect(offer).toBe(makeOffer({ chats: [sam.name], lastMessage: null }));
		expect(ending).toBe(makeReopened(1));
		const opened = await findNewChat(stack(), links, sam);
		expect(await waitForTeamsContents(stack(), opened.chatId, 1)).toEqual([
			[links.guest.teamsUserId, FIRST_MESSAGE]
		]);
		expect(await waitForTeamsContents(stack(), sam.chatId, 1)).toEqual([
			[sam.partner.id, '<p>Avant</p>']
		]);
	});

	it('goes on after a restart where it stood, and writes each message once', async () => {
		const scene = await startScene(stack(), 'dora', ['Tess', 'Theo']);
		const { links } = scene;
		const chats = takeTwo(scene);
		await stack().simulator.scriptFaults('createChat', [
			{ kind: 'rate_limited', retryAfterSeconds: 3 }
		]);
		await ask(stack(), scene, 'reopen');
		await ask(stack(), scene, 'reopen yes');
		await waitForRoomLogLine(stack(), chats[0].room.roomId, 'chat reopening postponed');

		const running = await ask(stack(), scene, 'reopen yes');
		await hideIssuedTokens(stack());
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain();
		const ending = await waitForEnding(stack(), scene);

		expect([makeRunning(1), makeRunning(2)]).toContain(running);
		expect(ending).toBe(makeReopened(2));
		for (const old of chats) {
			const opened = await findNewChat(stack(), links, old);
			await waitForTeamsContents(stack(), old.chatId, 2);
			expect(await waitForTeamsContents(stack(), opened.chatId, 1)).toHaveLength(1);
			expect(await waitForTeamsContents(stack(), old.chatId, 2)).toHaveLength(2);
		}
	});

	it('names a chat that Teams refuses to open, writes nothing in the old one, and reopens the others', async () => {
		const scene = await startScene(stack(), 'elsa', ['Uma', 'Ulla']);
		const { links } = scene;
		const [uma, ulla] = takeTwo(scene);
		await stack().simulator.scriptFaults('createChat', [{ kind: 'forbidden' }]);

		await ask(stack(), scene, 'reopen');
		await ask(stack(), scene, 'reopen yes');
		const ending = await waitForEnding(stack(), scene);

		expect(ending).toBe([makeReopened(1), makeNotOpened([uma.name])].join('\n'));
		await findNewChat(stack(), links, ulla);
		expect(await countChatsOf(stack(), uma)).toBe(1);
		expect(await waitForTeamsContents(stack(), uma.chatId, 1)).toHaveLength(1);
		expect(await ask(stack(), scene, 'reopen')).toBe(makeOffer({ chats: [uma.name] }));
	});

	it('tells that the first message did not reach Teams, and writes nothing in the old chat', async () => {
		const scene = await startScene(stack(), 'fanny', ['Vera']);
		const { links } = scene;
		const vera = takeChat(scene);
		await stack().simulator.scriptFaults('sendMessage', [{ kind: 'forbidden' }]);

		await ask(stack(), scene, 'reopen');
		await ask(stack(), scene, 'reopen yes');
		const { user, roomId } = links.guest;
		const { body } = await waitForBotMessage(stack(), user, roomId, /^Rouvertes, mais/);

		expect(body).toBe(makeNotTold([vera.name]));
		const opened = await findNewChat(stack(), links, vera);
		expect(await waitForTeamsContents(stack(), opened.chatId, 0)).toEqual([]);
		expect(await waitForTeamsContents(stack(), vera.chatId, 1)).toHaveLength(1);
	});

	it('leaves out a chat that the guest account has already, and names in the answer the one that no guest account reaches', async () => {
		const scene = await startScene(stack(), 'gina', ['Wim'], ['Walt']);
		const { links } = scene;
		const [wim, walt] = takeTwo(scene);
		const newChat = await stack().simulator.createChat('oneOnOne', [
			wim.partner.id,
			links.guest.teamsUserId
		]);
		await stack().simulator.postMessage(newChat.id, wim.partner.id, '<p>Par ici</p>');
		const newRoom = await joinRoomOtherThan(
			links,
			scene.chats.map(({ room }) => room.roomId)
		);
		await waitForContents(links.guest, newRoom, 1);

		const answers = [
			await ask(stack(), scene, 'reopen'),
			await ask(stack(), scene, 'reopen yes'),
			await ask(stack(), scene, 'reopen 1')
		];

		expect(answers).toEqual(Array.from({ length: 3 }, () => makeNothingToReopen([walt.name])));
		expect(await countChatsOf(stack(), wim)).toBe(2);
		expect(await countChatsOf(stack(), walt)).toBe(1);
	});

	it('offers again, and sends nothing, when the answer comes after fifteen minutes, or with no offer', async () => {
		const scene = await startScene(stack(), 'hana', ['Xena']);
		const { roomId } = scene.links.guest;
		const xena = takeChat(scene);
		const offer = makeOffer({ chats: [xena.name] });

		const withoutOffer = await ask(stack(), scene, 'reopen yes');
		await ageReopenOffer(stack().databaseUrl, roomId, 16);
		const late = await ask(stack(), scene, 'reopen 1');
		await ageReopenOffer(stack().databaseUrl, roomId, 14);
		const inTime = await ask(stack(), scene, 'reopen 1');
		const ending = await waitForEnding(stack(), scene);

		expect(withoutOffer).toBe(offer);
		expect(late).toBe(offer);
		expect(inTime).toBe(makeStarted(1));
		expect(ending).toBe(makeReopened(1));
	});

	it('writes the message of an offer that the person deleted nowhere, and names its chat as not reopened', async () => {
		const scene = await startScene(stack(), 'ida', ['Yves']);
		const { user, roomId } = scene.links.guest;
		const yves = takeChat(scene);
		await ask(stack(), scene, 'reopen');
		const before = (await fetchBotAnswers(stack(), user, roomId)).length;
		const eventId = await user.matrix.sendText(roomId, 'reopen new À effacer');
		await waitForValue(
			async () => (await fetchBotAnswers(stack(), user, roomId)).length > before || null,
			'the offer with the own words'
		);
		await user.matrix.redact(roomId, eventId);

		await ask(stack(), scene, 'reopen yes');
		const ending = await waitForEnding(stack(), scene);

		expect(ending).toBe(
			['Aucune discussion n’a été rouverte.', makeNotOpened([yves.name])].join('\n')
		);
		expect(await countChatsOf(stack(), yves)).toBe(1);
	});

	it('answers an internal user with no 1:1 to reopen, or with no link, without an offer', async () => {
		const jill = await stack().registerInternalUser('jill');
		const roomId = await stack().openDirectChat(jill.matrix);
		const withoutLink = await askBot(stack(), jill, roomId, 'reopen');
		const scene: Scene = { links: await linkBothAccounts(stack(), jill), chats: [] };

		expect(withoutLink).toMatch(/^Vous n’avez aucune liaison/);
		expect(await ask(stack(), scene, 'reopen')).toBe(NOTHING_TO_REOPEN);
	});
});
