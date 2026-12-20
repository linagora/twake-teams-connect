import { parse } from 'yaml';

import type { FakeWorkplace } from './fake-workplace.js';

// The token the bridge's main registration gives it on the organization's Synapse.
export function readAsToken(workplace: FakeWorkplace, bridgeId: string): string {
	const registration = parse(
		workplace.readSecret(`twake-teams-connect-${bridgeId}`)?.['registration.yaml'] ?? ''
	) as { readonly as_token?: unknown };
	if (typeof registration.as_token !== 'string') throw new Error('No registration');
	return registration.as_token;
}

// What Synapse answers a token's who-am-I with, or null while it starts again: 200 while it loads
// the registration the token belongs to, 401 once it no longer does.
export async function fetchWhoAmIStatus(
	homeserverUrl: string,
	token: string
): Promise<number | null> {
	try {
		const answer = await fetch(`${homeserverUrl}/_matrix/client/v3/account/whoami`, {
			headers: { authorization: `Bearer ${token}` }
		});
		return answer.status;
	} catch {
		return null;
	}
}
