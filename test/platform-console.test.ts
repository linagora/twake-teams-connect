import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	startFakeSso,
	type FakePerson,
	type FakeSso,
	type SignInOptions
} from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

// The platform admin's address is written in lowercase in the setting, as the SSO exports addresses
// in whatever case a directory holds them.
const ADMIN: FakePerson = { email: 'Ada.Admin@linagora.test', name: 'Ada Admin' };
const OTHER: FakePerson = { email: 'olive.other@example.test', name: 'Olive Other' };
// Signs out of Twake, so that no other test signs them in.
const LEAVER: FakePerson = { email: 'lea.leaver@example.test', name: 'Léa Leaver' };

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

interface Answer {
	readonly status: number;
	readonly headers: Headers;
	readonly body: unknown;
}

describe("the platform's console API", () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	// An access token as the SSO issues it, which the platform must never log.
	const signIn = (person: FakePerson, options?: SignInOptions) => {
		const signedIn = sso.signIn(person, options);
		platform.logGuard.addCanary(signedIn.accessToken);
		return signedIn;
	};
	const callApi = async (
		path: string,
		headers: Record<string, string> = {},
		method = 'GET',
		body?: URLSearchParams
	): Promise<Answer> => {
		const answer = await fetch(`${platform.publicUrl}/console/api${path}`, {
			method,
			headers: body === undefined ? headers : { ...headers, ...FORM },
			body
		});
		const text = await answer.text();
		return {
			status: answer.status,
			headers: answer.headers,
			body: text === '' ? null : (JSON.parse(text) as unknown)
		};
	};
	const callWith = (accessToken: string, path = '/me', method = 'GET'): Promise<Answer> =>
		callApi(path, { authorization: `Bearer ${accessToken}` }, method);
	// What the SSO posts when a session ends, as a form.
	const postLogoutToken = (logoutToken: string): Promise<Answer> =>
		callApi('/backchannel-logout', {}, 'POST', new URLSearchParams({ logout_token: logoutToken }));

	beforeAll(async () => {
		sso = await startFakeSso();
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: ['ada.admin@linagora.test'] }
		});
	}, 120_000);

	afterEach(() => {
		sso.setAvailable(true);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('tells a platform admin their roles, however the SSO writes their address', async () => {
		const { accessToken } = signIn(ADMIN);

		const answer = await callWith(accessToken);

		expect(answer.status).toBe(200);
		expect(answer.body).toEqual({
			subject: ADMIN.email,
			email: ADMIN.email,
			name: ADMIN.name,
			roles: ['platform-admin'],
			organizations: []
		});
		expect(answer.headers.get('cache-control')).toBe('no-store');
		expect(answer.headers.get('content-security-policy')).toContain("default-src 'none'");
		expect(answer.headers.get('x-content-type-options')).toBe('nosniff');
		expect(answer.headers.get('access-control-allow-origin')).toBeNull();
	});

	it('tells anyone else the SSO vouches for that they have no role', async () => {
		const { accessToken } = signIn(OTHER);

		const answer = await callWith(accessToken);

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({ email: OTHER.email, name: OTHER.name, roles: [] });
	});

	it('refuses a request without an access token, with another scheme, or with one the SSO does not know', async () => {
		const { accessToken } = signIn(ADMIN);

		const without = await callApi('/me');
		const basic = await callApi('/me', { authorization: `Basic ${accessToken}` });
		const unknown = await callWith('not-an-access-token-the-sso-issued');

		expect(without.status).toBe(401);
		expect(without.headers.get('www-authenticate')).toBe('Bearer');
		expect(basic.status).toBe(401);
		expect(unknown.status).toBe(401);
		expect(unknown.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
		expect(unknown.body).toEqual({ error: 'unauthorized' });
	});

	it("refuses an access token that the SSO's introspection and userinfo do not both vouch for", async () => {
		const forAnotherClient = signIn(ADMIN, { audience: 'another-client' });
		const forSeveralClients = signIn(ADMIN, { audience: ['another-client', sso.consoleClientId] });
		const ended = signIn(ADMIN, { lifetimeSeconds: -10 });
		const revoked = signIn(ADMIN);
		sso.revokeToken(revoked.accessToken);
		const withoutSession = signIn(ADMIN, { omitClaims: ['sid'] });
		const withoutAddress = signIn(ADMIN, { omitClaims: ['email'] });
		// Introspection and userinfo both tell who the token stands for, and agree on it.
		const ofAnotherSubject = signIn(ADMIN, { introspectedSubject: 'another-subject' });

		const answers = await Promise.all(
			[forAnotherClient, ended, revoked, withoutSession, withoutAddress, ofAnotherSubject].map(
				({ accessToken }) => callWith(accessToken)
			)
		);
		// A token whose audience holds the console's client, among others, is the console's.
		const several = await callWith(forSeveralClients.accessToken);

		expect(answers.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401, 401]);
		expect(several.status).toBe(200);
	});

	it('answers 503 while the SSO does not answer, and works again once it does', async () => {
		const { accessToken } = signIn(ADMIN);
		sso.setAvailable(false);

		const whileDown = await callWith(accessToken);
		sso.setAvailable(true);
		const afterwards = await callWith(accessToken);

		expect(whileDown.status).toBe(503);
		expect(whileDown.body).toEqual({ error: 'unavailable' });
		expect(afterwards.status).toBe(200);
	});

	it('asks the SSO about an access token once while it trusts it', async () => {
		const { accessToken } = signIn(ADMIN);
		const before = sso.introspections;

		await Promise.all([callWith(accessToken), callWith(accessToken), callWith(accessToken)]);
		await callWith(accessToken);

		expect(sso.introspections - before).toBe(1);
	});

	it('refuses a bearer that cannot be an access token without asking the SSO', async () => {
		const before = sso.introspections;

		const answers = await Promise.all(
			['%41', 'a;b', '"quoted"', '<script>', 'a'.repeat(9_000)].map((bearer) => callWith(bearer))
		);

		expect(answers.map(({ status }) => status)).toEqual([401, 401, 401, 401, 401]);
		expect(answers.map(({ headers }) => headers.get('www-authenticate'))).toEqual(
			Array.from({ length: 5 }, () => 'Bearer error="invalid_token"')
		);
		expect(sso.introspections).toBe(before);
	});

	it('asks the SSO once about an access token it refused, however often it comes again', async () => {
		const before = sso.introspections;
		const unknown = 'a-token-that-the-sso-never-issued';

		const statuses: number[] = [];
		for (let call = 0; call < 5; call += 1) statuses.push((await callWith(unknown)).status);

		expect(statuses).toEqual([401, 401, 401, 401, 401]);
		expect(sso.introspections - before).toBe(1);
	});

	it('answers an unknown path of the API with 404 and no page', async () => {
		const { accessToken } = signIn(ADMIN);

		const answer = await callWith(accessToken, '/no-such-route');

		expect(answer.status).toBe(404);
		expect(answer.body).toEqual({ error: 'not found' });
	});

	describe('when a session ends', () => {
		// The SSO's access tokens outlive its sessions: only what it posts tells the platform.
		it("ends the sessions the SSO's back-channel logout names, and no other", async () => {
			const first = signIn(ADMIN);
			const sameSession = signIn(ADMIN, { sessionId: first.sessionId });
			const second = signIn(ADMIN);
			const before = await Promise.all(
				[first, sameSession, second].map(({ accessToken }) => callWith(accessToken))
			);

			const logoutStatus = await sso.endSession(first.sessionId);
			const after = await Promise.all(
				[first, sameSession, second].map(({ accessToken }) => callWith(accessToken))
			);

			expect(before.map(({ status }) => status)).toEqual([200, 200, 200]);
			expect(logoutStatus).toBe(200);
			expect(after.map(({ status }) => status)).toEqual([401, 401, 200]);
		});

		it('ends every session of a person who signs out of Twake', async () => {
			const sessions = [signIn(LEAVER), signIn(LEAVER)];
			const bystander = signIn(ADMIN);

			const statuses = await sso.endSessions(LEAVER.email);
			const answers = await Promise.all(
				[...sessions, bystander].map(({ accessToken }) => callWith(accessToken))
			);

			expect(statuses).toEqual([200, 200]);
			expect(answers.map(({ status }) => status)).toEqual([401, 401, 200]);
		});

		it('refuses a logout token that the SSO did not sign for the console, and ends nothing', async () => {
			const { accessToken, sessionId } = signIn(ADMIN);
			const forged = [
				await sso.makeLogoutToken({ sessionId, signedWithAnotherKey: true }),
				await sso.makeLogoutToken({ sessionId, audience: 'another-client' }),
				await sso.makeLogoutToken({ sessionId, issuer: 'https://another-sso.example.test' }),
				await sso.makeLogoutToken({ sessionId, omitEvents: true }),
				await sso.makeLogoutToken({ sessionId, omitSessionId: true }),
				await sso.makeLogoutToken({ sessionId: '' }),
				await sso.makeLogoutToken({ sessionId, events: { [BACKCHANNEL_LOGOUT_EVENT]: null } }),
				await sso.makeLogoutToken({ sessionId, events: { 'another-event': {} } }),
				await sso.makeLogoutToken({ sessionId, nonce: 'an-id-token-has-one' }),
				await sso.makeLogoutToken({ sessionId, expiresInSeconds: -60 }),
				'not-a-token'
			];

			const answers = await Promise.all(forged.map((logoutToken) => postLogoutToken(logoutToken)));
			const withoutToken = await callApi('/backchannel-logout', {}, 'POST');

			expect(answers.map(({ status }) => status)).toEqual(forged.map(() => 400));
			expect(answers[0]?.body).toEqual({ error: 'invalid_request' });
			expect(withoutToken.status).toBe(400);
			expect((await callWith(accessToken)).status).toBe(200);
		});

		it('answers a valid logout token with 200 and nothing to keep', async () => {
			const logoutToken = await sso.makeLogoutToken({ sessionId: 'a-session-nobody-holds' });

			const answer = await postLogoutToken(logoutToken);

			expect(answer.status).toBe(200);
			expect(answer.headers.get('cache-control')).toBe('no-store');
			expect(answer.body).toBeNull();
		});

		it('ends the access token of a person who signs out of the console, at once', async () => {
			const { accessToken, sessionId } = signIn(ADMIN);
			const anotherSession = signIn(ADMIN);
			// The platform trusts the token already, and the SSO still takes it for active.
			expect((await callWith(accessToken)).status).toBe(200);

			const withoutToken = await callApi('/logout', {}, 'POST');
			const signedOut = await callWith(accessToken, '/logout', 'POST');
			const after = await callWith(accessToken);

			expect(withoutToken.status).toBe(401);
			expect(signedOut.status).toBe(204);
			expect(after.status).toBe(401);
			expect((await callWith(anotherSession.accessToken)).status).toBe(200);
			// The session is the SSO's, and its logout may wait for the person's confirmation: a person
			// who signs in again, in the same session, is let in, rather than refused for a day.
			const again = signIn(ADMIN, { sessionId });
			expect((await callWith(again.accessToken)).status).toBe(200);
		});

		it('remembers what ended when the platform starts again', async () => {
			const signedOut = signIn(ADMIN);
			const endedSession = signIn(ADMIN);
			const lasting = signIn(ADMIN);
			expect((await callWith(signedOut.accessToken)).status).toBe(200);
			await callWith(signedOut.accessToken, '/logout', 'POST');
			await sso.endSession(endedSession.sessionId);

			await platform.restart();
			const after = await Promise.all(
				[signedOut, endedSession, lasting].map(({ accessToken }) => callWith(accessToken))
			);

			expect(after.map(({ status }) => status)).toEqual([401, 401, 200]);
		}, 120_000);
	});
});

