import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { hideIssuedTokens } from './harness/linking.js';
import { waitForLogLine } from './harness/log-lines.js';
import {
	joinPortalRoom,
	startChat,
	startGroup,
	waitForContents,
	waitForNotices,
	waitForTeamsCopy,
	type JoinedRoom,
	type StartedChat
} from './harness/portal-rooms.js';
import { useStack } from './harness/stack.js';
import { waitForValue } from './harness/wait.js';

const UNSTABLE = 'org.matrix.msc3381.poll';
const EDIT_NOT_SENT =
	'Votre modification n’a pas été transmise à Teams : vos interlocuteurs Teams voient ce message tel que vous l’avez envoyé.';
const MESSAGE_NOT_SENT =
	'Ce message n’a pas été envoyé dans Teams : la passerelle n’y transmet pas ce type de message.';
const HOW_TO_ANSWER = 'Pour répondre, écrivez votre choix ici.';

// A poll's start as Twake Chat's web client and its mobile app send it, under the unstable type of
// MSC3381.
function makePoll(question: string, answers: readonly string[]): object {
	return {
		[`${UNSTABLE}.start`]: {
			question: { 'org.matrix.msc1767.text': question, body: question, msgtype: 'm.text' },
			kind: `${UNSTABLE}.disclosed`,
			max_selections: 1,
			answers: answers.map((text, index) => ({
				id: `answer-${String(index)}`,
				'org.matrix.msc1767.text': text
			}))
		},
		'org.matrix.msc1767.text': [question, ...answers].join('\n')
	};
}

// The same poll under the stable type.
function makeStablePoll(question: string, answers: readonly string[]): object {
	const makeText = (body: string): object => ({
		'm.text': [{ mimetype: 'text/html', body: `<b>${body}</b>` }, { body }]
	});
	return {
		'm.poll': {
			question: makeText(question),
			kind: 'm.disclosed',
			max_selections: 1,
			answers: answers.map((text, index) => ({
				'm.id': `answer-${String(index)}`,
				...makeText(text)
			}))
		},
		'm.text': [{ body: [question, ...answers].join('\n') }]
	};
}

// What the poll reads as in Teams.
function makePollText(question: string, answers: readonly string[]): string {
	return [
		`Sondage : ${question}`,
		...answers.map((answer, index) => `${String(index + 1)}. ${answer}`),
		HOW_TO_ANSWER
	].join('\n');
}

