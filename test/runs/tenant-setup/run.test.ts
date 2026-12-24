import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { makeAuthorizeUrlAt, SIGN_IN_SCOPES } from '../../../src/product/port.js';
import { getKeyCanary, makeTestCertificate } from '../../harness/certificates.js';
import { makeFakeGraph, type FakeGraph } from './fake-graph.js';
import { startFakeMicrosoft, type FakeMicrosoft, type Person } from './fake-microsoft.js';
import {
	runUntilItEnds,
	startRun,
	type CommandOutput,
	type Run,
	type RunEnv,
	type RunEvent
} from './run-driver.js';
import { ONBOARDING_SCOPES, SETUP_SCOPES } from './scopes.js';

// The run of the tenant setup, as a black box: the script the agent starts, its commands on its
// standard input, what it prints, its results file, and a fake Microsoft at the other end of its
// requests. It proves the wiring: the callback, the state and PKCE, the credential, each call and
// what the results keep. What Microsoft really does, only the run against Microsoft shows.

const GUEST_ADDRESS = 'guest.fixture@fixture.invalid';
const OTHER_GUEST_ADDRESS = 'other.fixture@fixture.invalid';

const onboardingApp = { clientId: crypto.randomUUID(), ...makeTestCertificate() };
const bridgeApp = { clientId: crypto.randomUUID(), ...makeTestCertificate() };

const admin: Person = {
	tenantId: crypto.randomUUID(),
	userId: crypto.randomUUID(),
	displayName: 'Alice Fixture',
	address: 'alice.fixture@fixture.invalid'
};
const guest: Person = {
	tenantId: admin.tenantId,
	userId: crypto.randomUUID(),
	displayName: 'Gabrielle Fixture',
	address: GUEST_ADDRESS
};

function makeAppSettings(): RunEnv {
	return {
		ONBOARDING_MICROSOFT_CLIENT_ID: onboardingApp.clientId,
		ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: onboardingApp.certificatePem,
		ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: onboardingApp.privateKeyPem,
		BRIDGE_MICROSOFT_CLIENT_ID: bridgeApp.clientId,
		BRIDGE_MICROSOFT_CLIENT_CERTIFICATE: bridgeApp.certificatePem,
		BRIDGE_MICROSOFT_CLIENT_PRIVATE_KEY: bridgeApp.privateKeyPem
	};
}

function command(name: string, args: object): string {
	return `${name} ${JSON.stringify(args)}`;
}

function read(event: RunEvent, key: string): string {
	return z.string().parse(event[key]);
}

// The maintainer opens the page the run asked for, signs in or consents there, and the page sends
// their browser back to the run.
async function comeBack(action: RunEvent): Promise<Response> {
	const page = await fetch(read(action, 'url'), { redirect: 'manual' });
	const location = page.headers.get('location');
	if (location === null) throw new Error(`The page sent the browser nowhere (${page.status})`);
	return fetch(location);
}

// A person signs in at the page a command opens, as the maintainer does, at their tenant's address
// as the protocol's commands do: the run takes the tenant of a session from the sign-in's arguments,
// or from the ID token of one that asks to identify the account.
async function signIn(
	run: Run,
	fake: FakeMicrosoft,
	args: object,
	person: Person = admin
): Promise<void> {
	fake.decideNextPage({ kind: 'signs-in', person });
	const started = run.start(
		command('signin', { as: 'the test administrator', tenant: person.tenantId, ...args })
	);
	await comeBack(await started.action);
	await started.done;
}

// Every token and code the fake gave: the access tokens, the ID tokens, the refresh tokens.
function listIssuedSecrets(fake: FakeMicrosoft): string[] {
	return [
		...fake.issuedTokens.flatMap(({ token, idToken, refreshToken }) =>
			[token, idToken, refreshToken].filter((secret): secret is string => secret !== null)
		),
		...fake.issuedCodes
	];
}

function expectNoLeak(run: Run, secrets: readonly string[]): void {
	const everything = run.readEverything();
	expect(secrets.length).toBeGreaterThan(0);
	for (const secret of secrets) {
		expect(secret.length).toBeGreaterThan(8);
		expect(everything).not.toContain(secret);
	}
}

