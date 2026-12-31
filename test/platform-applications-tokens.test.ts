import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication, UNUSABLE_ACTORS } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

const DASHBOARD_TOKEN = makeToken();
const TWAKE_PRO_TOKEN = makeToken();
const ACTOR = 'olga.owner@example.com';
const UNAUTHORIZED = { error: 'unauthorized' };

interface Refusal {
	readonly refused: string;
	readonly key: string;
	readonly settings: Readonly<Record<string, string>>;
	readonly problem: string;
}

// A token that is the right one but for its last character.
function nearly(token: string): string {
	return `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
}

describe("the platform's tokens for Twake Pro and the Twake dashboard", () => {
	let workplace: FakeWorkplace;
	let both: RunningPlatform;
	let dashboardOnly: RunningPlatform;
	let twakeProOnly: RunningPlatform;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
		both = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN
			}
		});
		dashboardOnly = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN }
		});
		twakeProOnly = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN }
		});
		for (const platform of [both, dashboardOnly, twakeProOnly]) {
			platform.logGuard.addCanary(DASHBOARD_TOKEN);
			platform.logGuard.addCanary(TWAKE_PRO_TOKEN);
		}
	}, 300_000);

	afterAll(async () => {
		const failures = (
			await Promise.all([both, dashboardOnly, twakeProOnly].map((platform) => platform?.stop()))
		).flat();
		await workplace?.close();
		expect(failures).toEqual([]);
	});

	// The platform names the setting and what is wrong with it, never its value.
	it.each<Refusal>([
		{
			refused: "a Twake dashboard token that is the admin token's",
			key: 'PLATFORM_DASHBOARD_TOKEN',
			settings: {
				PLATFORM_ADMIN_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN
			},
			problem: 'Same as PLATFORM_ADMIN_TOKEN'
		},
		{
			refused: "a Twake Pro token that is the admin token's",
			key: 'PLATFORM_TWAKE_PRO_TOKEN',
			settings: {
				PLATFORM_ADMIN_TOKEN: TWAKE_PRO_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN
			},
			problem: 'Same as PLATFORM_ADMIN_TOKEN'
		},
		{
			refused: "a Twake Pro token that is the Twake dashboard's",
			key: 'PLATFORM_TWAKE_PRO_TOKEN',
			settings: {
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: DASHBOARD_TOKEN
			},
			problem: 'Same as PLATFORM_DASHBOARD_TOKEN'
		},
		{
			refused: 'a Twake dashboard token that is too short',
			key: 'PLATFORM_DASHBOARD_TOKEN',
			settings: { PLATFORM_DASHBOARD_TOKEN: 'a-dashboard-token-too-short' },
			problem: 'Shorter than 32 characters'
		},
		{
			refused: 'a Twake Pro token that is too short',
			key: 'PLATFORM_TWAKE_PRO_TOKEN',
			settings: { PLATFORM_TWAKE_PRO_TOKEN: 'a-twake-pro-token-too-short' },
			problem: 'Shorter than 32 characters'
		},
		{
			refused: "a control plane token that is too short, which the platform's calls to it carry",
			key: 'CONTROL_PLANE_TOKEN',
			settings: { CONTROL_PLANE_TOKEN: 'too-short-token' },
			problem: 'Shorter than 16 characters'
		}
	])(
		'stops at startup on $refused',
		async ({ key, settings, problem }) => {
			let started: RunningPlatform | null = null;
			let failure: unknown = null;
			try {
				started = await startPlatform(inject('postgresAdminUrl'), workplace, { settings });
			} catch (error: unknown) {
				failure = error;
			}
			await started?.stop();

			expect(failure).toBeInstanceOf(Error);
			const message = (failure as Error).message;
			expect(message).toContain(`"key":"${key}","problem":"${problem}"`);
			for (const value of Object.values(settings)) expect(message).not.toContain(value);
		},
		120_000
	);

	describe('the Twake dashboard', () => {
		it('serves its reads to its token, and tells nothing that a browser keeps', async () => {
			const answer = await callApplication(both, '/dashboard/organizations', {
				token: DASHBOARD_TOKEN
			});

			expect(answer.status).toBe(200);
			expect(answer.body).toEqual({ organizations: [] });
			expect(answer.headers.get('cache-control')).toBe('no-store');
		});

		it('refuses any other token with 401, on a path that is no route as on one that is', async () => {
			const tokens = {
				'no token': undefined,
				"Twake Pro's token": TWAKE_PRO_TOKEN,
				"the command line's token": both.adminToken,
				'a token that is nearly its own': nearly(DASHBOARD_TOKEN)
			};
			for (const path of [
				'/dashboard/organizations',
				'/dashboard/organizations/acme',
				'/dashboard/nothing',
				'/dashboard'
			]) {
				for (const [who, token] of Object.entries(tokens)) {
					const answer = await callApplication(both, path, token === undefined ? {} : { token });
					expect([who, path, answer.status, answer.body]).toEqual([who, path, 401, UNAUTHORIZED]);
				}
			}
		});

		it('refuses any other token with 401 whatever the method, on the routes that it reads and those that it does not', async () => {
			for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
				for (const path of [
					'/dashboard/organizations',
					'/dashboard/organizations/acme',
					'/dashboard/organizations/acme/bridge'
				]) {
					const answer = await callApplication(both, path, { method, token: TWAKE_PRO_TOKEN });
					expect([method, path, answer.status, answer.body]).toEqual([
						method,
						path,
						401,
						UNAUTHORIZED
					]);
				}
			}
		});

		it('tells a path that is no route 404 to its own token', async () => {
			const answer = await callApplication(both, '/dashboard/nothing', { token: DASHBOARD_TOKEN });

			expect(answer).toMatchObject({ status: 404, body: { error: 'not found' } });
		});

		it('needs no person named to read, and ignores one that is no address', async () => {
			const answer = await callApplication(both, '/dashboard/organizations', {
				token: DASHBOARD_TOKEN,
				actor: 'not an address'
			});

			expect(answer.status).toBe(200);
		});

		it('serves a HEAD that names nobody, as it serves a GET', async () => {
			const answer = await callApplication(both, '/dashboard/organizations', {
				method: 'HEAD',
				token: DASHBOARD_TOKEN
			});

			expect(answer.status).toBe(200);
		});

		it.each(UNUSABLE_ACTORS)(
			'refuses a change that $call, on a path that is no route as on one that is',
			async ({ actor }) => {
				for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
					for (const path of [
						'/dashboard/organizations',
						'/dashboard/organizations/acme',
						'/dashboard/nothing'
					]) {
						const answer = await callApplication(both, path, {
							method,
							token: DASHBOARD_TOKEN,
							...(actor === undefined ? {} : { actor })
						});
						expect([method, path, answer.status, answer.body]).toEqual([
							method,
							path,
							400,
							{ error: 'actor required' }
						]);
					}
				}
			}
		);

		it('lets a change that names its person reach the routes, where it finds none that the dashboard may call', async () => {
			const answer = await callApplication(both, '/dashboard/organizations', {
				method: 'POST',
				token: DASHBOARD_TOKEN,
				actor: encodeURIComponent(ACTOR)
			});

			expect(answer).toMatchObject({ status: 404, body: { error: 'not found' } });
		});

		it('is not served on a platform that has no token for it', async () => {
			const answer = await callApplication(twakeProOnly, '/dashboard/organizations', {
				token: DASHBOARD_TOKEN
			});

			expect(answer.status).toBe(404);
			expect(answer.body).not.toEqual(UNAUTHORIZED);
		});
	});

	describe('Twake Pro', () => {
		it('refuses any other token with 401, a person named or not, on a path that is no route as on one that is', async () => {
			const tokens = {
				'no token': undefined,
				"the Twake dashboard's token": DASHBOARD_TOKEN,
				"the command line's token": both.adminToken,
				'a token that is nearly its own': nearly(TWAKE_PRO_TOKEN)
			};
			for (const path of [
				'/twake-pro/organizations/acme',
				'/twake-pro/organizations/acme/tenants',
				'/twake-pro/nothing',
				'/twake-pro'
			]) {
				for (const [who, token] of Object.entries(tokens)) {
					for (const actor of [undefined, ACTOR]) {
						const answer = await callApplication(both, path, {
							...(token === undefined ? {} : { token }),
							...(actor === undefined ? {} : { actor })
						});
						expect([who, path, answer.status, answer.body]).toEqual([who, path, 401, UNAUTHORIZED]);
					}
				}
			}
		});

		it('refuses any other token with 401 whatever the method, a person named or not', async () => {
			for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
				for (const path of [
					'/twake-pro/organizations/acme',
					'/twake-pro/organizations/acme/allowlist'
				]) {
					for (const actor of [undefined, encodeURIComponent(ACTOR)]) {
						const answer = await callApplication(both, path, {
							method,
							token: DASHBOARD_TOKEN,
							...(actor === undefined ? {} : { actor })
						});
						expect([method, path, answer.status, answer.body]).toEqual([
							method,
							path,
							401,
							UNAUTHORIZED
						]);
					}
				}
			}
		});

		it.each(UNUSABLE_ACTORS)(
			'refuses a call that $call, whatever it asks for',
			async ({ actor }) => {
				for (const path of [
					'/twake-pro/organizations/acme',
					'/twake-pro/organizations/acme/allowlist',
					'/twake-pro/nothing'
				]) {
					const answer = await callApplication(both, path, {
						token: TWAKE_PRO_TOKEN,
						...(actor === undefined ? {} : { actor })
					});
					expect([path, answer.status, answer.body]).toEqual([
						path,
						400,
						{ error: 'actor required' }
					]);
				}
			}
		);

		it('lets nobody in to an organization while the platform has no directory to ask', async () => {
			const answer = await callApplication(both, '/twake-pro/organizations/acme', {
				token: TWAKE_PRO_TOKEN,
				actor: encodeURIComponent(ACTOR)
			});

			expect(answer).toMatchObject({ status: 403, body: { error: 'forbidden' } });
		});

		it('tells a path that is no route 404 to its own token and a person it names', async () => {
			const answer = await callApplication(both, '/twake-pro/nothing', {
				token: TWAKE_PRO_TOKEN,
				actor: encodeURIComponent(ACTOR)
			});

			expect(answer).toMatchObject({ status: 404, body: { error: 'not found' } });
		});

		it('is not served on a platform that has no token for it', async () => {
			const answer = await callApplication(dashboardOnly, '/twake-pro/organizations/acme', {
				token: TWAKE_PRO_TOKEN,
				actor: encodeURIComponent(ACTOR)
			});

			expect(answer.status).toBe(404);
			expect(answer.body).not.toEqual(UNAUTHORIZED);
		});
	});

	// docs/applications-api.md: the router answers these two before any hook reads a token.
	describe("the server's own router", () => {
		it('answers a malformed percent-encoding with 400 on any path, whoever calls', async () => {
			for (const platform of [both, dashboardOnly, twakeProOnly]) {
				for (const path of [
					'/dashboard/organizations/%E0%A4%A',
					'/twake-pro/organizations/%E0%A4%A',
					'/api/bridges/%E0%A4%A'
				]) {
					const answer = await callApplication(platform, path);
					expect([path, answer.status]).toEqual([path, 400]);
				}
			}
		});

		it('answers a parameter of more than 100 characters with 414 under a prefix that is served, and 404 under one that is not', async () => {
			const tooLong = `/organizations/${'a'.repeat(101)}`;
			for (const path of [`/dashboard${tooLong}`, `/twake-pro${tooLong}`]) {
				expect([path, (await callApplication(both, path)).status]).toEqual([path, 414]);
			}
			expect((await callApplication(twakeProOnly, `/dashboard${tooLong}`)).status).toBe(404);
			expect((await callApplication(dashboardOnly, `/twake-pro${tooLong}`)).status).toBe(404);
		});
	});

	describe("the command line's API and the public listener", () => {
		it("answers the command line's token as before, and takes neither application's", async () => {
			const own = await both.callApi('GET', '/bridges');
			const dashboard = await both.callApi('GET', '/bridges', undefined, {
				authorization: `Bearer ${DASHBOARD_TOKEN}`
			});
			const twakePro = await both.callApi('GET', '/bridges', undefined, {
				authorization: `Bearer ${TWAKE_PRO_TOKEN}`
			});

			expect(own).toEqual({ status: 200, body: { bridges: [] } });
			expect([dashboard.status, twakePro.status]).toEqual([401, 401]);
		});

		it('serves neither application on the public listener', async () => {
			const dashboard = await fetch(`${both.publicUrl}/dashboard/organizations`, {
				headers: { authorization: `Bearer ${DASHBOARD_TOKEN}` }
			});
			const twakePro = await fetch(`${both.publicUrl}/twake-pro/organizations/acme`, {
				headers: { authorization: `Bearer ${TWAKE_PRO_TOKEN}`, 'x-actor': ACTOR }
			});

			expect([dashboard.status, twakePro.status]).toEqual([404, 404]);
		});

		it('writes no token to its logs', () => {
			for (const platform of [both, dashboardOnly, twakeProOnly]) {
				expect(platform.findLogViolations()).toEqual([]);
			}
		});
	});
});