describe('a poll an internal user makes in Twake Chat', () => {
	const stack = useStack({ internalUsers: ['ada', 'bob', 'cam', 'dan', 'eli'] });
	beforeAll(async () => {
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked;
	// a consent a test left behind befalls no later test.
	afterEach(async () => {
		await hideIssuedTokens(stack());
		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
	});

	it('reaches a 1:1 and a group as a text, its question and its numbered answers, and says how to answer, whichever type its client gives it', async () => {
		const { started, room } = await startRoom('ada', 'Rosa');
		const { guest, teamsUser, chat } = started;
		const group = await startGroup(stack(), 'bob');
		const question = `Quel jour ? ${stack().logGuard.makeCanary()}`;
		const poll = await guest.user.matrix.sendEvent(
			room.roomId,
			`${UNSTABLE}.start`,
			makePoll(question, ['Lundi', 'Mardi\n  matin', 'Mercredi <midi>'])
		);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, poll);
		const stable = await group.guest.user.matrix.sendEvent(
			group.roomId,
			'm.poll.start',
			makeStablePoll('Où ?', ['Ici', 'Là-bas'])
		);
		const sentToGroup = await waitForTeamsCopy(stack(), group.chat.id, group.guest, stable);

		expect(await fetchBody(chat.id, sent)).toBe(
			makePollText(question, ['Lundi', 'Mardi matin', 'Mercredi <midi>'])
		);
		expect(await fetchBody(group.chat.id, sentToGroup)).toBe(
			makePollText('Où ?', ['Ici', 'Là-bas'])
		);

		// Its answers come as messages, and a reaction to it lands on the poll.
		await stack().simulator.addReaction(chat.id, sent, teamsUser.id, '👍');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>2</p>');
		const [, answer] = await waitForContents(guest, room, 2);
		expect(answer?.content['body']).toBe('2');
		expect(await waitForReaction(started, room, poll)).toBe('👍');
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
		expect(stack().logGuard.findViolations(stack().bridge.process)).toEqual([]);
	});

	it('keeps its votes and its end in Twake Chat, without a notice of either', async () => {
		const { started, room } = await startRoom('cam', 'Sia');
		const { guest, chat } = started;
		const poll = await guest.user.matrix.sendEvent(
			room.roomId,
			`${UNSTABLE}.start`,
			makePoll('On y va ?', ['Oui', 'Non'])
		);
		await waitForTeamsCopy(stack(), chat.id, guest, poll);
		const relation = { rel_type: 'm.reference', event_id: poll };

		await guest.user.matrix.sendEvent(room.roomId, `${UNSTABLE}.response`, {
			'm.relates_to': relation,
			[`${UNSTABLE}.response`]: { answers: ['answer-0'] }
		});
		await guest.user.matrix.sendEvent(room.roomId, `${UNSTABLE}.end`, {
			'm.relates_to': relation,
			[`${UNSTABLE}.end`]: {},
			'org.matrix.msc1767.text': 'Sondage terminé'
		});
		// The bridge handles a room's events in order: once this message is in Teams, the vote and the
		// end before it were left where they are.
		const after = await guest.user.matrix.sendText(room.roomId, 'Après le sondage');
		await waitForTeamsCopy(stack(), chat.id, guest, after);

		expect(await listBodiesOf(started)).toEqual([
			makePollText('On y va ?', ['Oui', 'Non']),
			'Après le sondage'
		]);
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);
	});

	it('changes in Teams with its question and its answers, goes away with it, and tells its author of a change that the tenant does not let the bridge make', async () => {
		const { started, room } = await startRoom('dan', 'Wes');
		const { guest, chat } = started;
		const poll = await guest.user.matrix.sendEvent(
			room.roomId,
			`${UNSTABLE}.start`,
			makePoll('Quel jour ?', ['Lundi', 'Mardi'])
		);
		const sent = await waitForTeamsCopy(stack(), chat.id, guest, poll);
		const edit = async (question: string, answers: readonly string[]): Promise<void> => {
			const content = makePoll(question, answers);
			await guest.user.matrix.sendEvent(room.roomId, `${UNSTABLE}.start`, {
				...content,
				'm.new_content': content,
				'm.relates_to': { rel_type: 'm.replace', event_id: poll }
			});
		};

		await edit('Quel soir ?', ['Lundi', 'Jeudi', 'Samedi']);
		// An edit writes the text as a paragraph, as that of any message does.
		const text = makePollText('Quel soir ?', ['Lundi', 'Jeudi', 'Samedi']);
		const edited = `<p>${text.replaceAll('\n', '<br>')}</p>`;
		await waitForValue(
			async () => (await fetchBody(chat.id, sent)) === edited || null,
			'the edited poll in Teams'
		);
		await waitForLogLine(stack(), sent, 'message edited in Teams');
		expect(await guest.user.matrix.fetchNotices(room.roomId, stack().botUserId)).toEqual([]);

		await stack().simulator.setEditConsent(stack().teams.partner.id, false);
		await edit('Quel mois ?', ['Mai', 'Juin']);
		const [notice] = await waitForNotices(stack(), guest, room, 1);
		expect([notice?.body, notice?.inReplyTo]).toEqual([EDIT_NOT_SENT, poll]);
		expect(await fetchBody(chat.id, sent)).toBe(edited);

		await stack().simulator.setEditConsent(stack().teams.partner.id, true);
		await guest.user.matrix.redact(room.roomId, poll);
		await waitForLogLine(stack(), sent, 'message deleted in Teams');
		expect(await waitForNotices(stack(), guest, room, 1)).toHaveLength(1);
	});

	it('is answered with a notice, and stays in Twake Chat, when it holds no question or no answer the bridge can read', async () => {
		const { started, room } = await startRoom('eli', 'Zoe');
		const { guest } = started;
		const noAnswer = await guest.user.matrix.sendEvent(
			room.roomId,
			`${UNSTABLE}.start`,
			makePoll('Une question ?', ['  '])
		);
		const noQuestion = await guest.user.matrix.sendEvent(room.roomId, 'm.poll.start', {
			'm.poll': { answers: [{ 'm.id': 'a', 'm.text': [{ body: 'Oui' }] }] }
		});
		const notices = await waitForNotices(stack(), guest, room, 2);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[MESSAGE_NOT_SENT, noAnswer],
			[MESSAGE_NOT_SENT, noQuestion]
		]);
		expect(await listBodiesOf(started)).toEqual([]);
	});

	// A 1:1's portal room, which the Teams user's first message opens.
	async function startRoom(
		internalUser: string,
		teamsName: string
	): Promise<{ readonly started: StartedChat; readonly room: JoinedRoom }> {
		const started = await startChat(stack(), internalUser, teamsName);
		await stack().simulator.postMessage(started.chat.id, started.teamsUser.id, '<p>Bonjour</p>');
		const room = await joinPortalRoom(started.guest);
		await waitForContents(started.guest, room, 1);
		return { started, room };
	}

	// The key of the reaction to the event, once the room shows one.
	async function waitForReaction(
		{ guest }: StartedChat,
		{ roomId }: JoinedRoom,
		eventId: string
	): Promise<string> {
		return waitForValue(async () => {
			const reactions = await guest.user.matrix.fetchReactions(roomId);
			return reactions.find(({ relatesTo }) => relatesTo === eventId)?.key ?? null;
		}, 'the reaction to the poll');
	}

	async function fetchBody(chatId: string, messageId: string): Promise<string | undefined> {
		const messages = await stack().simulator.listMessages(chatId);
		return messages.find(({ id }) => id === messageId)?.body.content;
	}

	async function listBodiesOf({ guest, chat }: StartedChat): Promise<string[]> {
		const messages = await stack().simulator.listMessages(chat.id);
		return messages
			.filter(({ fromId }) => fromId === guest.teamsUserId)
			.map(({ body }) => body.content);
	}
});
