import { afterEach, describe, expect, it } from 'vitest';

import {
	hideIssuedTokens,
	linkAccount,
	requestSignInUrls,
	signIn,
	waitForBotMessage
} from './harness/linking.js';
import { parseLogLines } from './harness/log-guard.js';
import type { TimelineMessage } from './harness/matrix-user.js';
import { fetchLinkId } from './harness/postgres.js';
import { useStack, type InternalUser } from './harness/stack.js';
import {
	fetchSubscriptions,
	linkPartnerGuest,
	waitForSubscription
} from './harness/subscriptions.js';
import { toAllowlistSetting } from './harness/teams.js';

// The bridge bot's notice once the allowlist no longer allows some of a user's links.
const LINKS_ENDED_NOTICE = /^La liste d’autorisation de la passerelle ne permet plus/;

// A direct chat where the bridge bot confirmed links, and whose user it tells when they end.
interface LinkRoom {
	readonly user: InternalUser;
	readonly roomId: string;
}

// What the first test links: Alice's two accounts in one direct chat, Bob's two in two chats,
// Carol's guest account.
interface Linked {
	readonly alice: LinkRoom & { readonly memberId: string; readonly guestId: string };
	readonly bobGuest: LinkRoom & { readonly teamsUserId: string };
	readonly bobMember: LinkRoom & { readonly teamsUserId: string };
	readonly carol: LinkRoom & { readonly teamsUserId: string };
}

