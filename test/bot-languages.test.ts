import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import { COMMAND_NAMES } from '../src/notices.js';
import {
	FIRST_MESSAGE_STARTS,
	HELP_ADD_LINES,
	HELP_CHAT_LINES,
	LANGUAGES,
	LINK_CONFIRMATION_STARTS,
	MICROSOFT_ASKS,
	TENANT_ADDED_STARTS,
	UNKNOWN_COMMAND_ANSWERS
} from './harness/languages.js';
import {
	askBot,
	hideIssuedTokens,
	joinBotChat,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import {
	addTeamsUser,
	changePowerLevels,
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForInvite,
	waitForMessages,
	waitForNotices,
	waitForRoomMessages,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { getTwakeChat, hideTwakeChatTokens, useStack } from './harness/stack.js';
import { toAllowlistSetting } from './harness/teams.js';

// An edit of the event to a new text, as a client sends one (Matrix specification v1.19, Event
// replacements).
function makeEdit(eventId: string, text: string): object {
	return {
		msgtype: 'm.text',
		body: `* ${text}`,
		'm.new_content': { msgtype: 'm.text', body: text },
		'm.relates_to': { rel_type: 'm.replace', event_id: eventId }
	};
}

// What the bridge bot writes to a person who reads German, on a bridge whose language is Italian
// (#352): a notice answers one person and reads in their language, and only a notice for a whole
// room reads in the bridge's.
describe('the bridge bot writing to a person who reads German (#352)', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['hanna', 'heike', 'hilde', 'herta'],
		env: { BRIDGE_LANGUAGE: 'it' }
	});
	hideTwakeChatTokens(stack);
	// The tokens the bridge's refreshes got join the canaries before the logs of a test are checked.
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('offers the sign-in URLs, confirms each link, shows the links and ends them, in German, and keeps the names of its commands', async () => {
		const hanna = await stack().registerInternalUser('hanna');
		getTwakeChat(stack()).setLanguage(hanna.matrix.userId, 'de');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, hanna.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, hanna.entry.email, 'Guest');
		const roomId = await stack().openDirectChat(hanna.matrix);

		const offer = await askBot(stack(), hanna, roomId, 'link');
		const urls = readSignInUrls(stack(), offer);
		for (const url of urls.values()) await signIn(stack(), url, hanna.entry.email);
		await waitForBotMessage(stack(), hanna, roomId, LINK_CONFIRMATION_STARTS.de, 2);

		expect(offer.split('\n')[0]).toBe(
			'Um Ihre Teams-Konten zu verknüpfen, öffnen Sie die Anmelde-URL jedes Mandanten und melden Sie sich an:'
		);
		expect(offer.split('\n').at(-1)).toBe(MICROSOFT_ASKS.de);
		expect([...urls.keys()]).toEqual([home.name, partner.name]);
		expect(await askBot(stack(), hanna, roomId, 'status')).toBe(
			`Zustand Ihrer Verknüpfungen:\n• ${home.name}: aktiv (lizenziertes Konto)\n• ${partner.name}: aktiv (Gastkonto)`
		);
		expect(await askBot(stack(), hanna, roomId, 'unlink Nowhere')).toBe(
			`Keiner Ihrer Mandanten trägt diesen Namen. Ihre Mandanten: ${home.name}, ${partner.name}.`
		);
		expect(await askBot(stack(), hanna, roomId, `unlink ${partner.name}`)).toBe(
			`Verknüpfung entfernt: ${partner.name}. Sie verlassen die Räume dieses Mandanten.`
		);
		expect(await askBot(stack(), hanna, roomId, `unlink ${partner.name}`)).toBe(
			`Sie haben keine Verknüpfung mit ${partner.name}.`
		);
		expect(await askBot(stack(), hanna, roomId, 'unlink')).toBe(
			`Verknüpfung entfernt: ${home.name}. Sie verlassen die Räume dieses Mandanten.`
		);
		expect(await askBot(stack(), hanna, roomId, 'status')).toBe(
			`Zustand Ihrer Verknüpfungen:\n• ${home.name}: keine\n• ${partner.name}: keine`
		);
		expect(await askBot(stack(), hanna, roomId, 'unlink')).toBe('Sie haben keine Verknüpfung.');
	});

	it('answers the chat command in German, with the address as the person gave it', async () => {
		// The link is made while the server keeps no language for them, in the bridge's Italian.
		const guest = await linkGuestWithSubscription(stack(), 'heike');
		getTwakeChat(stack()).setLanguage(guest.user.matrix.userId, 'de');
		const { partner } = stack().teams;
		const colleague = `erin-${randomUUID().slice(0, 8)}@${partner.emailDomain}`;
		await stack().simulator.addUser(partner.id, colleague, 'Member');
		const stranger = 'nobody@elsewhere.example';

		const answers = [];
		for (const command of [
			'chat',
			`chat a@${partner.emailDomain} b@${partner.emailDomain}`,
			`chat ${colleague}`,
			`chat ${stranger}`
		]) {
			answers.push(await askBot(stack(), guest.user, guest.roomId, command));
		}

		expect(answers).toEqual([
			'Geben Sie die E-Mail-Adresse einer Person oder mehrerer Personen an: „chat <E-Mail> [<E-Mail> ...]“.',
			`Die Bridge kann von Twake Chat aus keinen Teams-Gruppenchat mit a@${partner.emailDomain}, b@${partner.emailDomain} öffnen: Teams findet eine dieser Personen nicht oder erlaubt es Ihrem Konto nicht. Erstellen Sie den Chat in Teams; er erscheint dann hier mit seiner ersten Nachricht.`,
			`Der Teams-Chat mit ${colleague} ist bereit: Schreiben Sie der Person in dem Raum, der ihren Namen trägt.`,
			`Die Bridge kann von Twake Chat aus keinen Teams-Chat mit ${stranger} öffnen: Bitten Sie diese Person, Ihnen aus Teams zu schreiben; der Chat erscheint dann hier.`
		]);
	});

	it('answers a change that does not reach Teams in German, in reply to the message it concerns', async () => {
		const { guest, teamsUser, chat } = await startChat(stack(), 'hilde', 'Hana');
		getTwakeChat(stack()).setLanguage(guest.user.matrix.userId, 'de');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>Hallo</p>');
		const room = await joinPortalRoom(guest);
		await waitForContents(guest, room, 1);
		const asked = await guest.user.matrix.sendText(
			room.roomId,
			`Erste Fassung ${stack().logGuard.makeCanary()}`
		);
		await waitForTeamsCopy(stack(), chat.id, guest, asked);

		await guest.user.matrix.sendMessage(
			room.roomId,
			makeEdit(asked, `Zweite Fassung ${stack().logGuard.makeCanary()}`)
		);
		// Each change comes once the one before has been answered: the notices of the edit and of the
		// deletion come from the send queue's pass, and the location's at once.
		await waitForNotices(stack(), guest, room, 1);
		await guest.user.matrix.redact(room.roomId, asked);
		await waitForNotices(stack(), guest, room, 2);
		const location = await guest.user.matrix.sendMessage(room.roomId, {
			msgtype: 'm.location',
			body: 'Hier',
			geo_uri: 'geo:48.8584,2.2945'
		});
		const notices = await waitForNotices(stack(), guest, room, 3);

		expect(notices.map(({ body, inReplyTo }) => [body, inReplyTo])).toEqual([
			[
				'Ihre Änderung wurde nicht an Teams übermittelt: Ihre Gesprächspartner in Teams sehen diese Nachricht so, wie Sie sie gesendet haben.',
				asked
			],
			[
				'Diese Nachricht wurde in Teams nicht gelöscht: Ihre Gesprächspartner in Teams sehen sie weiterhin.',
				asked
			],
			[
				'Diese Nachricht wurde nicht an Teams gesendet: Die Bridge übermittelt diese Art von Nachrichten nicht dorthin.',
				location
			]
		]);
	});

	it('writes to the whole room in the bridge’s Italian, and to the person in German, whatever the person reads', async () => {
		const server = getTwakeChat(stack());
		const guest = await linkGuestWithSubscription(stack(), 'herta');
		server.setLanguage(guest.user.matrix.userId, 'de');
		const grace = await addTeamsUser(stack(), 'Grace', stack().teams.partner);
		const chat = await stack().simulator.createChat('oneOnOne', [grace.id, guest.teamsUserId]);
		await stack().simulator.postMessage(chat.id, grace.id, '<p>Hallo</p>');
		const invite = await waitForInvite(guest);
		await guest.user.matrix.joinRoom(invite.roomId);
		await waitForMessages(guest, invite);
		const room = { roomId: invite.roomId, ghostUserId: invite.inviter };
		await changePowerLevels(stack(), room.ghostUserId, room.roomId, (levels) => ({
			...levels,
			users: { ...levels.users, [guest.user.matrix.userId]: 100 }
		}));
		const asksBefore = server.asks.length;
		await guest.user.matrix.sendState(room.roomId, 'm.room.encryption', {
			algorithm: 'm.megolm.v1.aes-sha2'
		});

		const messages = await waitForRoomMessages(guest, room.roomId, 3);
		// The notice to the whole room asked the server nothing: whom it reads for is no one person.
		expect(server.asks).toHaveLength(asksBefore);
		const answer = await askBot(stack(), guest.user, guest.roomId, `chat ${grace.email}`);

		expect(await guest.user.matrix.fetchState(room.roomId, 'm.room.topic')).toMatchObject({
			topic:
				'Collegata a una chat di Microsoft Teams. Questa stanza non è crittografata end-to-end: i Suoi messaggi escono da Twake Chat per arrivare in Teams.'
		});
		expect(messages.map(({ sender, msgtype, body }) => [sender, msgtype, body])).toEqual([
			[
				stack().botUserId,
				'm.notice',
				'Questa stanza è collegata a una chat di Microsoft Teams. Non passano da una parte all’altra: la formattazione del testo, i messaggi precedenti della chat di Teams, le modifiche e le eliminazioni fatte qui, i voti dei sondaggi, gli adesivi e le posizioni, né le schede e gli altri elementi specifici di Teams.'
			],
			[room.ghostUserId, 'm.text', 'Hallo'],
			[
				stack().botUserId,
				'm.notice',
				'Questa stanza è ora crittografata end-to-end: il bridge non può più leggere i suoi messaggi e non inoltra più questa chat con Microsoft Teams, in nessuna direzione.'
			]
		]);
		expect(answer).toBe(
			`Der Raum Ihres Teams-Chats mit ${grace.email} ist Ende-zu-Ende-verschlüsselt: Die Bridge leitet ihn nicht mehr weiter.`
		);
	});

	it('tells a person who is not on the allowlist so in German', async () => {
		const hans = await stack().registerUser('hans');
		getTwakeChat(stack()).setLanguage(hans.userId, 'de');
		const roomId = await stack().openDirectChat(hans);

		const answer = await askBot(stack(), { matrix: hans }, roomId, 'link');

		expect(answer).toBe(
			'Ihr Konto steht nicht auf der Zulassungsliste der Bridge: Bitten Sie den Administrator der Bridge, Sie dort hinzuzufügen.'
		);
	});
});

