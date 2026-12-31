import { describe, expect, it } from 'vitest';

import { followRedirect, visit } from './harness/browser.js';
import { askBot, completeSignIn, readSignInUrls, startSignIn } from './harness/linking.js';
import { useStack } from './harness/stack.js';

// What the bridge keeps of one internal user for one tenant.
const URLS_KEPT = 20;
const VISITS_KEPT = 20;

describe('the sign-in URLs of an internal user', () => {
	const stack = useStack({ internalUsers: ['hedy', 'ivor'] });

	it('open sign-ins up to the twentieth latest, and no longer past it', async () => {
		const { matrix } = await stack().registerInternalUser('hedy');
		const { home } = stack().teams;
		const roomId = await stack().openDirectChat(matrix);
		const urls: string[] = [];
		for (let asked = 0; asked <= URLS_KEPT; asked += 1) {
			const answer = await askBot(stack(), { matrix }, roomId, 'link');
			urls.push(readSignInUrls(stack(), answer).get(home.name) ?? '');
		}

		const [first, second] = await Promise.all(urls.slice(0, 2).map((url) => visit(url)));

		expect(new Set(urls).size).toBe(URLS_KEPT + 1);
		expect(first).toMatchObject({ status: 404, location: null });
		expect(second?.location).not.toBeNull();
		stack().logGuard.addCanary(new URL(second?.location ?? '').searchParams.get('state') ?? '');
	}, 60_000);

	it('complete the sign-ins of their twenty latest visits, and answer an older one as expired', async () => {
		const user = await stack().registerInternalUser('ivor');
		const { home } = stack().teams;
		await stack().simulator.addUser(home.id, user.entry.email, 'Member');
		const roomId = await stack().openDirectChat(user.matrix);
		const url =
			readSignInUrls(stack(), await askBot(stack(), user, roomId, 'link')).get(home.name) ?? '';

		const oldest = await startSignIn(stack(), url, user.entry.email);
		const next = await startSignIn(stack(), url, user.entry.email);
		for (let visits = 2; visits <= VISITS_KEPT; visits += 1) {
			const authorize = await followRedirect(url);
			stack().logGuard.addCanary(authorize.searchParams.get('state') ?? '');
		}
		const forgotten = await completeSignIn(stack(), oldest);
		const kept = await completeSignIn(stack(), next);

		expect(forgotten.status).toBe(400);
		expect(forgotten.html).toMatch(/Cette connexion a expiré ou a déjà servi/);
		expect(kept.status).toBe(200);
	}, 60_000);
});
