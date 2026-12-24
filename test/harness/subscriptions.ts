import {
	hideIssuedTokens,
	linkAccount,
	requestSignInUrls,
	signIn,
	waitForBotMessage
} from './linking.js';
import { parseLogLines } from './log-guard.js';
import { fetchLinkId } from './postgres.js';
import type { SimulatedSubscription } from './simulator.js';
import type { InternalUser, Stack } from './stack.js';
import { waitForValue, waitUntil } from './wait.js';

// An internal user whose guest account of the partner tenant is linked.
export interface LinkedGuest {
	readonly user: InternalUser;
	readonly teamsUserId: string;
	// The bridge bot's direct chat, where the link was made.
	readonly roomId: string;
}

// Registers the internal user, adds their guest account to the partner tenant, lacking the given
// capabilities, and links it.
export async function linkPartnerGuest(
	stack: Stack,
	name: string,
	lacks: readonly string[] = []
): Promise<LinkedGuest> {
	const guest = await addPartnerGuest(stack, name, lacks);
	const roomId = await linkAccount(stack, guest.user, stack.teams.partner.name);
	return { ...guest, roomId };
}

// An internal user's guest account in the partner tenant, in Teams before the user links it.
export async function addPartnerGuest(
	stack: Stack,
	name: string,
	lacks: readonly string[] = []
): Promise<Omit<LinkedGuest, 'roomId'>> {
	const user = await stack.registerInternalUser(name);
	const { partner } = stack.teams;
	const teamsUserId = await stack.simulator.addUser(partner.id, user.entry.email, 'Guest', lacks);
	return { user, teamsUserId };
}

// The link of a guest account added before, once its first subscription's catch-up read its chats:
// what the chats held before then reaches Matrix only as their history.
export async function linkAddedGuest(
	stack: Stack,
	guest: Omit<LinkedGuest, 'roomId'>
): Promise<LinkedGuest> {
	const roomId = await linkAccount(stack, guest.user, stack.teams.partner.name);
	await waitForSubscription(stack, guest.teamsUserId);
	await waitForLinkCatchUp(stack, guest.teamsUserId);
	return { ...guest, roomId };
}

// Registers the internal user, adds their account to the home tenant, a licensed account or a guest
// account, and links it, once its first subscription's catch-up is over.
export async function linkHomeAccount(
	stack: Stack,
	name: string,
	type: 'Member' | 'Guest'
): Promise<LinkedGuest> {
	const user = await stack.registerInternalUser(name);
	const { home } = stack.teams;
	const teamsUserId = await stack.simulator.addUser(home.id, user.entry.email, type);
	const roomId = await linkAccount(stack, user, home.name);
	await waitForSubscription(stack, teamsUserId);
	await waitForLinkCatchUp(stack, teamsUserId);
	return { user, teamsUserId, roomId };
}

// An internal user's licensed account in the home tenant and guest account in the partner tenant,
// both linked, each with its subscription and its first catch-up.
export interface TwoLinks {
	readonly licensed: LinkedGuest;
	readonly guest: LinkedGuest;
}

export async function linkBothAccounts(stack: Stack, user: InternalUser): Promise<TwoLinks> {
	const { home, partner } = stack.teams;
	const licensedId = await stack.simulator.addUser(home.id, user.entry.email, 'Member');
	const guestId = await stack.simulator.addUser(partner.id, user.entry.email, 'Guest');
	const { roomId, urls } = await requestSignInUrls(stack, user);
	for (const url of urls.values()) await signIn(stack, url, user.entry.email);
	await waitForBotMessage(stack, user, roomId, /^Liaison établie/, 2);
	for (const teamsUserId of [licensedId, guestId]) {
		await waitForSubscription(stack, teamsUserId);
		await waitForLinkCatchUp(stack, teamsUserId);
	}
	return {
		licensed: { user, teamsUserId: licensedId, roomId },
		guest: { user, teamsUserId: guestId, roomId }
	};
}

// The simulator's subscription for the Teams account, other than the given one, once the bridge
// has made it. Its clientState and the validation tokens join the canaries.
export async function waitForSubscription(
	stack: Stack,
	teamsUserId: string,
	otherThan: string | null = null
): Promise<SimulatedSubscription> {
	const subscription = await waitForValue(
		async () =>
			(await fetchSubscriptions(stack, teamsUserId)).find(({ id }) => id !== otherThan) ?? null,
		'the subscription of the link'
	);
	stack.logGuard.addCanary(subscription.clientState);
	await hideIssuedTokens(stack);
	return subscription;
}

// The catch-up a link's first subscription asks for reads the link's chats at once: once it is over,
// only notifications bring what a test writes there next.
export async function waitForLinkCatchUp(stack: Stack, teamsUserId: string): Promise<void> {
	const linkId = await waitForValue(
		() => fetchLinkId(stack.databaseUrl, teamsUserId),
		'the link of the Teams account'
	);
	await waitUntil(
		async () =>
			parseLogLines(stack.bridge.process).some(
				(line) =>
					line['msg'] === 'catch-up read' &&
					line['linkId'] === linkId &&
					line['reason'] === 'linking'
			),
		"the catch-up of the link's first subscription"
	);
}

// The simulator's subscription, once it matches.
export async function waitForSubscriptionState(
	stack: Stack,
	subscriptionId: string,
	isReached: (subscription: SimulatedSubscription) => boolean,
	description: string
): Promise<SimulatedSubscription> {
	return waitForValue(async () => {
		const subscriptions = await stack.simulator.listSubscriptions();
		const subscription = subscriptions.find(({ id }) => id === subscriptionId);
		return subscription !== undefined && isReached(subscription) ? subscription : null;
	}, description);
}

export async function fetchSubscriptions(
	stack: Stack,
	teamsUserId: string
): Promise<SimulatedSubscription[]> {
	const subscriptions = await stack.simulator.listSubscriptions();
	return subscriptions.filter((subscription) => subscription.userId === teamsUserId);
}
