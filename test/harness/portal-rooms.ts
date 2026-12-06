import { randomUUID } from 'node:crypto';

import type { Invite, TimelineMessage } from './matrix-user.js';
import type { Stack } from './stack.js';
import { linkPartnerGuest, waitForSubscription, type LinkedGuest } from './subscriptions.js';
import { waitForValue } from './wait.js';

// A Teams user without a link, in the home tenant.
export interface TeamsUser {
	readonly id: string;
	readonly displayName: string;
}

export async function linkGuestWithSubscription(stack: Stack, name: string): Promise<LinkedGuest> {
	const guest = await linkPartnerGuest(stack, name);
	await waitForSubscription(stack, guest.teamsUserId);
	return guest;
}

// The display name is a canary: logs and the database never hold it.
export async function addTeamsUser(stack: Stack, name: string): Promise<TeamsUser> {
	const { home } = stack.teams;
	const displayName = `${name} ${stack.logGuard.makeCanary()}`;
	const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@${home.emailDomain}`;
	const id = await stack.simulator.addUser(home.id, email, 'Member', [], displayName);
	return { id, displayName };
}

export async function waitForInvite(guest: LinkedGuest): Promise<Invite> {
	return waitForValue(
		async () => (await guest.user.matrix.fetchInvites())[0] ?? null,
		'an invite to a portal room'
	);
}

// The messages of the portal room's ghost, once there are as many as expected.
export async function waitForMessages(
	guest: LinkedGuest,
	invite: Invite,
	expected = 1
): Promise<TimelineMessage[]> {
	return waitForValue(async () => {
		const messages = await guest.user.matrix.fetchMessages(invite.roomId, invite.inviter);
		return messages.length >= expected ? messages : null;
	}, `${expected} message(s) in the portal room`);
}