describe('links the allowlist no longer allows', () => {
	const stack = useStack({ internalUsers: ['alice', 'bob', 'carol'] });
	let linked: Linked | null = null;

	afterEach(async () => {
		await hideIssuedTokens(stack());
	});

	const requireLinked = (): Linked => {
		if (linked === null) throw new Error('The first test did not link the accounts');
		return linked;
	};
	// Starts the bridge again with this allowlist, and with these tenants or the stack's.
	const startAgainWith = async (
		allowlist: readonly object[],
		tenants: object | null = null
	): Promise<void> => {
		expect(await stack().stopBridge()).toBe(0);
		await stack().startBridgeAgain({
			ALLOWLIST: JSON.stringify(allowlist),
			...(tenants === null ? {} : { TENANTS: JSON.stringify(tenants) })
		});
	};
	// How many links the bridge ended at its last start, as its log line counts them before it is
	// ready: none when it logged no such line.
	const countEndedLinks = (): number =>
		parseLogLines(stack().bridge.process)
			.filter((line) => line['msg'] === 'links the allowlist no longer allows ended')
			.reduce((sum, line) => sum + Number(line['links']), 0);
	const fetchEndedNotices = async ({ user, roomId }: LinkRoom): Promise<TimelineMessage[]> =>
		(await user.matrix.fetchMessages(roomId, stack().botUserId)).filter((message) =>
			LINKS_ENDED_NOTICE.test(message.body ?? '')
		);
	const countSubscriptions = async (teamsUserId: string): Promise<number> =>
		(await fetchSubscriptions(stack(), teamsUserId)).length;
	const homeOnly = () => {
		const { home } = stack().teams;
		return {
			home: { id: home.id, name: home.name, emailDomains: [home.emailDomain] },
			partners: []
		};
	};

	it("end at the bridge's start for an internal user the allowlist no longer names, with one notice in the direct chat that confirmed them", async () => {
		const { home, partner } = stack().teams;
		const aliceUser = await stack().registerInternalUser('alice');
		const memberId = await stack().simulator.addUser(home.id, aliceUser.entry.email, 'Member');
		const guestId = await stack().simulator.addUser(partner.id, aliceUser.entry.email, 'Guest');
		const { roomId, urls } = await requestSignInUrls(stack(), aliceUser);
		await signIn(stack(), urls.get(home.name) ?? '', aliceUser.entry.email);
		await signIn(stack(), urls.get(partner.name) ?? '', aliceUser.entry.email);
		await waitForBotMessage(stack(), aliceUser, roomId, /^Liaison établie/, 2);
		const bobGuest = await linkPartnerGuest(stack(), 'bob');
		const bobMemberId = await stack().simulator.addUser(
			home.id,
			bobGuest.user.entry.email,
			'Member'
		);
		const bobMemberRoomId = await linkAccount(stack(), bobGuest.user, home.name);
		const carol = await linkPartnerGuest(stack(), 'carol');
		linked = {
			alice: { user: aliceUser, roomId, memberId, guestId },
			bobGuest: { user: bobGuest.user, roomId: bobGuest.roomId, teamsUserId: bobGuest.teamsUserId },
			bobMember: { user: bobGuest.user, roomId: bobMemberRoomId, teamsUserId: bobMemberId },
			carol: { user: carol.user, roomId: carol.roomId, teamsUserId: carol.teamsUserId }
		};
		for (const teamsUserId of [
			memberId,
			guestId,
			bobGuest.teamsUserId,
			bobMemberId,
			carol.teamsUserId
		]) {
			await waitForSubscription(stack(), teamsUserId);
		}

		await startAgainWith([
			toAllowlistSetting(bobGuest.user.entry),
			toAllowlistSetting(carol.user.entry)
		]);

		expect(countEndedLinks()).toBe(2);
		expect(await countSubscriptions(memberId)).toBe(0);
		expect(await countSubscriptions(guestId)).toBe(0);
		expect(await fetchLinkId(stack().databaseUrl, memberId)).toBeNull();
		expect(await fetchLinkId(stack().databaseUrl, guestId)).toBeNull();
		const notice = await waitForBotMessage(stack(), aliceUser, roomId, LINKS_ENDED_NOTICE);
		expect(notice.body).toMatch(
			new RegExp(`vos liaisons avec ${home.name} et ${partner.name} : elles ont pris fin`)
		);
		expect(await fetchEndedNotices(linked.alice)).toHaveLength(1);
		expect(await countSubscriptions(bobGuest.teamsUserId)).toBe(1);
		expect(await countSubscriptions(bobMemberId)).toBe(1);
		expect(await countSubscriptions(carol.teamsUserId)).toBe(1);
	});

	it('end the link with a tenant an entry no longer names, and keep the user’s others', async () => {
		const { bobGuest, bobMember, carol } = requireLinked();
		const { home, partner } = stack().teams;

		await startAgainWith([
			{ ...toAllowlistSetting(bobGuest.user.entry), tenants: [home.name] },
			toAllowlistSetting(carol.user.entry)
		]);

		expect(countEndedLinks()).toBe(1);
		expect(await countSubscriptions(bobGuest.teamsUserId)).toBe(0);
		expect(await countSubscriptions(bobMember.teamsUserId)).toBe(1);
		const notice = await waitForBotMessage(
			stack(),
			bobGuest.user,
			bobGuest.roomId,
			LINKS_ENDED_NOTICE
		);
		expect(notice.body).toMatch(new RegExp(`votre liaison avec ${partner.name} : elle a pris fin`));
		expect(await fetchEndedNotices(bobMember)).toEqual([]);
	});

	it('end nothing when the allowlist keeps every linked internal user', async () => {
		const { bobGuest, bobMember, carol } = requireLinked();
		const { home } = stack().teams;

		await startAgainWith([
			{ ...toAllowlistSetting(bobGuest.user.entry), tenants: [home.name] },
			toAllowlistSetting(carol.user.entry)
		]);

		expect(countEndedLinks()).toBe(0);
		expect(await countSubscriptions(bobMember.teamsUserId)).toBe(1);
		expect(await countSubscriptions(carol.teamsUserId)).toBe(1);
	});

	it('end the links with a tenant the bridge no longer declares, which the notice names as removed', async () => {
		const { bobGuest, bobMember, carol } = requireLinked();
		const { home } = stack().teams;

		await startAgainWith(
			[
				{ ...toAllowlistSetting(bobGuest.user.entry), tenants: [home.name] },
				{ ...toAllowlistSetting(carol.user.entry), tenants: [home.name] }
			],
			homeOnly()
		);

		expect(countEndedLinks()).toBe(1);
		expect(await countSubscriptions(carol.teamsUserId)).toBe(0);
		expect(await countSubscriptions(bobMember.teamsUserId)).toBe(1);
		const notice = await waitForBotMessage(stack(), carol.user, carol.roomId, LINKS_ENDED_NOTICE);
		expect(notice.body).toMatch(
			/votre liaison avec un tenant retiré de la passerelle : elle a pris fin/
		);
	});

	it('all end when the bridge starts with an empty allowlist', async () => {
		const { bobMember } = requireLinked();

		await startAgainWith([], homeOnly());

		expect(countEndedLinks()).toBe(1);
		expect(await stack().simulator.listSubscriptions()).toEqual([]);
		await waitForBotMessage(stack(), bobMember.user, bobMember.roomId, LINKS_ENDED_NOTICE);
	});
});