describe('the tenant setup run', () => {
	let run: Run | null = null;
	let fake: FakeMicrosoft | null = null;

	afterEach(async () => {
		// The fake answers its own failures with a 500 and keeps them: none may go unseen.
		const failures = fake?.takeFailures() ?? [];
		await run?.stop();
		await fake?.close();
		run = null;
		fake = null;
		expect(failures).toEqual([]);
	});

	async function begin(): Promise<{ run: Run; fake: FakeMicrosoft; graph: FakeGraph }> {
		fake = await startFakeMicrosoft([
			{
				...onboardingApp,
				redirectUris: ['http://localhost/connect/signin/callback'],
				scopes: SETUP_SCOPES
			},
			{ ...bridgeApp, redirectUris: ['http://localhost/signin/callback'], scopes: SIGN_IN_SCOPES }
		]);
		const graph = makeFakeGraph();
		fake.handleGraph(graph.handler);
		run = await startRun({
			...makeAppSettings(),
			MICROSOFT_AUTHORITY_URL: fake.authorityUrl,
			MICROSOFT_GRAPH_URL: fake.graphUrl
		});
		return { run, fake, graph };
	}

	it('names each command in one line when asked, and ends with its standard input', async () => {
		const { run } = await begin();

		const { events } = await run.command('help');

		const help = events.find(({ type }) => type === 'help');
		const commands = help?.['commands'];
		expect(Array.isArray(commands)).toBe(true);
		expect(commands).toContainEqual({ name: 'help', help: expect.stringMatching(/^[^\n]+$/) });
		expect(await run.end()).toBe(0);
	});

	it("ends at quit while its standard input stays open, as the agent's pipe does", async () => {
		const { run } = await begin();

		run.send('quit');

		const ended = await Promise.race([run.exited(), sleep(10_000).then(() => 'still running')]);
		expect(ended).toBe(0);
	});

	it('signs in at the page the maintainer opens, redeems the code with the certificate and keeps no token', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'signs-in', person: admin });

		const signIn = run.start(
			command('signin', {
				session: 'home-admin',
				app: 'onboarding',
				scopes: 'setup',
				identify: true,
				as: 'the test administrator'
			})
		);
		const action = await signIn.action;
		const page = new URL(read(action, 'url'));
		expect(page.pathname).toBe('/organizations/oauth2/v2.0/authorize');
		expect(Object.fromEntries(page.searchParams)).toMatchObject({
			client_id: onboardingApp.clientId,
			response_type: 'code',
			response_mode: 'query',
			code_challenge_method: 'S256',
			redirect_uri: `http://localhost:${run.callbackPort}/connect/signin/callback`
		});
		// The account's id comes in an ID token, which an app gets by asking for openid and profile.
		expect(page.searchParams.get('scope')?.split(' ')).toEqual([
			...SETUP_SCOPES,
			'openid',
			'profile'
		]);
		expect(read(action, 'instruction')).toContain('the test administrator');
		await comeBack(action);
		const { results } = await signIn.done;

		// The fake gave a token only for a code redeemed with the certificate's assertion, the PKCE
		// verifier of the challenge and the redirect URI of the sign-in.
		expect(fake.issuedTokens).toHaveLength(1);
		expect(results).toHaveLength(1);
		// The tenant and the account come from the ID token: the access token is opaque to the run,
		// and the record holds what the token answer says it covers, and no claim.
		expect(results[0]).toMatchObject({
			step: 'signin',
			session: 'home-admin',
			tenantId: admin.tenantId,
			ok: true,
			status: 200,
			ids: { userId: admin.userId, appId: onboardingApp.clientId }
		});
		expect(results[0]?.facts).toEqual({
			app: 'onboarding',
			tenant: 'organizations',
			prompt: null,
			redirectPath: '/connect/signin/callback',
			requestedScopes: [...SETUP_SCOPES, 'openid', 'profile'],
			signedInAs: 'the test administrator',
			loginHintSent: false,
			grantedScopes: ['openid', 'profile', ...SETUP_SCOPES],
			identified: true,
			expiresInSeconds: 3599,
			refreshTokenIssued: false
		});
		expect(run.readResults()).toEqual(results);
		const { events } = await run.command('sessions');
		expect(events.find(({ type }) => type === 'sessions')).toMatchObject({
			sessions: [
				{
					name: 'home-admin',
					app: 'onboarding',
					tenantId: admin.tenantId,
					grantedScopes: ['openid', 'profile', ...SETUP_SCOPES]
				}
			]
		});
		expectNoLeak(run, [
			...listIssuedSecrets(fake),
			admin.address,
			admin.displayName,
			getKeyCanary(onboardingApp.privateKeyPem)
		]);
	});

	it('takes the tenant from its arguments and the permissions from the token answer, and no account id unless asked', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'signs-in', person: admin });

		const signIn = run.start(
			command('signin', {
				session: 'home-admin',
				app: 'onboarding',
				tenant: admin.tenantId,
				scopes: 'setup',
				as: 'the test administrator'
			})
		);
		const action = await signIn.action;
		const page = new URL(read(action, 'url'));
		await comeBack(action);
		const { results } = await signIn.done;

		// No openid, so no ID token, whose claims are the only place the run reads an account's id.
		expect(page.searchParams.get('scope')?.split(' ')).toEqual(SETUP_SCOPES);
		expect(results[0]).toMatchObject({
			ok: true,
			tenantId: admin.tenantId,
			ids: { appId: onboardingApp.clientId },
			facts: { identified: false, grantedScopes: SETUP_SCOPES }
		});
		expect(results[0]?.ids).not.toHaveProperty('userId');
	});

	it('asks for the permissions a question is about besides those registered on the app, in one sign-in', async () => {
		const { run, fake } = await begin();
		const extra = 'https://graph.microsoft.com/Team.ReadBasic.All';
		fake.decideNextPage({ kind: 'signs-in', person: admin });

		const signIn = run.start(
			command('signin', {
				session: 'home-admin',
				app: 'onboarding',
				scopes: 'setup',
				plus: [extra],
				prompt: 'consent'
			})
		);
		const action = await signIn.action;
		const page = new URL(read(action, 'url'));
		await comeBack(action);
		const { results } = await signIn.done;

		expect(page.searchParams.get('scope')?.split(' ')).toEqual([...SETUP_SCOPES, extra]);
		expect(page.searchParams.get('prompt')).toBe('consent');
		expect(results[0]).toMatchObject({
			ok: true,
			facts: {
				requestedScopes: [...SETUP_SCOPES, extra],
				grantedScopes: [...SETUP_SCOPES, 'Team.ReadBasic.All']
			}
		});
	});

	it('says whether the permission a question is about is the only one its token carries beyond the basics', async () => {
		const { run, fake } = await begin();
		const permission = 'User.ReadBasic.All';
		const asksFor = {
			app: 'onboarding',
			scopes: [permission],
			prompt: 'consent',
			alone: permission
		};

		await signIn(run, fake, { ...asksFor, session: 'fresh' });
		// A consent given earlier for the setup's permissions, which Entra may put into the token as well: a
		// hypothesis that the run tests, and that the fake plays.
		await signIn(
			run,
			fake,
			{ ...asksFor, session: 'consented' },
			{ ...admin, alreadyConsented: SETUP_SCOPES }
		);
		// The answer names Graph's permissions without its address, and the call names the one asked
		// for with it.
		await signIn(
			run,
			fake,
			{ ...asksFor, session: 'plain', alone: `https://graph.microsoft.com/${permission}` },
			{ ...admin, tokenScopeStyle: 'plain' }
		);
		// An answer without a `scope` tells nothing of the token: the run does not look inside it.
		await signIn(run, fake, { ...asksFor, session: 'silent' }, { ...admin, omitsTokenScope: true });

		const facts = run
			.readResults()
			.map(({ session, facts: recorded }) => ({ session, ...recorded }));
		expect(facts).toEqual([
			expect.objectContaining({
				session: 'fresh',
				grantedScopes: [permission],
				alone: permission,
				beyondBasics: [permission],
				isolated: true
			}),
			expect.objectContaining({
				session: 'consented',
				grantedScopes: SETUP_SCOPES,
				alone: permission,
				beyondBasics: SETUP_SCOPES.filter((scope) => scope !== 'User.Read'),
				isolated: false
			}),
			expect.objectContaining({
				session: 'plain',
				grantedScopes: [permission],
				alone: permission,
				beyondBasics: [permission],
				isolated: true
			}),
			expect.objectContaining({
				session: 'silent',
				grantedScopes: null,
				alone: permission,
				beyondBasics: null,
				isolated: null
			})
		]);
		const { events } = await run.command('sessions');
		expect(events.find(({ type }) => type === 'sessions')).toMatchObject({
			sessions: [{ grantedScopes: [permission] }, {}, {}, { grantedScopes: null }]
		});
	});

	it('tries the sign-in URL of the bridge, with the login hint it sends, and keeps the address in the page alone', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'signs-in', person: guest });

		const started = run.start(
			command('signin', {
				session: 't-guest',
				app: 'bridge',
				tenant: admin.tenantId,
				scopes: 'bridge',
				loginHint: GUEST_ADDRESS,
				as: 'the guest account, whose invitation is pending'
			})
		);
		const action = await started.action;
		const page = new URL(read(action, 'url'));
		// The URL of the bridge's own sign-in for the same tenant, state and code challenge: the run's is it.
		const bridgesUrl = makeAuthorizeUrlAt(fake.authorityUrl, bridgeApp.clientId, {
			tenantId: admin.tenantId,
			redirectUri: `http://localhost:${run.callbackPort}/signin/callback`,
			state: z.string().parse(page.searchParams.get('state')),
			codeChallenge: z.string().parse(page.searchParams.get('code_challenge')),
			loginHint: GUEST_ADDRESS
		});
		expect(page.toString()).toBe(bridgesUrl);
		await comeBack(action);
		const { results } = await started.done;

		expect(fake.requests.find(({ path }) => path.endsWith('/authorize'))?.query).toMatchObject({
			login_hint: GUEST_ADDRESS,
			scope: SIGN_IN_SCOPES.join(' ')
		});
		expect(results[0]).toMatchObject({
			ok: true,
			facts: {
				loginHintSent: true,
				requestedScopes: SIGN_IN_SCOPES,
				// The sign-in asks for offline_access, and the answer carries a refresh token.
				refreshTokenIssued: true
			}
		});
		// The address is in the address the maintainer opens, and in nothing the run keeps or logs.
		const printedWithIt = run.printed.filter((event) =>
			[GUEST_ADDRESS, encodeURIComponent(GUEST_ADDRESS)].some((form) =>
				JSON.stringify(event).includes(form)
			)
		);
		expect(printedWithIt.map(({ type }) => type)).toEqual(['action']);
		const kept = [readFileSync(run.resultsFile, 'utf8'), ...run.logged].join('\n');
		expect(kept).not.toContain(GUEST_ADDRESS);
		expect(kept).not.toContain(encodeURIComponent(GUEST_ADDRESS));
		expectNoLeak(run, [...listIssuedSecrets(fake), guest.displayName]);
	});

	it('answers only the return that carries its state and its path, and goes on waiting', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'signs-in', person: admin });
		const signIn = run.start(
			command('signin', { session: 'home-admin', app: 'onboarding', as: 'the test administrator' })
		);
		const action = await signIn.action;
		const state = new URL(read(action, 'url')).searchParams.get('state');
		const callback = `http://127.0.0.1:${run.callbackPort}/connect/signin/callback`;

		const strangers = await Promise.all([
			fetch(`${callback}?state=another&code=stolen-one`),
			fetch(`${callback}?code=stolen-two`),
			fetch(`http://127.0.0.1:${run.callbackPort}/elsewhere?state=${state}&code=stolen-three`)
		]);
		await comeBack(action);
		const { results } = await signIn.done;
		const replay = await fetch(`${callback}?state=${state}&code=stolen-four`);

		expect(strangers.map(({ status }) => status)).toEqual([404, 404, 404]);
		expect(replay.status).toBe(404);
		expect(results[0]).toMatchObject({ ok: true });
		// Only the code the page gave was redeemed.
		expect(fake.requests.filter(({ path }) => path.endsWith('/token'))).toHaveLength(1);
	});

	it('records a refusal of the page by its codes and ids, with none of the words Microsoft puts in it', async () => {
		const { run, fake } = await begin();
		const traceId = crypto.randomUUID();
		const correlationId = crypto.randomUUID();
		fake.decideNextPage({
			kind: 'refuses',
			error: 'access_denied',
			description:
				`AADSTS50020: User account '${admin.address}' from identity provider 'https://sts.windows.net/${admin.tenantId}/' ` +
				`does not exist in tenant 'Fixture Tenant' and cannot access the application '${onboardingApp.clientId}'(Fixture App) in that tenant.\r\n` +
				`Trace ID: ${traceId}\r\nCorrelation ID: ${correlationId}\r\nTimestamp: 2026-12-23 10:00:00Z`
		});
		// An error that is not an OAuth code may be any text, a name or an address included.
		fake.decideNextPage({
			kind: 'refuses',
			error: `${admin.displayName} refused for ${admin.address}`,
			description: 'AADSTS90000: Fixture words.'
		});

		const signIn = run.start(
			command('signin', {
				session: 'guest',
				app: 'bridge',
				tenant: admin.tenantId,
				as: 'the guest'
			})
		);
		await comeBack(await signIn.action);
		const { results } = await signIn.done;
		const odd = run.start(
			command('signin', { session: 'odd', app: 'bridge', tenant: admin.tenantId, as: 'the guest' })
		);
		await comeBack(await odd.action);
		const { results: oddResults } = await odd.done;

		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({
			step: 'signin',
			ok: false,
			status: null,
			errorCode: 'access_denied',
			errorCodes: [50020],
			requestId: traceId,
			ids: { correlationId }
		});
		expect(results[0]).not.toHaveProperty('description');
		expect(oddResults[0]).toMatchObject({
			ok: false,
			errorCode: '<withheld>',
			errorCodes: [90000]
		});
		const { events } = await run.command('sessions');
		expect(events.find(({ type }) => type === 'sessions')).toMatchObject({ sessions: [] });
		expectNoLeak(run, [
			admin.address,
			admin.displayName,
			'Fixture Tenant',
			'Fixture App',
			'does not exist in tenant',
			'Fixture words'
		]);
	});

	it('records a refusal of the token endpoint and keeps no session', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'signs-in', person: admin });
		fake.refuseNextToken({
			error: 'invalid_grant',
			description: `AADSTS70008: The code for ${admin.address} has expired.`,
			codes: [70008]
		});

		const signIn = run.start(
			command('signin', { session: 'home-admin', app: 'onboarding', as: 'the test administrator' })
		);
		await comeBack(await signIn.action);
		const { results } = await signIn.done;

		expect(results[0]).toMatchObject({
			ok: false,
			status: 400,
			errorCode: 'invalid_grant',
			errorCodes: [70008],
			tenantId: null
		});
		const { events } = await run.command('sessions');
		expect(events.find(({ type }) => type === 'sessions')).toMatchObject({ sessions: [] });
		expectNoLeak(run, [admin.address, ...fake.issuedCodes]);
	});

	it('ends the wait for a page nobody comes back from, at an abort or after its time', async () => {
		const { run } = await begin();

		const aborted = run.start(
			command('signin', { session: 'one', app: 'onboarding', as: 'nobody' })
		);
		await aborted.action;
		run.send('abort');
		const timedOut = run.start(
			command('signin', { session: 'two', app: 'onboarding', as: 'nobody', timeoutSeconds: 1 })
		);
		await timedOut.action;

		expect((await aborted.done).results).toEqual([
			expect.objectContaining({ session: 'one', ok: false, failure: 'aborted' })
		]);
		expect((await timedOut.done).results).toEqual([
			expect.objectContaining({ session: 'two', ok: false, failure: 'timeout' })
		]);
	});

	it('sends the maintainer to the admin consent page and records where it sends the browser back', async () => {
		const { run, fake } = await begin();
		fake.decideNextPage({ kind: 'consents', tenantId: admin.tenantId });

		const consent = run.start(
			command('consent', { app: 'onboarding', as: "the trial's Global Administrator" })
		);
		const action = await consent.action;
		const page = new URL(read(action, 'url'));
		expect(page.pathname).toBe('/organizations/v2.0/adminconsent');
		expect(Object.fromEntries(page.searchParams)).toMatchObject({
			client_id: onboardingApp.clientId,
			scope: 'https://graph.microsoft.com/.default',
			redirect_uri: `http://localhost:${run.callbackPort}/connect/signin/callback`
		});
		await comeBack(action);
		const { results } = await consent.done;

		expect(results).toEqual([
			expect.objectContaining({
				step: 'consent',
				ok: true,
				tenantId: admin.tenantId,
				facts: {
					app: 'onboarding',
					tenant: 'organizations',
					redirectPath: '/connect/signin/callback',
					requestedScopes: ['https://graph.microsoft.com/.default'],
					signedInAs: "the trial's Global Administrator",
					adminConsent: 'True'
				}
			})
		]);
	});

	it('takes a consent for given only where no error came with it, since the error answer carries admin_consent too', async () => {
		const { run, fake } = await begin();
		const traceId = crypto.randomUUID();
		fake.decideNextPage({
			kind: 'refuses',
			error: 'access_denied',
			adminConsent: 'True',
			description: `AADSTS65004: ${admin.address} declined to consent to access the app.\r\nTrace ID: ${traceId}\r\nTimestamp: 2026-12-23 10:00:00Z`
		});
		fake.decideNextPage({
			kind: 'refuses',
			error: 'consent_required',
			adminConsent: `${admin.address} said so`,
			description: 'AADSTS65001: Fixture words.'
		});
		const declined = run.start(
			command('consent', { app: 'bridge', tenant: admin.tenantId, as: 'the test administrator' })
		);
		await comeBack(await declined.action);
		const odd = run.start(
			command('consent', { app: 'bridge', tenant: admin.tenantId, as: 'the test administrator' })
		);
		await comeBack(await odd.action);

		expect((await declined.done).results).toEqual([
			expect.objectContaining({
				step: 'consent',
				ok: false,
				tenantId: null,
				errorCode: 'access_denied',
				errorCodes: [65004],
				requestId: traceId,
				facts: expect.objectContaining({ adminConsent: 'True' })
			})
		]);
		expect((await odd.done).results).toEqual([
			expect.objectContaining({
				ok: false,
				errorCode: 'consent_required',
				facts: expect.objectContaining({ adminConsent: 'other' })
			})
		]);
		expectNoLeak(run, [admin.address, 'Fixture words']);
	});

	it('records a return path the app never registered as the page that sends the browser nowhere', async () => {
		const { run } = await begin();

		// The consent page of the platform's own callback, which the onboarding app does not list, shows
		// an error page and sends the browser nowhere: the maintainer reads what it says.
		const unregistered = run.start(
			command('consent', {
				app: 'onboarding',
				redirectPath: '/connect/consent/callback',
				as: 'the test administrator'
			})
		);
		const page = await fetch(read(await unregistered.action, 'url'), { redirect: 'manual' });
		run.send('abort');
		await unregistered.done;
		const { results } = await run.command(
			command('note', {
				text: `The page said the reply address is not registered, for ${admin.address}`
			})
		);

		expect(page.status).toBe(400);
		expect(run.readResults().map(({ step, ok, failure }) => ({ step, ok, failure }))).toEqual([
			{ step: 'consent', ok: false, failure: 'aborted' },
			{ step: 'note', ok: true, failure: null }
		]);
		expect(results[0]?.facts).toEqual({
			note: 'The page said the reply address is not registered, for <address>'
		});
		expectNoLeak(run, [admin.address]);
	});

	it('keeps a note whole, up to the 500 characters the command takes, and refuses a longer one', async () => {
		const { run } = await begin();
		const words = 'The page listed the permissions and no box for the organization. ';
		const longest = words.repeat(8).slice(0, 500);

		const kept = await run.command(command('note', { text: longest }));
		const refused = await run.command(command('note', { text: `${longest}.` }));

		expect(kept.results[0]?.facts).toEqual({ note: longest.trim() });
		expect(refused.results).toEqual([]);
		expect(refused.events).toContainEqual(expect.objectContaining({ type: 'done', ok: false }));
	});

	it('does the accounts steps with the token of the session it is told, a record for each call', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		const onboardingServiceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: onboardingApp.clientId,
			appRoleAssignmentRequired: false
		});

		const created = await run.command(command('require-assignment', { session: 'home-admin' }));
		const again = await run.command(command('require-assignment', { session: 'home-admin' }));
		const patched = await run.command(
			command('require-assignment', { session: 'home-admin', app: 'onboarding' })
		);
		const absent = await run.command(
			command('find-account', { session: 'home-admin', address: GUEST_ADDRESS })
		);
		const invited = await run.command(
			command('invite', {
				session: 'home-admin',
				address: GUEST_ADDRESS,
				displayName: 'Guest Fixture'
			})
		);
		const guestId = invited.results[0]?.ids['userId'];
		const found = await run.command(
			command('find-account', { session: 'home-admin', address: GUEST_ADDRESS })
		);
		const assigned = await run.command(
			command('assign', { session: 'home-admin', userId: guestId })
		);
		const redemption = await run.command(
			command('redemption-url', { userId: guestId, as: 'the invited guest' })
		);
		const deleted = await run.command(
			command('delete-account', { session: 'home-admin', userId: guestId })
		);

		const bridgeServiceId = created.results[1]?.ids['servicePrincipalId'];
		expect(created.results).toEqual([
			expect.objectContaining({
				step: 'require-assignment',
				call: 'find',
				session: 'home-admin',
				tenantId: admin.tenantId,
				ok: true,
				status: 200,
				requestId: expect.any(String),
				facts: expect.objectContaining({ found: false })
			}),
			expect.objectContaining({
				call: 'create',
				ok: true,
				status: 201,
				ids: { servicePrincipalId: expect.any(String) },
				created: [{ kind: 'servicePrincipal', id: bridgeServiceId }],
				facts: expect.objectContaining({ appRoleAssignmentRequired: true })
			})
		]);
		expect(again.results).toEqual([
			expect.objectContaining({
				call: 'find',
				facts: expect.objectContaining({
					found: true,
					appRoleAssignmentRequired: true,
					changed: false
				})
			})
		]);
		expect(patched.results.map(({ call, status }) => ({ call, status }))).toEqual([
			{ call: 'find', status: 200 },
			{ call: 'require', status: 204 }
		]);
		expect(absent.results[0]).toMatchObject({
			ok: true,
			facts: { by: 'mail', found: false, count: 0 }
		});
		expect(invited.results).toEqual([
			expect.objectContaining({
				step: 'invite',
				ok: true,
				status: 201,
				ids: { userId: expect.any(String) },
				created: [{ kind: 'guest', id: guestId }],
				facts: { status: 'PendingAcceptance', redeemUrlPresent: true }
			})
		]);
		expect(found.results[0]).toMatchObject({
			ids: { userId: guestId },
			facts: { found: true, count: 1 }
		});
		expect(assigned.results.map(({ call, status }) => ({ call, status }))).toEqual([
			{ call: 'find', status: 200 },
			{ call: 'assign-1', status: 201 }
		]);
		expect(deleted.results[0]).toMatchObject({
			step: 'delete-account',
			ok: true,
			status: 204,
			deleted: [{ kind: 'guest', id: guestId }]
		});

		const sent = fake.requests.filter(
			({ path }) => !path.includes('/oauth2/') && !path.includes('adminconsent')
		);
		expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
			'GET /servicePrincipals',
			'POST /servicePrincipals',
			'GET /servicePrincipals',
			'GET /servicePrincipals',
			`PATCH /servicePrincipals/${onboardingServiceId}`,
			'GET /users',
			'POST /invitations',
			'GET /users',
			'GET /servicePrincipals',
			`POST /servicePrincipals/${bridgeServiceId}/appRoleAssignedTo`,
			`DELETE /users/${guestId}`
		]);
		expect(sent.every(({ bearer }) => bearer?.person.userId === admin.userId)).toBe(true);
		expect(sent[0]?.query['$filter']).toBe(`appId eq '${bridgeApp.clientId}'`);
		expect(sent[1]?.body).toEqual({ appId: bridgeApp.clientId, appRoleAssignmentRequired: true });
		expect(sent[4]?.body).toEqual({ appRoleAssignmentRequired: true });
		expect(sent[5]?.query['$filter']).toBe(`mail eq '${GUEST_ADDRESS}'`);
		expect(sent[6]?.body).toEqual({
			invitedUserEmailAddress: GUEST_ADDRESS,
			invitedUserDisplayName: 'Guest Fixture',
			inviteRedirectUrl: `https://myapps.microsoft.com/?tenantid=${admin.tenantId}`,
			sendInvitationMessage: false
		});
		expect(sent[9]?.body).toEqual({
			principalId: guestId,
			resourceId: bridgeServiceId,
			appRoleId: '00000000-0000-0000-0000-000000000000'
		});

		// The redemption URL the invitation gave is shown where the maintainer is asked to open it, and
		// nowhere else.
		const [redemptionUrl] = graph.redemptionUrls;
		expect(redemption.events.find(({ type }) => type === 'action')).toMatchObject({
			url: redemptionUrl,
			instruction: expect.stringContaining('the invited guest')
		});
		const kept = JSON.stringify(run.readResults()) + run.logged.join('\n');
		expect(redemptionUrl).toBeDefined();
		expect(kept).not.toContain(redemptionUrl ?? '');
		expect(
			run.printed.filter((event) => JSON.stringify(event).includes(redemptionUrl ?? ''))
		).toHaveLength(1);
		expectNoLeak(run, [...listIssuedSecrets(fake), admin.address, GUEST_ADDRESS, 'Guest Fixture']);
	});

	it('assigns again for a short time where Graph refuses an account it has just made, and at that refusal alone', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		await signIn(run, fake, { session: 'reader', app: 'bridge', scopes: 'bridge' });
		const serviceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: bridgeApp.clientId,
			appRoleAssignmentRequired: true
		});
		const userId = crypto.randomUUID();
		const assign = (args: object): Promise<CommandOutput> =>
			run.command(command('assign', { servicePrincipalId: serviceId, userId, ...args }));

		graph.refuseNextAssignments(2);
		const later = await assign({ session: 'home-admin', retrySeconds: 10, intervalSeconds: 1 });
		graph.refuseNextAssignments(100);
		const never = await assign({ session: 'home-admin', retrySeconds: 2, intervalSeconds: 1 });
		const denied = await assign({ session: 'reader', retrySeconds: 10, intervalSeconds: 1 });
		const once = await assign({ session: 'home-admin', retrySeconds: 0 });

		// Each try has its record, and only the one Graph accepted made an assignment.
		expect(
			later.results.map(({ call, status, errorCode }) => ({ call, status, errorCode }))
		).toEqual([
			{ call: 'assign-1', status: 400, errorCode: 'Request_BadRequest' },
			{ call: 'assign-2', status: 400, errorCode: 'Request_BadRequest' },
			{ call: 'assign-3', status: 201, errorCode: null }
		]);
		expect(later.results.map(({ created }) => created?.length ?? 0)).toEqual([0, 0, 1]);
		// The wait is bounded: two seconds a second apart are three tries, and all refused.
		expect(never.results.length).toBeGreaterThanOrEqual(2);
		expect(never.results.length).toBeLessThanOrEqual(4);
		expect(never.results.every(({ status }) => status === 400)).toBe(true);
		expect(never.results.every(({ created }) => created === undefined)).toBe(true);
		// Any other refusal is final, and so is the one a wait of no seconds meets.
		expect(denied.results).toEqual([
			expect.objectContaining({
				call: 'assign-1',
				status: 403,
				errorCode: 'Authorization_RequestDenied'
			})
		]);
		expect(once.results).toEqual([expect.objectContaining({ call: 'assign-1', status: 400 })]);
	});

	it('finds the service principal an app has in the tenant without taking a refusal for an absence', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		await signIn(run, fake, { session: 'reader', app: 'bridge', scopes: 'bridge' });

		const absent = await run.command(command('find-app', { session: 'home-admin', app: 'bridge' }));
		const serviceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: bridgeApp.clientId,
			appRoleAssignmentRequired: true
		});
		const present = await run.command(
			command('find-app', { session: 'home-admin', app: 'bridge' })
		);
		const refused = await run.command(command('find-app', { session: 'reader', app: 'bridge' }));
		const refusedRequire = await run.command(
			command('require-assignment', { session: 'reader', app: 'bridge' })
		);
		const refusedAssign = await run.command(
			command('assign', { session: 'reader', userId: crypto.randomUUID() })
		);

		expect(absent.results).toEqual([
			expect.objectContaining({
				step: 'find-app',
				session: 'home-admin',
				tenantId: admin.tenantId,
				ok: true,
				status: 200,
				ids: {},
				facts: { app: 'bridge', found: false, appRoleAssignmentRequired: null }
			})
		]);
		expect(present.results[0]).toMatchObject({
			ids: { servicePrincipalId: serviceId },
			facts: { app: 'bridge', found: true, appRoleAssignmentRequired: true }
		});
		// A refusal is not an absence: the record does not say the app has no service principal.
		expect(refused.results[0]).toMatchObject({
			ok: false,
			status: 403,
			errorCode: 'Authorization_RequestDenied',
			facts: { app: 'bridge', found: null, appRoleAssignmentRequired: null }
		});
		expect(refusedRequire.results).toEqual([
			expect.objectContaining({
				step: 'require-assignment',
				call: 'find',
				ok: false,
				status: 403,
				facts: expect.objectContaining({ found: null })
			})
		]);
		expect(refusedAssign.results).toEqual([
			expect.objectContaining({
				step: 'assign',
				call: 'find',
				ok: false,
				status: 403,
				facts: { app: 'bridge', found: null }
			})
		]);
		// Nothing but reads: no call of the three commands changed the service principal.
		const reads = fake.requests.filter(({ path }) => path === '/servicePrincipals');
		expect(reads.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET', 'GET', 'GET']);
		expect(reads[0]?.query['$filter']).toBe(`appId eq '${bridgeApp.clientId}'`);
	});

	it('reads whether an account is a guest and whether its invitation is still pending, and keeps nothing else of it', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		const invited = await run.command(
			command('invite', {
				session: 'home-admin',
				address: OTHER_GUEST_ADDRESS,
				displayName: 'Pending Guest'
			})
		);
		const guestId = z.string().parse(invited.results[0]?.ids['userId']);

		const pending = await run.command(
			command('account-state', { session: 'home-admin', userId: guestId })
		);
		graph.acceptInvitation(guestId);
		const accepted = await run.command(
			command('account-state', { session: 'home-admin', userId: guestId })
		);
		const unknown = await run.command(
			command('account-state', { session: 'home-admin', userId: crypto.randomUUID() })
		);

		expect(pending.results).toEqual([
			expect.objectContaining({
				step: 'account-state',
				session: 'home-admin',
				tenantId: admin.tenantId,
				ok: true,
				status: 200,
				requestId: expect.any(String),
				ids: { userId: guestId },
				facts: { userType: 'Guest', externalUserState: 'PendingAcceptance', accountEnabled: true }
			})
		]);
		expect(accepted.results[0]).toMatchObject({
			facts: { userType: 'Guest', externalUserState: 'Accepted', accountEnabled: true }
		});
		expect(unknown.results[0]).toMatchObject({
			ok: false,
			status: 404,
			errorCode: 'Request_ResourceNotFound',
			facts: {}
		});
		const reads = fake.requests.filter(
			({ method, path }) => method === 'GET' && /^\/users\//.test(path)
		);
		expect(reads[0]).toMatchObject({
			path: `/users/${guestId}`,
			query: { $select: 'id,userType,externalUserState,accountEnabled' }
		});
		expect(reads[0]?.bearer?.person.userId).toBe(admin.userId);
		expectNoLeak(run, [
			...listIssuedSecrets(fake),
			admin.address,
			OTHER_GUEST_ADDRESS,
			'Pending Guest'
		]);
	});

	it('creates the guests team, follows its operation with the session that may, and reads and adds its members', async () => {
		const { run, fake } = await begin();
		const guestId = crypto.randomUUID();
		await signIn(run, fake, {
			session: 'home-admin',
			app: 'onboarding',
			scopes: 'setup',
			identify: true
		});
		await signIn(run, fake, {
			session: 'operation-reader',
			app: 'onboarding',
			scopes: ['TeamSettings.Read.All']
		});

		const made = await run.command(
			command('create-team', { session: 'home-admin', name: 'Guests Fixture' })
		);
		const teamId = made.results[0]?.ids['teamId'];
		const operationId = made.results[0]?.ids['operationId'];
		const refused = await run.command(
			command('team-operation', { session: 'home-admin', teamId, operationId })
		);
		const followed = await run.command(
			command('team-operation', {
				session: 'operation-reader',
				teamId,
				operationId,
				waitSeconds: 10,
				intervalSeconds: 1
			})
		);
		const before = await run.command(command('team-members', { session: 'home-admin', teamId }));
		const added = await run.command(
			command('add-to-team', { session: 'home-admin', teamId, userId: guestId, roles: ['guest'] })
		);
		const after = await run.command(command('team-members', { session: 'home-admin', teamId }));

		expect(made.results).toEqual([
			expect.objectContaining({
				step: 'create-team',
				ok: true,
				status: 202,
				location: `/teams('${teamId}')/operations('${operationId}')`,
				ids: { teamId: expect.any(String), operationId: expect.any(String) },
				created: [{ kind: 'team', id: teamId }]
			})
		]);
		expect(refused.results).toEqual([
			expect.objectContaining({
				step: 'team-operation',
				session: 'home-admin',
				ok: false,
				status: 403,
				errorCode: 'Authorization_RequestDenied'
			})
		]);
		expect(
			followed.results.map(({ call, session, status, facts }) => ({ call, session, status, facts }))
		).toEqual([
			{
				call: 'poll-1',
				session: 'operation-reader',
				status: 200,
				facts: { operationStatus: 'inProgress' }
			},
			{
				call: 'poll-2',
				session: 'operation-reader',
				status: 200,
				facts: { operationStatus: 'succeeded' }
			}
		]);
		// The team's owner is the account that made it, which the sign-in's ID token named.
		const signedInUser = run.readResults()[0]?.ids['userId'];
		expect(signedInUser).toBe(admin.userId);
		expect(before.results[0]).toMatchObject({
			ok: true,
			ids: { owners: [signedInUser], members: [] },
			facts: { count: 1 }
		});
		expect(added.results[0]).toMatchObject({ step: 'add-to-team', ok: true, status: 201 });
		expect(after.results[0]).toMatchObject({
			ids: { owners: [admin.userId], members: [guestId] },
			facts: { count: 2 }
		});

		const sent = fake.requests.filter(({ path }) => path.startsWith('/teams'));
		expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
			'POST /teams',
			`GET /teams/${teamId}/operations/${operationId}`,
			`GET /teams/${teamId}/operations/${operationId}`,
			`GET /teams/${teamId}/operations/${operationId}`,
			`GET /teams/${teamId}/members`,
			`POST /teams/${teamId}/members`,
			`GET /teams/${teamId}/members`
		]);
		expect(sent[0]?.body).toEqual({
			'template@odata.bind': "https://graph.microsoft.com/v1.0/teamsTemplates('standard')",
			displayName: 'Guests Fixture'
		});
		// The session that may follow the operation is the one that made the calls it answered.
		expect(sent.slice(2, 4).map(({ bearer }) => bearer?.scopes)).toEqual([
			['TeamSettings.Read.All'],
			['TeamSettings.Read.All']
		]);
		expect(sent[1]?.bearer?.scopes).toEqual(SETUP_SCOPES);
		expect(sent[5]?.body).toEqual({
			'@odata.type': '#microsoft.graph.aadUserConversationMember',
			roles: ['guest'],
			'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${guestId}')`
		});
		expectNoLeak(run, [...listIssuedSecrets(fake), admin.address, 'Guests Fixture']);
	});

	it('creates a 1:1 chat without keeping its id, and reads any other call it is told to, keeping what it picks', async () => {
		const { run, fake, graph } = await begin();
		const guestId = crypto.randomUUID();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		await signIn(run, fake, { session: 'bridge-admin', app: 'bridge', scopes: 'bridge' });
		const serviceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: bridgeApp.clientId,
			appRoleAssignmentRequired: true
		});

		const chat = await run.command(
			command('create-chat', {
				session: 'bridge-admin',
				members: [
					{ userId: admin.userId, roles: ['owner'] },
					{ userId: guestId, roles: ['guest'] }
				]
			})
		);
		const refused = await run.command(
			command('create-chat', {
				session: 'home-admin',
				members: [
					{ userId: admin.userId, roles: ['owner'] },
					{ userId: guestId, roles: ['guest'] }
				]
			})
		);
		const generic = await run.command(
			command('graph', {
				session: 'home-admin',
				path: `/servicePrincipals/${serviceId}`,
				pick: ['appRoleAssignmentRequired', 'id', 'appId']
			})
		);
		const requestsBeforeWrites = fake.requests.length;
		// A call that changes a tenant has a command of its own, which lists what it made.
		const write = await run.command(
			command('graph', { session: 'home-admin', method: 'DELETE', path: `/users/${guestId}` })
		);

		expect(chat.results).toEqual([
			expect.objectContaining({
				step: 'create-chat',
				session: 'bridge-admin',
				ok: true,
				status: 201,
				// Where the chat is names it with an address, so the file does not keep it.
				location: '<withheld>',
				ids: {},
				facts: { memberCount: 2 }
			})
		]);
		expect(refused.results[0]).toMatchObject({
			ok: false,
			status: 403,
			errorCode: 'Authorization_RequestDenied'
		});
		expect(generic.results).toEqual([
			expect.objectContaining({
				step: 'graph',
				ok: true,
				status: 200,
				facts: {
					path: `/servicePrincipals/${serviceId}`,
					'pick:appRoleAssignmentRequired': true,
					'pick:id': serviceId,
					'pick:appId': bridgeApp.clientId
				}
			})
		]);
		expect(write.results).toEqual([]);
		expect(write.events.find(({ type }) => type === 'error')?.['message']).toMatch(
			/Unrecognized key/
		);
		expect(fake.requests.slice(requestsBeforeWrites)).toEqual([]);
		const posted = fake.requests.find(({ method, path }) => method === 'POST' && path === '/chats');
		expect(posted?.body).toEqual({
			chatType: 'oneOnOne',
			members: [
				{
					'@odata.type': '#microsoft.graph.aadUserConversationMember',
					roles: ['owner'],
					'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${admin.userId}')`
				},
				{
					'@odata.type': '#microsoft.graph.aadUserConversationMember',
					roles: ['guest'],
					'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${guestId}')`
				}
			]
		});
		expect(graph.chatIds).toHaveLength(1);
		expectNoLeak(run, [...graph.chatIds, ...listIssuedSecrets(fake), admin.address]);
	});

	it("keeps a chat it creates under a label, in memory alone, writes the run's own text there and counts what each side reads", async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'guest-link', app: 'bridge', scopes: 'bridge' }, guest);
		await signIn(run, fake, { session: 'member-link', app: 'bridge', scopes: 'bridge' });

		const created = await run.command(
			command('create-chat', {
				session: 'guest-link',
				label: 'one',
				members: [
					{ userId: guest.userId, roles: ['guest'] },
					{ userId: admin.userId, roles: ['owner'] }
				]
			})
		);
		const sent = await run.command(command('send-message', { session: 'guest-link', chat: 'one' }));
		// The member writes in Teams, words the run must never keep.
		const chatId = graph.chatIds[0] ?? '';
		graph.writeInChat(chatId, admin.userId, 'Hello from Teams, says Alice Fixture');
		const readByMember = await run.command(
			command('read-messages', { session: 'member-link', chat: 'one' })
		);
		const answered = await run.command(
			command('send-message', { session: 'member-link', chat: 'one' })
		);
		const readByGuest = await run.command(
			command('read-messages', { session: 'guest-link', chat: 'one' })
		);
		const unknown = await run.command(
			command('send-message', { session: 'guest-link', chat: 'two' })
		);

		expect(created.results[0]).toMatchObject({
			step: 'create-chat',
			status: 201,
			ids: {},
			facts: { memberCount: 2, label: 'one' }
		});
		expect(sent.results[0]).toMatchObject({
			step: 'send-message',
			session: 'guest-link',
			status: 201,
			ok: true,
			ids: {},
			facts: { chat: 'one', number: 1 }
		});
		expect(readByMember.results[0]).toMatchObject({
			step: 'read-messages',
			session: 'member-link',
			status: 200,
			ids: { senders: [admin.userId, guest.userId].sort() },
			facts: { chat: 'one', count: 2, runMessages: 1, otherMessages: 1, events: 0 }
		});
		expect(answered.results[0]).toMatchObject({ status: 201, facts: { chat: 'one', number: 2 } });
		expect(readByGuest.results[0]).toMatchObject({
			facts: { chat: 'one', count: 3, runMessages: 2, otherMessages: 1 }
		});
		expect(unknown.results).toEqual([]);
		expect(unknown.events).toContainEqual(
			expect.objectContaining({ type: 'error', message: expect.stringMatching(/No chat/) })
		);
		expect(
			fake.requests
				.filter(({ method, path }) => method === 'POST' && path.endsWith('/messages'))
				.map(({ path, body }) => ({ path, body }))
		).toEqual([
			{
				// The fake reads a path decoded, as Graph does.
				path: `/chats/${chatId}/messages`,
				body: {
					body: { contentType: 'text', content: 'A message of the tenant setup run, number 1.' }
				}
			},
			{
				path: `/chats/${chatId}/messages`,
				body: {
					body: { contentType: 'text', content: 'A message of the tenant setup run, number 2.' }
				}
			}
		]);
		expectNoLeak(run, [
			...graph.chatIds,
			...graph.messageIds,
			'Hello from Teams',
			...listIssuedSecrets(fake),
			admin.address,
			guest.address
		]);
	});

	it('finds the latest chat of a kind that a member started in Teams, keeps it under a label and writes there', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'guest-link', app: 'bridge', scopes: 'bridge' }, guest);
		const third = crypto.randomUUID();
		const members = [admin.userId, guest.userId, third];
		graph.seedChat(admin.tenantId, {
			chatType: 'group',
			memberIds: members,
			lastUpdatedDateTime: '2027-01-05T10:00:00Z'
		});
		const latest = graph.seedChat(admin.tenantId, {
			chatType: 'group',
			memberIds: members,
			lastUpdatedDateTime: '2027-01-05T11:00:00Z'
		});
		graph.seedChat(admin.tenantId, {
			chatType: 'oneOnOne',
			memberIds: [admin.userId, guest.userId],
			lastUpdatedDateTime: '2027-01-05T12:00:00Z'
		});
		graph.writeInChat(latest, admin.userId, 'A group of three, says Alice Fixture');

		const found = await run.command(
			command('find-chat', { session: 'guest-link', chatType: 'group', label: 'group' })
		);
		const read = await run.command(
			command('read-messages', { session: 'guest-link', chat: 'group' })
		);
		const sent = await run.command(
			command('send-message', { session: 'guest-link', chat: 'group' })
		);
		const none = await run.command(
			command('find-chat', { session: 'guest-link', chatType: 'meeting', label: 'meeting' })
		);

		expect(found.results[0]).toMatchObject({
			step: 'find-chat',
			status: 200,
			ids: {},
			facts: { chatType: 'group', label: 'group', found: true, ofThatType: 2 }
		});
		expect(read.results[0]).toMatchObject({
			ids: { senders: [admin.userId] },
			facts: { chat: 'group', count: 1, runMessages: 0, otherMessages: 1 }
		});
		expect(sent.results[0]).toMatchObject({ status: 201, facts: { chat: 'group', number: 1 } });
		expect(
			fake.requests
				.filter(({ method, path }) => method === 'POST' && path.endsWith('/messages'))
				.map(({ path }) => path)
		).toEqual([`/chats/${latest}/messages`]);
		expect(none.results[0]).toMatchObject({
			facts: { chatType: 'meeting', label: 'meeting', found: false, ofThatType: 0 }
		});
		expectNoLeak(run, [
			...graph.chatIds,
			...graph.messageIds,
			'A group of three',
			...listIssuedSecrets(fake)
		]);
	});

	it('keeps the Location of a creation or of an accepted call, in the shape of an id path, and no other', async () => {
		const { run, fake } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		const operation = `/teams('${crypto.randomUUID()}')/operations('${crypto.randomUUID()}')`;
		const probes: Readonly<Record<string, { status: number; location: string }>> = {
			created: { status: 201, location: operation },
			accepted: { status: 202, location: operation },
			// The answer to a read is not where a creation put anything, and a redirect's Location may be
			// a preauthenticated URL: the client's observer is not given it.
			read: { status: 200, location: operation },
			named: { status: 202, location: "/users('alice')" },
			absolute: {
				status: 201,
				location: `https://graph.microsoft.com/v1.0/users/${crypto.randomUUID()}?sig=secret`
			}
		};
		fake.handleGraph(({ path }) => {
			const probe = probes[path.replace('/probe/', '')];
			return probe === undefined
				? null
				: { status: probe.status, headers: { location: probe.location } };
		});

		const locations: Record<string, string | null | undefined> = {};
		for (const name of Object.keys(probes)) {
			const { results } = await run.command(
				command('graph', { session: 'home-admin', path: `/probe/${name}` })
			);
			locations[name] = results[0]?.location;
		}

		expect(locations).toEqual({
			created: operation,
			accepted: operation,
			read: null,
			named: '<withheld>',
			absolute: '<withheld>'
		});
	});

	it('answers a failure of the fake itself with a 500 that the test can find', async () => {
		const { run, fake } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		fake.handleGraph(({ path }) => {
			if (path === '/probe/broken') throw new Error('The fake broke');
			return null;
		});

		const { results } = await run.command(
			command('graph', { session: 'home-admin', path: '/probe/broken' })
		);

		expect(results[0]).toMatchObject({ ok: false, status: 500 });
		expect(fake.takeFailures()).toEqual(['Error: The fake broke']);
	});

	it('lists what it created and removes it only when told to, one thing a command', async () => {
		const { run, fake } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		await signIn(run, fake, {
			session: 'cleaner',
			app: 'onboarding',
			scopes: ['Group.ReadWrite.All']
		});
		await run.command(command('require-assignment', { session: 'home-admin' }));
		const invited = await run.command(
			command('invite', { session: 'home-admin', address: GUEST_ADDRESS })
		);
		const guestId = invited.results[0]?.ids['userId'];
		const assigned = await run.command(
			command('assign', { session: 'home-admin', userId: guestId })
		);
		const made = await run.command(command('create-team', { session: 'home-admin' }));
		const teamId = made.results[0]?.ids['teamId'];
		const serviceId = assigned.results[1]?.ids['servicePrincipalId'];
		const assignmentId = assigned.results[1]?.ids['assignmentId'];

		const listed = await run.command('created');
		const requestsBefore = fake.requests.filter(({ method }) => method === 'DELETE');
		const refused = await run.command(
			command('cleanup', { session: 'home-admin', kind: 'team', id: teamId })
		);
		const afterRefusal = await run.command('created');
		const unknown = await run.command(
			command('cleanup', { session: 'cleaner', kind: 'team', id: crypto.randomUUID() })
		);
		const removedTeam = await run.command(
			command('cleanup', { session: 'cleaner', kind: 'team', id: teamId })
		);
		const removedAssignment = await run.command(
			command('cleanup', {
				session: 'home-admin',
				kind: 'assignment',
				id: assignmentId,
				parent: serviceId
			})
		);
		const removedGuest = await run.command(
			command('cleanup', { session: 'home-admin', kind: 'guest', id: guestId })
		);
		const left = await run.command('created');

		const items = (output: { events: readonly RunEvent[] }): unknown =>
			output.events.find(({ type }) => type === 'created')?.['items'];
		expect(items(listed)).toEqual(
			expect.arrayContaining([
				{ kind: 'servicePrincipal', id: serviceId, tenantId: admin.tenantId },
				{ kind: 'guest', id: guestId, tenantId: admin.tenantId },
				{ kind: 'assignment', id: assignmentId, parent: serviceId, tenantId: admin.tenantId },
				{ kind: 'team', id: teamId, tenantId: admin.tenantId }
			])
		);
		expect(requestsBefore).toHaveLength(0);
		expect(refused.results[0]).toMatchObject({ step: 'cleanup', ok: false, status: 403 });
		expect(refused.results[0]?.deleted).toBeUndefined();
		expect(items(afterRefusal)).toContainEqual({
			kind: 'team',
			id: teamId,
			tenantId: admin.tenantId
		});
		expect(unknown.results[0]).toMatchObject({
			ok: false,
			status: 404,
			facts: { kind: 'team', alreadyGone: true }
		});
		expect(removedTeam.results[0]).toMatchObject({
			ok: true,
			status: 204,
			deleted: [{ kind: 'team', id: teamId }]
		});
		expect(removedAssignment.results[0]).toMatchObject({
			ok: true,
			deleted: [{ kind: 'assignment', id: assignmentId, parent: serviceId }]
		});
		expect(removedGuest.results[0]).toMatchObject({ deleted: [{ kind: 'guest', id: guestId }] });
		expect(
			fake.requests.filter(({ method }) => method === 'DELETE').map(({ path }) => path)
		).toEqual([
			`/groups/${teamId}`,
			expect.stringMatching(/^\/groups\/[0-9a-f-]{36}$/),
			`/groups/${teamId}`,
			`/servicePrincipals/${serviceId}/appRoleAssignedTo/${assignmentId}`,
			`/users/${guestId}`
		]);
		expect(items(left)).toEqual([
			{ kind: 'servicePrincipal', id: serviceId, tenantId: admin.tenantId }
		]);
	});

	it('grants the LINAGORA app its six permissions for every account of the tenant, and lists the grant for the cleanup', async () => {
		const { run, fake, graph } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding', scopes: 'setup' });
		// A session that reads the app and holds no permission to grant it its own.
		await signIn(run, fake, {
			session: 'plain-admin',
			app: 'onboarding',
			scopes: ['Application.Read.All']
		});
		const graphServiceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: '00000003-0000-0000-c000-000000000000',
			appRoleAssignmentRequired: false
		});

		// No service principal of the app in the tenant yet: nothing to grant to.
		const absent = await run.command(command('grant', { session: 'home-admin' }));
		const bridgeServiceId = graph.seedServicePrincipal(admin.tenantId, {
			appId: bridgeApp.clientId,
			appRoleAssignmentRequired: true
		});
		const refused = await run.command(command('grant', { session: 'plain-admin' }));
		const granted = await run.command(command('grant', { session: 'home-admin' }));
		const grantId = granted.results[2]?.ids['grantId'];
		const listed = await run.command('created');
		const removed = await run.command(
			command('cleanup', { session: 'home-admin', kind: 'grant', id: grantId })
		);
		const left = await run.command('created');

		const items = (output: { events: readonly RunEvent[] }): unknown =>
			output.events.find(({ type }) => type === 'created')?.['items'];
		const calls = (output: CommandOutput): unknown =>
			output.results.map(({ step, call, status, ok }) => ({ step, call, status, ok }));
		expect(calls(absent)).toEqual([{ step: 'grant', call: 'find-app', status: 200, ok: true }]);
		expect(absent.results[0]?.facts).toMatchObject({ app: 'bridge', found: false });
		expect(calls(refused)).toEqual([
			{ step: 'grant', call: 'find-app', status: 200, ok: true },
			{ step: 'grant', call: 'find-graph', status: 200, ok: true },
			{ step: 'grant', call: 'grant', status: 403, ok: false }
		]);
		expect(refused.results[2]?.created).toBeUndefined();
		expect(calls(granted)).toEqual([
			{ step: 'grant', call: 'find-app', status: 200, ok: true },
			{ step: 'grant', call: 'find-graph', status: 200, ok: true },
			{ step: 'grant', call: 'grant', status: 201, ok: true }
		]);
		expect(granted.results[2]).toMatchObject({
			ids: {
				servicePrincipalId: bridgeServiceId,
				resourceId: graphServiceId,
				grantId: expect.stringMatching(/^[A-Za-z0-9_-]{16,}$/)
			},
			facts: {
				app: 'bridge',
				consentType: 'AllPrincipals',
				scopes: [
					'User.Read',
					'offline_access',
					'Chat.Read',
					'ChatMessage.Send',
					'Chat.Create',
					'ChatMember.ReadWrite'
				]
			},
			created: [{ kind: 'grant', id: grantId }]
		});
		const posted = fake.requests.filter(
			({ method, path }) => method === 'POST' && path === '/oauth2PermissionGrants'
		);
		expect(posted.map(({ body }) => body)).toEqual([
			expect.anything(),
			{
				clientId: bridgeServiceId,
				consentType: 'AllPrincipals',
				resourceId: graphServiceId,
				scope:
					'User.Read offline_access Chat.Read ChatMessage.Send Chat.Create ChatMember.ReadWrite'
			}
		]);
		expect(items(listed)).toEqual([{ kind: 'grant', id: grantId, tenantId: admin.tenantId }]);
		expect(removed.results[0]).toMatchObject({
			ok: true,
			status: 204,
			deleted: [{ kind: 'grant', id: grantId }]
		});
		expect(
			fake.requests.filter(({ method }) => method === 'DELETE').map(({ path }) => path)
		).toEqual([`/oauth2PermissionGrants/${grantId}`]);
		expect(graph.grants).toEqual([]);
		expect(items(left)).toEqual([]);
	});

	it('refuses what it cannot do and goes on: no session, bad arguments, an unknown command', async () => {
		const { run } = await begin();

		const noSession = await run.command(
			command('find-account', { session: 'nobody', address: 'someone@fixture.invalid' })
		);
		const badArguments = await run.command(
			'find-account {"session":"Home Admin","address":"not an address","extra":1}'
		);
		const notJson = await run.command('invite {oops');
		const unknown = await run.command('frobnicate {}');

		const messages = [noSession, badArguments, notJson, unknown].map(({ events }) => ({
			error: events.find(({ type }) => type === 'error')?.['message'],
			done: events.find(({ type }) => type === 'done')?.['ok']
		}));
		expect(messages).toEqual([
			{ error: 'There is no session named nobody: sign in first', done: false },
			{
				error: expect.stringMatching(/^session: .*; address: .*; arguments: .*extra/),
				done: false
			},
			{ error: 'The arguments are not a JSON object', done: false },
			{ error: 'Not a command: send help', done: false }
		]);
		expect((await run.command('help')).events.map(({ type }) => type)).toEqual(['help', 'done']);
		expectNoLeak(run, ['not an address', 'Home Admin', 'someone@fixture.invalid']);
	});

	it('forgets a session when told to, and refuses one whose token has run out', async () => {
		const { run, fake } = await begin();
		await signIn(run, fake, { session: 'home-admin', app: 'onboarding' });
		await signIn(
			run,
			fake,
			{ session: 'short-lived', app: 'onboarding' },
			{ ...admin, tokenLifetimeSeconds: 1 }
		);

		const forgotten = await run.command(command('forget', { session: 'home-admin' }));
		const gone = await run.command(
			command('find-account', { session: 'home-admin', address: 'someone@fixture.invalid' })
		);
		await sleep(1_200);
		const expired = await run.command(
			command('find-account', { session: 'short-lived', address: 'someone@fixture.invalid' })
		);

		expect(forgotten.events.find(({ type }) => type === 'forgotten')).toEqual({
			type: 'forgotten',
			session: 'home-admin',
			found: true
		});
		expect(gone.events.find(({ type }) => type === 'error')?.['message']).toBe(
			'There is no session named home-admin: sign in first'
		);
		expect(expired.events.find(({ type }) => type === 'error')?.['message']).toBe(
			'The token of session short-lived has expired: sign in again'
		);
		expect(fake.requests.filter(({ path }) => path === '/users')).toHaveLength(0);
	});

	it('stops at its start when its settings are wrong, naming each one and quoting none', async () => {
		const ended = await runUntilItEnds({
			ONBOARDING_MICROSOFT_CLIENT_ID: onboardingApp.clientId,
			ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: onboardingApp.certificatePem,
			// Not the certificate's key.
			ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: bridgeApp.privateKeyPem,
			BRIDGE_MICROSOFT_CLIENT_ID: bridgeApp.clientId,
			MICROSOFT_GRAPH_URL: 'http://graph.fixture.invalid/v1.0',
			RUN_RESULTS_FILE: 'results.jsonl'
		});
		const none = await runUntilItEnds({ RUN_RESULTS_FILE: '/tmp/results.jsonl' });

		expect(ended.exitCode).toBe(1);
		expect(ended.output).toContain('ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY');
		expect(ended.output).toContain('BRIDGE_MICROSOFT_CLIENT_CERTIFICATE');
		expect(ended.output).toContain('MICROSOFT_GRAPH_URL');
		expect(ended.output).toContain('RUN_RESULTS_FILE');
		for (const quoted of [
			getKeyCanary(bridgeApp.privateKeyPem),
			getKeyCanary(onboardingApp.privateKeyPem),
			'graph.fixture.invalid'
		]) {
			expect(ended.output).not.toContain(quoted);
		}
		expect(none.exitCode).toBe(1);
		expect(none.output).toContain('ONBOARDING_MICROSOFT_CLIENT_ID');
	});
});

describe('the permissions of the run', () => {
	it('include the eight that the registration script declares for the onboarding app', () => {
		const script = readFileSync(
			fileURLToPath(new URL('../../../scripts/setup-linagora-app.ps1', import.meta.url)),
			'utf8'
		);
		const declared = /\$OnboardingScopes = @\(([^)]*)\)/.exec(script)?.[1] ?? '';

		const names = [...declared.matchAll(/'([A-Za-z.]+)'/g)].map((match) => match[1] ?? '');

		expect(names).toHaveLength(8);
		expect([...names].sort()).toEqual([...ONBOARDING_SCOPES].sort());
		expect(names).not.toContain('User.ReadWrite.All');
	});
});