describe("the platform's console settings", () => {
	const ISSUER = 'https://sso.example.test';
	let workplace: FakeWorkplace;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
	}, 120_000);

	afterAll(async () => {
		await workplace?.close();
	});

	interface RefusedSettings {
		readonly refused: string;
		readonly settings: Readonly<Record<string, string>>;
		readonly key: string;
		readonly problem: string;
	}

	// The platform names the setting and what is wrong with it, never its value.
	it.each<RefusedSettings>([
		{
			refused: 'a secret without an issuer',
			settings: { SSO_PLATFORM_CLIENT_SECRET: 'a-secret' },
			key: 'SSO_ISSUER',
			problem: 'Required with SSO_PLATFORM_CLIENT_SECRET'
		},
		{
			refused: 'an issuer without a secret',
			settings: { SSO_ISSUER: ISSUER },
			key: 'SSO_PLATFORM_CLIENT_SECRET',
			problem: 'Required with SSO_ISSUER'
		},
		{
			refused: 'an issuer that is neither HTTPS nor on the machine itself',
			settings: { SSO_ISSUER: 'http://sso.example.test', SSO_PLATFORM_CLIENT_SECRET: 'a-secret' },
			key: 'SSO_ISSUER',
			problem: 'Not HTTPS, nor on localhost'
		},
		{
			refused:
				'a secret that holds a percent sign, which an older LemonLDAP would not read as it is',
			settings: { SSO_ISSUER: ISSUER, SSO_PLATFORM_CLIENT_SECRET: 'a%secret' },
			key: 'SSO_PLATFORM_CLIENT_SECRET',
			problem: 'Holds a percent sign or a colon'
		},
		{
			refused: 'a client id that holds a colon, which splits the credentials',
			settings: {
				SSO_ISSUER: ISSUER,
				SSO_PLATFORM_CLIENT_SECRET: 'a-secret',
				SSO_PLATFORM_CLIENT_ID: 'a:client'
			},
			key: 'SSO_PLATFORM_CLIENT_ID',
			problem: 'Holds a percent sign or a colon'
		}
	])(
		'stops at startup on $refused',
		async ({ settings, key, problem }) => {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, { settings })
			).rejects.toThrow(new RegExp(`"key":"${key}","problem":"${problem}"`));
		},
		120_000
	);
});
