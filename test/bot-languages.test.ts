import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import {
	joinPortalRoom,
	linkGuestWithSubscription,
	startChat,
	waitForContents,
	waitForNotices,
	waitForTeamsCopy
} from './harness/portal-rooms.js';
import { getTwakeChat, hideTwakeChatTokens, useStack } from './harness/stack.js';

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
		internalUsers: ['hanna', 'heike', 'hilde'],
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
		await waitForBotMessage(stack(), hanna, roomId, /^Verknüpfung mit /, 2);

		expect(offer.split('\n')[0]).toBe(
			'Um Ihre Teams-Konten zu verknüpfen, öffnen Sie die Anmelde-URL jedes Mandanten und melden Sie sich an:'
		);
		expect([...urls.keys()]).toEqual([home.name, partner.name]);
		expect(await askBot(stack(), hanna, roomId, 'status')).toBe(
			`Zustand Ihrer Verknüpfungen:\n• ${home.name}: aktiv (lizenziertes Konto)\n• ${partner.name}: aktiv (Gastkonto)`
		);
		expect(await askBot(stack(), hanna, roomId, 'unlink Nowhere')).toBe(
			`Keiner Ihrer Mandanten trägt diesen Namen. Ihre Mandanten: ${home.name}, ${partner.name}.`
		);
		expect(await askBot(stack(), hanna, roomId, `unlink ${partner.name}`)).toBe(
			`Verknüpfung entfernt: ${partner.name}.`
		);
		expect(await askBot(stack(), hanna, roomId, `unlink ${partner.name}`)).toBe(
			`Sie haben keine Verknüpfung mit ${partner.name}.`
		);
		expect(await askBot(stack(), hanna, roomId, 'unlink')).toBe(
			`Verknüpfung entfernt: ${home.name}.`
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
			'Geben Sie die E-Mail-Adresse der Person an: „chat <E-Mail>“.',
			'Gruppenchats sind noch nicht verfügbar: Geben Sie nur eine E-Mail-Adresse an.',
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
		await guest.user.matrix.redact(room.roomId, asked);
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
