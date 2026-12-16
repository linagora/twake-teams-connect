import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { useStack } from './harness/stack.js';
import { SERVER_NAME } from './harness/synapse.js';

const userInfo = z.object({ sub: z.string() });

// The settings the notification service needs from the disposable homeserver (#190).
describe('the disposable homeserver', () => {
	const stack = useStack();

	it('vouches at its OpenID userinfo endpoint for a token one of its users asked for, and for no other', async () => {
		const colleague = await stack().registerUser('colleague');

		const token = await colleague.requestOpenIdToken();

		expect(token.matrixServerName).toBe(SERVER_NAME);
		expect(await fetchUserInfo(stack().homeserverUrl, token.accessToken)).toEqual({
			status: 200,
			userId: colleague.userId
		});
		expect(await fetchUserInfo(stack().homeserverUrl, randomUUID())).toEqual({
			status: 401,
			userId: null
		});
	});
});

async function fetchUserInfo(
	homeserverUrl: string,
	accessToken: string
): Promise<{ status: number; userId: string | null }> {
	const url = new URL(`${homeserverUrl}/_matrix/federation/v1/openid/userinfo`);
	url.searchParams.set('access_token', accessToken);
	const response = await fetch(url);
	if (!response.ok) return { status: response.status, userId: null };
	return { status: response.status, userId: userInfo.parse(await response.json()).sub };
}
