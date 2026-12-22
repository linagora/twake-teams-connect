import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { getTwakeChat, hideTwakeChatTokens, useStack } from './harness/stack.js';

// What the bridge bot writes to a person who reads German, on a bridge whose language is Italian
// (#352): a notice answers one person and reads in their language, and only a notice for a whole
// room reads in the bridge's.
describe('the bridge bot writing to a person who reads German (#352)', () => {
	const stack = useStack({
		twakeChat: true,
		internalUsers: ['hanna'],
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