// What the bridge bot writes first, on its own, when the bridge starts: it speaks to one person, so
// it reads their language and not the bridge's, whatever that is (#352). The bridge starts again
// with an allowlist of its own, which no other test of this file may meet.
describe('the bridge bot writing first to a person who reads German (#352)', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['hedda'],
		env: { BRIDGE_LANGUAGE: 'it' }
	});
	hideTwakeChatTokens(stack);
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('offers the sign-in URL of the tenant of their entry in its first message, then that of a tenant added to it, in German', async () => {
		const hedda = await stack().registerInternalUser('hedda');
		getTwakeChat(stack()).setLanguage(hedda.matrix.userId, 'de');
		const { home, partner } = stack().teams;
		await stack().simulator.addUser(home.id, hedda.entry.email, 'Member');
		await stack().simulator.addUser(partner.id, hedda.entry.email, 'Guest');
		const startAgainWith = async (tenantNames: readonly string[]) => {
			expect(await stack().stopBridge()).toBe(0);
			await stack().startBridgeAgain({
				ALLOWLIST: JSON.stringify([{ ...toAllowlistSetting(hedda.entry), tenants: tenantNames }])
			});
		};

		await startAgainWith([home.name]);
		const roomId = await joinBotChat(stack(), hedda);
		const first = await waitForBotMessage(stack(), hedda, roomId, FIRST_MESSAGE_STARTS.de);
		await startAgainWith([home.name, partner.name]);
		const added = await waitForBotMessage(stack(), hedda, roomId, TENANT_ADDED_STARTS.de);

		expect(first.body).toMatch(
			/Sie können eine Verknüpfung jederzeit beenden, indem Sie mir „unlink“ senden\./
		);
		expect([...readSignInUrls(stack(), first.body).keys()]).toEqual([home.name]);
		expect(first.body?.split('\n').at(-2)).toBe(MICROSOFT_ASKS.de);
		expect(first.body).toMatch(
			/Diese Anmelde-URL bleibt gültig, bis das Konto verknüpft ist\. Senden Sie „help“, um die Befehle zu sehen\.$/
		);
		expect(added.body?.split('\n')[0]).toBe(
			'Ihr Zugriff auf die Teams-Bridge hat sich geändert. Um Ihr Teams-Konto des folgenden Mandanten zu verknüpfen, öffnen Sie dessen Anmelde-URL und melden Sie sich an:'
		);
		expect(added.body?.split('\n').at(-1)).toBe(MICROSOFT_ASKS.de);
		expect([...readSignInUrls(stack(), added.body).keys()]).toEqual([partner.name]);
	});
});

