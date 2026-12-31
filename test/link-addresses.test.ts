import { afterEach, describe, expect, it } from 'vitest';

import {
	askBot,
	hideIssuedTokens,
	readSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import { joinPortalRoom, startChat, waitForTeamsMessages } from './harness/portal-rooms.js';
import { fetchLinkId, forgetAccountEmail } from './harness/postgres.js';
import { useStack } from './harness/stack.js';
import { linkPartnerGuest, type LinkedGuest } from './harness/subscriptions.js';
import { toAllowlistSetting } from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

// What an admin changes in an entry, with the tenants whose account the platform says is not ready.
interface EntryChange {
	readonly email: string;
	readonly preparing?: readonly string[];
}

// The bridge bot's notice of a link whose account has another address than its user's entry.
const OTHER_ADDRESS_NOTICE = /^Votre liaison avec .+ utilise le compte /;

describe("the address of a link's account, once its user's allowlist entry names another", () => {
	const stack = useStack({ internalUsers: ['alice', 'bob', 'carol', 'dan', 'eve'] });
	// What each entry was given since, by its user's name; the others stay as the stack has them.
	const changes = new Map<string, EntryChange>();

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	// Changes the internal user's entry, and starts the bridge again with it.
	const changeEntry = async (name: string, change: EntryChange): Promise<void> => {
		changes.set(name, change);
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({
			ALLOWLIST: JSON.stringify(
				stack().teams.allowlist.map((user) => ({
					...toAllowlistSetting(user),
					...changes.get(user.name)
				}))
			)
		});
	};
	const makeOtherAddress = (guest: LinkedGuest): string => `new.${guest.user.entry.email}`;
	const waitForOtherAddressNotice = async (guest: LinkedGuest): Promise<string> =>
		(await waitForBotMessage(stack(), guest.user, guest.roomId, OTHER_ADDRESS_NOTICE)).body ?? '';
	const fetchOtherAddressNotices = async (guest: LinkedGuest): Promise<TimelineMessage[]> =>
		(await guest.user.matrix.fetchMessages(guest.roomId, stack().botUserId)).filter(({ body }) =>
			OTHER_ADDRESS_NOTICE.test(body ?? '')
		);
	// What the bridge read of the account's address since it last started, once it did.
	const waitForAddressRead = async (guest: LinkedGuest): Promise<boolean> => {
		const linkId = await fetchLinkId(stack().databaseUrl, guest.teamsUserId);
		const line = await waitForValue(
			async () =>
				parseLogLines(stack().bridge.process).find(
					(logged) =>
						logged['msg'] === "address of a link's account read" && logged['linkId'] === linkId
				) ?? null,
			"the read of the account's address"
		);
		return line['isOther'] === true;
	};

	it('is told once to the user, in the direct chat that confirmed the link, and the messages go on through that account', async () => {
		const { partner } = stack().teams;
		const { guest, teamsUser, chat } = await startChat(stack(), 'alice', 'Grace');
		await stack().simulator.postMessage(chat.id, teamsUser.id, '<p>before</p>');
		const { roomId } = await joinPortalRoom(guest);
		const linkedAddress = guest.user.entry.email;
		const entryAddress = makeOtherAddress(guest);

		await changeEntry('alice', { email: entryAddress });

		const notice = await waitForOtherAddressNotice(guest);
		expect(notice).toContain(
			`Votre liaison avec ${partner.name} utilise le compte ${linkedAddress},`
		);
		expect(notice).toContain(`porte maintenant l’adresse ${entryAddress}.`);
		expect(notice).toContain(`envoyez unlink ${partner.name}, puis link`);
		expect(await askBot(stack(), guest.user, guest.roomId, 'status')).toContain(
			`• ${partner.name} : active (compte invité), par ${linkedAddress}, qui n’est pas l’adresse de votre entrée`
		);
		await guest.user.matrix.sendText(roomId, 'after');
		await waitForTeamsMessages(stack().simulator, chat.id, [guest.teamsUserId], 1);

		// Bob's link is the younger: once the bridge told them of theirs, it had looked at Alice's.
		const bob = await linkPartnerGuest(stack(), 'bob');
		await changeEntry('bob', { email: makeOtherAddress(bob) });
		await waitForOtherAddressNotice(bob);
		expect(await fetchOtherAddressNotices(guest)).toHaveLength(1);
	}, 180_000);

	it("is told no more once the user linked the account of the entry's address, as the notice says", async () => {
		const { partner } = stack().teams;
		const dan = await linkPartnerGuest(stack(), 'dan');
		const entryAddress = makeOtherAddress(dan);
		await changeEntry('dan', { email: entryAddress });
		await waitForOtherAddressNotice(dan);
		await stack().simulator.addUser(partner.id, entryAddress, 'Guest');

		await askBot(stack(), dan.user, dan.roomId, `unlink ${partner.name}`);
		const answer = await askBot(stack(), dan.user, dan.roomId, 'link');
		await signIn(stack(), readSignInUrls(stack(), answer).get(partner.name) ?? '', entryAddress);
		await waitForBotMessage(stack(), dan.user, dan.roomId, /^Liaison établie/, 2);

		expect(await askBot(stack(), dan.user, dan.roomId, 'status')).toMatch(
			new RegExp(`^• ${partner.name} : active \\(compte invité\\)$`, 'm')
		);
	}, 180_000);

	it("is read again first, and nothing is told when Microsoft gave the account the entry's new address", async () => {
		const { partner } = stack().teams;
		const carol = await linkPartnerGuest(stack(), 'carol');
		const newAddress = makeOtherAddress(carol);
		await stack().simulator.setEmail(carol.teamsUserId, newAddress);

		await changeEntry('carol', { email: newAddress });

		expect(await waitForAddressRead(carol)).toBe(false);
		expect(await askBot(stack(), carol.user, carol.roomId, 'status')).toMatch(
			new RegExp(`^• ${partner.name} : active \\(compte invité\\)$`, 'm')
		);
		expect(await fetchOtherAddressNotices(carol)).toHaveLength(0);

		// As a link made before the bridge kept the address of its account.
		await forgetAccountEmail(stack().databaseUrl, carol.teamsUserId);
		await changeEntry('carol', { email: carol.user.entry.email });

		expect(await waitForOtherAddressNotice(carol)).toContain(`utilise le compte ${newAddress},`);
	}, 180_000);

	it("is told once the account of the entry's address is ready in its tenant, and shown by status until then", async () => {
		const { partner } = stack().teams;
		const eve = await linkPartnerGuest(stack(), 'eve');
		const entryAddress = makeOtherAddress(eve);
		await forgetAccountEmail(stack().databaseUrl, eve.teamsUserId);
		await changeEntry('eve', { email: entryAddress, preparing: [partner.name] });

		expect(await waitForAddressRead(eve)).toBe(true);
		expect(await askBot(stack(), eve.user, eve.roomId, 'status')).toContain(
			`• ${partner.name} : active (compte invité), par ${eve.user.entry.email},`
		);
		expect(await fetchOtherAddressNotices(eve)).toHaveLength(0);

		await changeEntry('eve', { email: entryAddress });

		await waitForOtherAddressNotice(eve);
	}, 180_000);
});
