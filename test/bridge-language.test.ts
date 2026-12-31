import { afterEach, describe, expect, it } from 'vitest';

import { UNKNOWN_COMMAND_ANSWERS } from './harness/languages.js';
import { hideIssuedTokens } from './harness/linking.js';
import type { TestMatrixUser } from './harness/matrix-user.js';
import {
	addTeamsUser,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat
} from './harness/portal-rooms.js';
import { useStack, type Stack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

// What the bridge bot says in a bridge whose language is German (#352): the language is the
// bridge's own, a setting its admin chooses, French unless they say otherwise.
const HELP_IN_GERMAN = [
	'Befehle der Teams-Bridge:',
	'• link: sendet Ihnen Ihre Anmelde-URLs für jeden Mandanten ohne aktive Verknüpfung',
	'• unlink [<Mandant>]: entfernt Ihre Verknüpfung mit diesem Mandanten oder alle Ihre Verknüpfungen',
	'• status: zeigt den Zustand Ihrer Verknüpfungen, Mandant für Mandant',
	'• chat <E-Mail> [<E-Mail> ...]: öffnet einen Microsoft-Teams-Chat mit diesen Personen',
	'• add <E-Mail>: fügt diese Person einer Ihrer mit Microsoft Teams verbundenen Gruppen hinzu',
	'• reopen: öffnet die Chats Ihres lizenzierten Kontos über Ihre Gastkonten wieder',
	'• help: zeigt diese Hilfe an'
].join('\n');
const TOPIC_IN_GERMAN =
	'Mit einem Microsoft-Teams-Chat verbunden. Dieser Raum ist nicht Ende-zu-Ende-verschlüsselt: Ihre Nachrichten verlassen Twake Chat in Richtung Teams.';

describe('a bridge whose language is German', () => {
	const stack = useStack({
		internalUsers: ['greta', 'gerda'],
		env: { BRIDGE_LANGUAGE: 'de' }
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('answers the help command and an unknown command in German, and keeps the names of its commands', async () => {
		const hans = await stack().registerUser('hans');
		const roomId = await stack().openDirectChat(hans);

		await hans.sendText(roomId, 'help');
		await hans.sendText(roomId, 'hilfe');

		expect(await waitForAnswers(stack(), hans, roomId, 2)).toEqual([
			HELP_IN_GERMAN,
			UNKNOWN_COMMAND_ANSWERS.de
		]);
	});

	it('opens the portal room of a 1:1 under a topic in German', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'greta', 'Heinz');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Hallo</p>');

		const { roomId } = await joinPortalRoom(guest);

		expect(await guest.user.matrix.fetchState(roomId, 'm.room.topic')).toMatchObject({
			topic: TOPIC_IN_GERMAN
		});
	});

	it('opens the portal room of a group chat under a topic in German', async () => {
		const gerda = await linkGuestWithSubscription(stack(), 'gerda');
		const nora = await addTeamsUser(stack(), 'Nora');
		const omar = await addTeamsUser(stack(), 'Omar');
		const chat = await stack().simulator.createChat(
			'group',
			[nora.id, omar.id, gerda.teamsUserId],
			'Projekt'
		);
		await stack().simulator.postMessage(chat.id, nora.id, '<p>Hallo zusammen</p>');

		const { roomId } = await joinPortalRoom(gerda);

		expect(await gerda.user.matrix.fetchState(roomId, 'm.room.topic')).toMatchObject({
			topic: TOPIC_IN_GERMAN
		});
	});
});

// The bridge bot's messages in the room, once it wrote that many.
async function waitForAnswers(
	stack: Stack,
	user: TestMatrixUser,
	roomId: string,
	count: number
): Promise<string[]> {
	return waitForValue(
		async () => {
			const messages = await user.fetchMessages(roomId, stack.botUserId);
			return messages.length >= count ? messages.map(({ body }) => body ?? '') : null;
		},
		`the bridge bot's ${String(count)} answers`
	);
}