// The two answers that any person may ask for, in each of the seven languages on one bridge: a
// person reads the language the server answers for them, as a page reads the one a browser asks
// for, whatever the bridge's own.
describe('the bridge bot writing to people who each read one of the seven languages (#352)', () => {
	const stack = useStack({ twakeChat: true });
	hideTwakeChatTokens(stack);
	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	it('answers the help command and an unknown command in the language each person reads, names its commands as they are typed, in their order, and offers chat with one address or several, and add with one', async () => {
		const helps: string[] = [];
		const answersToUnknown: Record<string, string> = {};
		for (const language of LANGUAGES) {
			const person = await stack().registerUser(`reader-${language}`);
			getTwakeChat(stack()).setLanguage(person.userId, language);
			const roomId = await stack().openDirectChat(person);
			helps.push(await askBot(stack(), { matrix: person }, roomId, 'help'));
			answersToUnknown[language] = await askBot(stack(), { matrix: person }, roomId, 'zzz');
		}

		expect(answersToUnknown).toEqual(UNKNOWN_COMMAND_ANSWERS);
		expect(new Set(helps).size).toBe(LANGUAGES.length);
		for (const help of helps) {
			const [, ...commandLines] = help.split('\n');
			expect(
				commandLines.map((line) => /^• ([a-z]+)/u.exec(line)?.[1]),
				help
			).toEqual([...COMMAND_NAMES]);
		}
		// The help offers chat with one address or several, and says it opens a Microsoft Teams chat
		// with these people (#18, #375).
		expect(helps.map((help) => help.split('\n').find((line) => line.startsWith('• chat')))).toEqual(
			LANGUAGES.map((language) => HELP_CHAT_LINES[language])
		);
		// It offers add with one address, and says it adds this person to one of the person's groups
		// bridged to Microsoft Teams (#436).
		expect(helps.map((help) => help.split('\n').find((line) => line.startsWith('• add')))).toEqual(
			LANGUAGES.map((language) => HELP_ADD_LINES[language])
		);
	});
});
