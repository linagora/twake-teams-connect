import { afterEach, describe, expect, it } from 'vitest';

import { FORMATS } from '../src/i18n/formats.js';
import {
	ADD_GROUP_GONE,
	makeAddedAnswer,
	makeWhichGroupAnswer,
	makeWrongNumberAnswer,
	UNKNOWN_COMMAND
} from './harness/add-answers.js';
import { openGroup, sendToBot, waitForBotAnswers, type OpenedGroup } from './harness/add-groups.js';
import { askBot, hideIssuedTokens } from './harness/linking.js';
import {
	ageAddQuestion,
	countAddQuestions,
	dumpDatabase,
	fetchPortalRoomOpenedAt,
	findAddressHolders,
	withRoomReviewsHeld
} from './harness/postgres.js';
import {
	addTeamsUser,
	changePowerLevels,
	findGhostId,
	linkGuestWithSubscription,
	waitForJoined,
	type TeamsUser
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import type { LinkedGuest } from './harness/subscriptions.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Twelve groups, each opened by a message the internal user joins, take a few seconds each.
const LONG_SCENE_TIMEOUT_MS = 180_000;

// The bridge bot's notice once it found a portal room encrypted.
const ROOM_ENCRYPTED =
	'Ce salon est désormais chiffré de bout en bout : la passerelle ne peut plus lire ses messages, et ne relaie plus cette discussion avec Microsoft Teams, dans un sens comme dans l’autre.';

// An internal user in groups opened in the order given, with a Teams user in each, and two people
// of the guest account's tenant to add, whom none of the groups holds.
interface Scene {
	readonly guest: LinkedGuest;
	readonly groups: readonly OpenedGroup[];
	readonly nora: TeamsUser;
	readonly paul: TeamsUser;
	readonly quentin: TeamsUser;
}

async function startScene(
	stack: Stack,
	internalUser: string,
	topics: readonly (string | null)[]
): Promise<Scene> {
	const guest = await linkGuestWithSubscription(stack, internalUser);
	const { partner } = stack.teams;
	const nora = await addTeamsUser(stack, 'Nora', partner);
	const paul = await addTeamsUser(stack, 'Paul', partner);
	const quentin = await addTeamsUser(stack, 'Quentin', partner);
	const groups: OpenedGroup[] = [];
	for (const topic of topics) groups.push(await openGroup(stack, guest, [nora], topic));
	return { guest, groups, nora, paul, quentin };
}

// The first two groups of a scene, the older first: the list shows the second first.
function takeTwo(scene: Scene): readonly [OpenedGroup, OpenedGroup] {
	const [first, second] = scene.groups;
	if (first === undefined || second === undefined) throw new Error('The scene has no two groups');
	return [first, second];
}

function takeThree(scene: Scene): readonly [OpenedGroup, OpenedGroup, OpenedGroup] {
	const [first, second, third] = scene.groups;
	if (first === undefined || second === undefined || third === undefined) {
		throw new Error('The scene has no three groups');
	}
	return [first, second, third];
}

// Whether Teams holds the person in the group's chat.
async function isInChat(stack: Stack, group: OpenedGroup, person: TeamsUser): Promise<boolean> {
	const chats = await stack.simulator.listChatsOf(person.id);
	return chats.some(({ id }) => id === group.chatId);
}

// Has a member given the power encrypt the group's room, and waits for the bridge to find it so: it
// relays the room no more, and says so in the room.
async function encryptRoom(stack: Stack, guest: LinkedGuest, group: OpenedGroup): Promise<void> {
	await changePowerLevels(stack, stack.botUserId, group.roomId, (levels) => ({
		...levels,
		users: { ...levels.users, [guest.user.matrix.userId]: 100 }
	}));
	await guest.user.matrix.sendState(group.roomId, 'm.room.encryption', {
		algorithm: 'm.megolm.v1.aes-sha2'
	});
	await waitForValue(
		async () =>
			(await guest.user.matrix.fetchNotices(group.roomId, stack.botUserId)).find(
				({ body }) => body === ROOM_ENCRYPTED
			) ?? null,
		"the bridge bot's notice that the room is encrypted"
	);
}

describe('the question the add command asks, and the number that answers it', () => {
	const stack = useStack({
		internalUsers: [
			'abel',
			'beth',
			'carl',
			'dora',
			'emil',
			'flora',
			'gina',
			'hugo',
			'ivo',
			'jade',
			'kai',
			'lena',
			'mona',
			'nils',
			'otto',
			'pam',
			'quin',
			'rita'
		]
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('asks which group when the internal user is in several, lists them by number, the room opened last first, adds nobody before the answer, and adds the person to the group the number names', async () => {
		const scene = await startScene(stack(), 'abel', ['Alpha', 'Beta']);
		const { guest, nora, paul } = scene;
		const [alpha, beta] = takeTwo(scene);

		const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(question).toBe(makeWhichGroupAnswer(paul.email, ['Beta', 'Alpha']));
		expect(await stack().simulator.listChatsOf(paul.id)).toEqual([]);
		const answer = await askBot(stack(), guest.user, guest.roomId, '2');
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
		expect(await isInChat(stack(), beta, paul)).toBe(false);
		const members = await waitForJoined(() => guest.user.matrix.fetchMembers(alpha.roomId), 4, [
			nora,
			paul
		]);
		expect(members.map(({ userId }) => userId)).toContain(findGhostId(members, paul));
		expect(await countAddQuestions(stack().databaseUrl, guest.roomId)).toBe(0);
		await waitUntil(
			async () => (await findAddressHolders(stack().databaseUrl, paul.email)).length === 0,
			'the address out of the add tables and the outbox'
		);
	});

	it('lists a group whose room is named after its Teams users by that name, which holds their display names, and keeps the name out of the database', async () => {
		const scene = await startScene(stack(), 'otto', [null, 'Beta']);
		const { guest, nora, paul } = scene;

		const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(question).toBe(makeWhichGroupAnswer(paul.email, ['Beta', nora.displayName]));
		expect(await dumpDatabase(stack().databaseUrl)).not.toContain(nora.displayName);
	});

	it(
		'lists more groups than the outbox reads the names of at once, each by its name, in the order of the rooms',
		async () => {
			const topics = Array.from({ length: 12 }, (_, index) => `Groupe ${String(index + 1)}`);
			const { guest, paul } = await startScene(stack(), 'pam', topics);

			const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

			expect(question).toBe(makeWhichGroupAnswer(paul.email, [...topics].reverse()));
		},
		LONG_SCENE_TIMEOUT_MS
	);

	it('keeps the name of a group on its line when the name of its room holds a line break, which would read as the next line of the list', async () => {
		const scene = await startScene(stack(), 'quin', ['Projet\n2. Autre', 'Beta']);
		const { guest, paul } = scene;

		const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(question).toBe(makeWhichGroupAnswer(paul.email, ['Beta', 'Projet 2. Autre']));
	});

	it('tells the groups that share a name apart by the day their room opened, and only them', async () => {
		const scene = await startScene(stack(), 'beth', ['Projet', 'Autre', 'Projet']);
		const { guest, paul } = scene;
		const [first, , third] = takeThree(scene);
		const day = async (group: OpenedGroup): Promise<string> =>
			FORMATS.fr.day(await fetchPortalRoomOpenedAt(stack().databaseUrl, group.roomId));

		const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(question).toBe(
			makeWhichGroupAnswer(paul.email, [
				`Projet (ouvert le ${await day(third)})`,
				'Autre',
				`Projet (ouvert le ${await day(first)})`
			])
		);
		const answer = await askBot(stack(), guest.user, guest.roomId, '1');
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Projet'));
		expect(await isInChat(stack(), third, paul)).toBe(true);
		expect(await isInChat(stack(), first, paul)).toBe(false);
	});

	it('asks again for a number that no group bears, 0, the one past the last and one too large to count included, and keeps the question for the number it reads right, with its leading zero', async () => {
		const scene = await startScene(stack(), 'carl', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		const zero = await askBot(stack(), guest.user, guest.roomId, '0');
		const past = await askBot(stack(), guest.user, guest.roomId, '3');
		const huge = await askBot(stack(), guest.user, guest.roomId, '99999999999999999999999');
		const answer = await askBot(stack(), guest.user, guest.roomId, '01');

		expect([zero, past, huge]).toEqual(Array.from({ length: 3 }, () => makeWrongNumberAnswer(2)));
		// 01 is the first group of the list, which is the room opened last.
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Beta'));
		expect(await isInChat(stack(), beta, paul)).toBe(true);
		expect(await isInChat(stack(), alpha, paul)).toBe(false);
	});

	it('reads as a number the digits alone, with spaces around them, and nothing else', async () => {
		const scene = await startScene(stack(), 'dora', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		const dotted = await askBot(stack(), guest.user, guest.roomId, '2.');
		const worded = await askBot(stack(), guest.user, guest.roomId, '2 please');
		const answer = await askBot(stack(), guest.user, guest.roomId, '  2 \n');

		expect([dotted, worded]).toEqual([UNKNOWN_COMMAND, UNKNOWN_COMMAND]);
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
	});

	it('answers a number with no question waiting as an unknown command, as one after the question was answered, and adds nobody by it', async () => {
		const scene = await startScene(stack(), 'emil', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		const alone = await askBot(stack(), guest.user, guest.roomId, '1');
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		await askBot(stack(), guest.user, guest.roomId, '1');

		const again = await askBot(stack(), guest.user, guest.roomId, '2');

		expect([alone, again]).toEqual([UNKNOWN_COMMAND, UNKNOWN_COMMAND]);
		expect(await isInChat(stack(), beta, paul)).toBe(true);
		expect(await isInChat(stack(), alpha, paul)).toBe(false);
	});

	it('ends the question with another command, so that the number that follows is an unknown command', async () => {
		const scene = await startScene(stack(), 'flora', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		await askBot(stack(), guest.user, guest.roomId, 'status');

		const answer = await askBot(stack(), guest.user, guest.roomId, '1');

		expect(answer).toBe(UNKNOWN_COMMAND);
		for (const group of scene.groups) expect(await isInChat(stack(), group, paul)).toBe(false);
		await waitUntil(
			async () =>
				(await countAddQuestions(stack().databaseUrl, guest.roomId)) === 0 &&
				(await findAddressHolders(stack().databaseUrl, paul.email)).length === 0,
			'the question and its address out of the database'
		);
	});

	it('leaves the question as it is for a text that is no command and no number', async () => {
		const scene = await startScene(stack(), 'gina', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		const text = await askBot(stack(), guest.user, guest.roomId, 'Bonjour');
		const answer = await askBot(stack(), guest.user, guest.roomId, '1');

		expect(text).toBe(UNKNOWN_COMMAND);
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Beta'));
		expect(await isInChat(stack(), beta, paul)).toBe(true);
	});

	it('ends the question with the next add, whose question the number then answers', async () => {
		const scene = await startScene(stack(), 'hugo', ['Alpha', 'Beta']);
		const { guest, paul, quentin } = scene;
		const [alpha, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		const second = await askBot(stack(), guest.user, guest.roomId, `add ${quentin.email}`);

		const answer = await askBot(stack(), guest.user, guest.roomId, '1');

		expect(second).toBe(makeWhichGroupAnswer(quentin.email, ['Beta', 'Alpha']));
		expect(answer).toBe(makeAddedAnswer(quentin.email, 'Beta'));
		expect(await isInChat(stack(), beta, quentin)).toBe(true);
		for (const group of [alpha, beta]) expect(await isInChat(stack(), group, paul)).toBe(false);
		expect(await isInChat(stack(), alpha, quentin)).toBe(false);
	});

	it('keeps the last question when two adds wait for the worker together, so that the number answers the one asked last', async () => {
		const scene = await startScene(stack(), 'rita', ['Alpha', 'Beta']);
		const { guest, paul, quentin } = scene;
		const [alpha, beta] = takeTwo(scene);
		// No worker takes a pass while both commands are typed: each request waits for its turn.
		const before = await withRoomReviewsHeld(stack().databaseUrl, async () => {
			const answersBefore = await sendToBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
			await guest.user.matrix.sendText(guest.roomId, `add ${quentin.email}`);
			return answersBefore;
		});
		const questions = await waitForBotAnswers(stack(), guest.user, guest.roomId, before, 2);

		const answer = await askBot(stack(), guest.user, guest.roomId, '1');

		expect(questions).toEqual([
			makeWhichGroupAnswer(paul.email, ['Beta', 'Alpha']),
			makeWhichGroupAnswer(quentin.email, ['Beta', 'Alpha'])
		]);
		expect(answer).toBe(makeAddedAnswer(quentin.email, 'Beta'));
		expect(await isInChat(stack(), beta, quentin)).toBe(true);
		for (const group of [alpha, beta]) expect(await isInChat(stack(), group, paul)).toBe(false);
	});

	it('ends the question after fifteen minutes, so that a number is an unknown command and nothing of the question stays in the database, where it still answers at fourteen', async () => {
		const scene = await startScene(stack(), 'ivo', ['Alpha', 'Beta']);
		const { guest, paul, quentin } = scene;
		const [alpha, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		await ageAddQuestion(stack().databaseUrl, guest.roomId, 14);

		const inTime = await askBot(stack(), guest.user, guest.roomId, '1');
		await askBot(stack(), guest.user, guest.roomId, `add ${quentin.email}`);
		// While no worker takes a pass, the expired question stays in the database: the age alone, which
		// the command reads, refuses the number, and the worker deletes the row once it runs again.
		const late = await withRoomReviewsHeld(stack().databaseUrl, async () => {
			await ageAddQuestion(stack().databaseUrl, guest.roomId, 16);
			const answer = await askBot(stack(), guest.user, guest.roomId, '2');
			expect(await countAddQuestions(stack().databaseUrl, guest.roomId)).toBe(1);
			return answer;
		});

		expect(inTime).toBe(makeAddedAnswer(paul.email, 'Beta'));
		expect(late).toBe(UNKNOWN_COMMAND);
		expect(await isInChat(stack(), beta, paul)).toBe(true);
		for (const group of [alpha, beta]) expect(await isInChat(stack(), group, quentin)).toBe(false);
		await waitUntil(
			async () =>
				(await countAddQuestions(stack().databaseUrl, guest.roomId)) === 0 &&
				(await findAddressHolders(stack().databaseUrl, quentin.email)).length === 0,
			'the expired question and its address out of the database'
		);
	});

	it('keeps what a number means when a room opens between the question and the answer: it names the group that was shown', async () => {
		const scene = await startScene(stack(), 'jade', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		const question = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		// A third group opens: the list would now be Gamma, Beta, Alpha, where the second is Beta.
		const rose = await addTeamsUser(stack(), 'Rose', stack().teams.partner);
		const gamma = await openGroup(stack(), guest, [rose], 'Gamma');

		const answer = await askBot(stack(), guest.user, guest.roomId, '2');

		expect(question).toBe(makeWhichGroupAnswer(paul.email, ['Beta', 'Alpha']));
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
		expect(await isInChat(stack(), beta, paul)).toBe(false);
		expect(await isInChat(stack(), gamma, paul)).toBe(false);
	});

	it('answers that the group is gone, and keeps the question for another number, when the room of the group closed between the question and the answer', async () => {
		const scene = await startScene(stack(), 'kai', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);
		await encryptRoom(stack(), guest, beta);

		const gone = await askBot(stack(), guest.user, guest.roomId, '1');
		const answer = await askBot(stack(), guest.user, guest.roomId, '2');

		expect(gone).toBe(ADD_GROUP_GONE);
		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), beta, paul)).toBe(false);
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
	});

	it('leaves out of the groups one whose room is encrypted: the internal user is in one group, and the person is added to it with no question', async () => {
		const scene = await startScene(stack(), 'lena', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		await encryptRoom(stack(), guest, beta);

		const answer = await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
		expect(await isInChat(stack(), beta, paul)).toBe(false);
	});

	it('keeps the question across a restart of the bridge, so that the number that follows still names the group that was shown', async () => {
		const scene = await startScene(stack(), 'mona', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [alpha, beta] = takeTwo(scene);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain();
		const answer = await askBot(stack(), guest.user, guest.roomId, '2');

		expect(answer).toBe(makeAddedAnswer(paul.email, 'Alpha'));
		expect(await isInChat(stack(), alpha, paul)).toBe(true);
		expect(await isInChat(stack(), beta, paul)).toBe(false);
	});

	it('answers a number in the direct chat where the question was asked alone: in another direct chat of the same internal user it is an unknown command', async () => {
		const scene = await startScene(stack(), 'nils', ['Alpha', 'Beta']);
		const { guest, paul } = scene;
		const [, beta] = takeTwo(scene);
		const other = await stack().openDirectChat(guest.user.matrix);
		await askBot(stack(), guest.user, guest.roomId, `add ${paul.email}`);

		const elsewhere = await askBot(stack(), guest.user, other, '1');
		const here = await askBot(stack(), guest.user, guest.roomId, '1');

		expect(elsewhere).toBe(UNKNOWN_COMMAND);
		expect(here).toBe(makeAddedAnswer(paul.email, 'Beta'));
		expect(await isInChat(stack(), beta, paul)).toBe(true);
	});
});
