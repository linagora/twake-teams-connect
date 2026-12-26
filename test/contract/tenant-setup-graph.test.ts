import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { loadConfidentialClient } from '../../src/config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../../src/infra/logger.js';
import { DELETE_SCOPE, listSessionScopes } from '../../src/platform/connections/setup-microsoft.js';
import type { ConnectionRole } from '../../src/platform/schema.js';
import { makeCodeChallenge } from '../../src/product/port.js';
import { makeSubmissionUrl, readForm, visit, type Page } from '../harness/browser.js';
import { makeTestCertificate } from '../harness/certificates.js';
import { startFakeMicrosoft, type FakeMicrosoft } from '../harness/fake-microsoft.js';
import { findFreePort } from '../harness/service-process.js';
import { startCallbackServer, type CallbackServer } from '../harness/sign-in-callback.js';
import { waitUntil } from '../harness/wait.js';
import { describeTenantSetupContract, type TenantSetupContext } from './tenant-setup.js';
import { loadGraphSetupSettings, TEST_APP_NAME } from './tenant-setup-graph-settings.js';
import {
	makeGraphTenantSetup,
	REAL_WAITS,
	type GraphSetupWaits,
	type GraphTenantSetup
} from './tenant-setup-graph.js';
import {
	makeTerminalPerson,
	type Keyboard,
	type PageVisit,
	type Person
} from './tenant-setup-person.js';

// The Graph target of the tenant setup's contract suite is tried here against the simulator over HTTP,
// as a person at Microsoft would try it: a scripted browser stands in for the person, who signs in
// when a page opens and says what a page showed that did not come back. That proves the target's own
// logic, the sessions it keeps, the app it removes, what it reads and what it leaves, and nothing of
// what Microsoft does.

const ADMIN = 'admin@contoso.test';
const MEMBER = 'member@contoso.test';
const GUEST_DOMAIN = 'guests.test';
// The name of the app that the simulator plays for the bridges, which stands in for the test app.
const SIMULATED_APP_NAME = 'Twake Teams Connect';

// Waits that a test shortens: the run's own are in REAL_WAITS.
const SHORT_WAITS: GraphSetupWaits = {
	settleMs: 20,
	sessionLifetimeMs: 600_000,
	pageTimeoutMs: 10_000,
	goneTimeoutMs: 5_000,
	goneIntervalMs: 10
};

// What kind of page the target asked the person to open, as the guide lists them.
function kindOf(visit: PageVisit): 'session' | 'decline' | 'member' | 'bridge' {
	if (visit.decision === 'decline') return 'decline';
	const keys = visit.answers.map(({ key }) => key).join('');
	return keys === 'ao' ? 'member' : keys === 'no' ? 'bridge' : 'session';
}

interface ScriptedPerson extends Person {
	readonly visits: PageVisit[];
	// The codes that the browser carried back, which the run must never print.
	readonly codes: string[];
	readonly problems: string[];
}

// A person who signs in as the account the target names, accepts or declines as it says, and reads
// the page of a refusal to say what it showed: the simulator's pages are forms, as a person's are
// pages, and a redirect to the callback is the browser coming back.
function makeScriptedPerson(): ScriptedPerson {
	const visits: PageVisit[] = [];
	const codes: string[] = [];
	const problems: string[] = [];
	const toLoopback = (url: URL): URL => {
		const next = new URL(url);
		if (next.hostname === 'localhost') next.hostname = '127.0.0.1';
		return next;
	};
	const browse = async (opened: PageVisit): Promise<Page> => {
		let url = new URL(opened.url);
		for (let step = 0; step < 12; step += 1) {
			const code = url.searchParams.get('code');
			if (code !== null && url.hostname === '127.0.0.1') codes.push(code);
			const page = await visit(url);
			if (page.location !== null) {
				url = toLoopback(page.location);
				continue;
			}
			if (page.status === 200 && page.html.includes('<form method="get"')) {
				url = makeSubmissionUrl(readForm(page.html, url), {
					login: opened.account,
					decision: opened.decision
				});
				continue;
			}
			return page;
		}
		throw new Error('The scripted browser went round in circles');
	};
	return {
		visits,
		codes,
		problems,
		open: (opened) => {
			visits.push(opened);
			let type: (key: string) => void = () => undefined;
			const typed = new Promise<string>((resolve) => {
				type = resolve;
			});
			browse(opened).then(
				(page) => {
					if (page.status < 400) return;
					const meaning = /admin approval/.test(page.html)
						? 'admin must approve'
						: /not assigned/.test(page.html)
							? 'not assigned'
							: 'any other';
					const answer = opened.answers.find((candidate) => candidate.meaning.includes(meaning));
					if (answer === undefined)
						problems.push(`A page that has no answer refused: ${page.html}`);
					else type(answer.key);
				},
				(error: unknown) => problems.push(String(error))
			);
			return { typed, stop: () => undefined };
		}
	};
}

interface StartedTarget {
	readonly microsoft: FakeMicrosoft;
	readonly callbacks: CallbackServer;
	readonly person: ScriptedPerson;
	readonly target: GraphTenantSetup;
	readonly tenantId: string;
	readonly bridgeAppId: string;
	readonly onboardingAppId: string;
	readonly privateKeyPem: string;
	readonly printed: string[];
	// How long the target slept, which a clock that only sleeps move adds up.
	readonly clock: { milliseconds: number };
	readonly close: () => Promise<void>;
}

interface StartOptions {
	readonly role: ConnectionRole;
	// A fake whose tokens carry what their account consented to before, as Entra's do.
	readonly carriesConsents?: boolean;
	readonly waits?: Partial<GraphSetupWaits>;
	// The name that the test app goes by in the settings of the run.
	readonly bridgeAppName?: string;
	// A clock that the target's sleeps move and no one waits for.
	readonly virtualTime?: boolean;
}

async function startTarget({
	role,
	carriesConsents = true,
	waits = {},
	bridgeAppName = SIMULATED_APP_NAME,
	virtualTime = false
}: StartOptions): Promise<StartedTarget> {
	const microsoft = await startFakeMicrosoft({
		onboardingApp: true,
		onboardingCarriesConsents: carriesConsents
	});
	const onboarding = microsoft.onboardingApp;
	if (onboarding === null) throw new Error('The fake Microsoft plays no onboarding app');
	const tenant = {
		id: randomUUID(),
		name: 'Contoso',
		verifiedDomains: ['contoso.onmicrosoft.com', 'contoso.test']
	};
	await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
	// The admin of a run holds the role that consents and changes the apps, and the one that deletes an
	// account, which a partner tenant's run needs; the member holds none.
	await microsoft.control.addUser(tenant.id, ADMIN, 'Member', [], null, false, [
		'Cloud Application Administrator',
		'User Administrator'
	]);
	await microsoft.control.addUser(tenant.id, MEMBER, 'Member');
	const callbackPort = await findFreePort();
	await microsoft.control.registerRedirectUri(
		`http://localhost:${callbackPort}/connect/signin/callback`
	);
	await microsoft.control.registerRedirectUri(`http://localhost:${callbackPort}/signin/callback`);
	const callbacks = await startCallbackServer(callbackPort);
	const client = loadConfidentialClient({
		MICROSOFT_CLIENT_ID: onboarding.clientId,
		MICROSOFT_CLIENT_CERTIFICATE: onboarding.certificatePem,
		MICROSOFT_CLIENT_PRIVATE_KEY: onboarding.privateKeyPem
	});
	if (!client.ok) throw new Error('The onboarding app has no usable credential');
	const person = makeScriptedPerson();
	const printed: string[] = [];
	const clock = { milliseconds: 0 };
	const target = makeGraphTenantSetup(
		{
			role,
			onboardingClient: client.value,
			bridgeAppId: microsoft.clientId,
			bridgeAppName,
			adminAddress: ADMIN,
			memberAddress: MEMBER,
			guestDomain: GUEST_DOMAIN,
			authorityUrl: microsoft.authorityUrl,
			graphUrl: microsoft.graphUrl,
			callbackPort,
			logger: makeLogger(BRIDGE_SERVICE_NAME, 'silent'),
			waits: { ...SHORT_WAITS, ...waits },
			// Graph is quick to answer here, so the wait for it to see a new app is short.
			retries: {
				grant: { intervalMs: 5, limitMs: 100 },
				assignment: { intervalMs: 5, limitMs: 100 }
			}
		},
		{
			person,
			callbacks,
			write: (text) => printed.push(text),
			...(virtualTime
				? {
						now: () => Date.now() + clock.milliseconds,
						sleep: async (milliseconds: number) => {
							clock.milliseconds += milliseconds;
						}
					}
				: {})
		}
	);
	return {
		microsoft,
		callbacks,
		person,
		target,
		tenantId: tenant.id,
		bridgeAppId: microsoft.clientId,
		onboardingAppId: onboarding.clientId,
		privateKeyPem: onboarding.privateKeyPem,
		printed,
		clock,
		close: async () => {
			await callbacks.close();
			await microsoft.close();
		}
	};
}

// The pages that a whole run asks of the person, in the order of the guide: the run's own sign-in
// and its sessions, then the three kinds of page that a case watches.
const PAGES_OF_A_RUN = [
	'session',
	'session',
	'decline',
	'member',
	'bridge',
	'bridge',
	'bridge',
	'bridge'
] as const;

// The whole contract, through the Graph target pointed at the fake Microsoft, for a role: what the
// person was asked for, and what the run leaves, are the checks that follow it.
function describeGraphTarget(
	role: ConnectionRole,
	pages: readonly string[],
	// Whether the run leaves out the cases that watch a page, as the second tenant's does.
	leavesOutPageCases = false
): void {
	const title = `the Graph target, for a ${role} tenant${leavesOutPageCases ? ' whose page cases another run holds' : ''}`;
	describe(title, () => {
		let started: Promise<StartedTarget> | null = null;
		// The settle of the run is the real one, and the sleeps count instead of waiting.
		const start = (): Promise<StartedTarget> =>
			(started ??= startTarget({
				role,
				virtualTime: true,
				waits: { settleMs: REAL_WAITS.settleMs, sessionLifetimeMs: REAL_WAITS.sessionLifetimeMs }
			}));

		describeTenantSetupContract(
			`Graph, through the fake Microsoft, for a ${role} tenant`,
			async () => (await start()).target.makeContext(),
			{
				role,
				...(leavesOutPageCases
					? { pageCasesLeftOutBecause: 'The other tenant’s run holds the page cases' }
					: {})
			}
		);

		it(`asked the person for ${pages.length} pages, as the guide lists them`, async () => {
			const { person } = await start();

			expect(person.problems).toEqual([]);
			expect(person.visits.map(kindOf)).toEqual(pages);
		});

		it('leaves nothing in the tenant that it did not say, and no guest account', async () => {
			const { target, printed, microsoft, tenantId } = await start();

			const leftovers = await target.finish();

			const held = await microsoft.control.listApplications(tenantId);
			expect(leftovers.accounts).toEqual([]);
			expect(leftovers.applications.map(({ id }) => id).sort()).toEqual(
				held
					.filter(({ displayName }) => displayName !== 'Microsoft Graph')
					.map(({ id }) => id)
					.sort()
			);
			expect(printed.join('')).toMatch(/Nothing of the run stays|What the run leaves/);
		});

		it('waits for the directory as long as the guide says, which it counts', async () => {
			const { clock } = await start();

			// 93 s of a home tenant's run and 102 s of a partner tenant's, in the guide's section: a case that
			// changes them changes it.
			expect(clock.milliseconds).toBeGreaterThan(60_000);
			expect(clock.milliseconds).toBeLessThan(150_000);
		});

		afterAll(async () => {
			if (started !== null) await (await started).close();
		});
	});
}

describeGraphTarget('home', PAGES_OF_A_RUN);
describeGraphTarget('partner', PAGES_OF_A_RUN);
describeGraphTarget('partner', ['session', 'session'], true);

describe('the Graph target, apart from the contract', () => {
	async function openCaseSession(
		context: TenantSetupContext,
		role: ConnectionRole
	): ReturnType<TenantSetupContext['setup']['openSession']> {
		const verifier = randomUUID();
		const scopes = listSessionScopes(role);
		const url = context.setup.makeSignInUrl({
			state: randomUUID(),
			codeChallenge: makeCodeChallenge(verifier),
			scopes
		});
		const answer = await context.signIn(url, 'admin', 'accept');
		const code = answer.kind === 'redirect' ? answer.url.searchParams.get('code') : null;
		if (code === null) throw new Error('The sign-in gave no code');
		return context.setup.openSession({ code, codeVerifier: verifier, scopes });
	}

	it('keeps the session of an account for the cases after the first, and ends it for each case alone', async () => {
		const started = await startTarget({ role: 'home' });
		try {
			const first = await started.target.makeContext();
			const firstSession = await openCaseSession(first, 'home');
			if (!firstSession.ok) throw new Error('The first session did not open');
			const visitsAfterTheFirst = started.person.visits.length;

			firstSession.value.end();
			const refused = await firstSession.value.readOrganization();
			await first.close();
			const second = await started.target.makeContext();
			const secondSession = await openCaseSession(second, 'home');
			if (!secondSession.ok) throw new Error('The second session did not open');
			const organization = await secondSession.value.readOrganization();

			expect(refused).toMatchObject({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			expect(organization.ok).toBe(true);
			expect(started.person.visits).toHaveLength(visitsAfterTheFirst);
			expect(started.person.problems).toEqual([]);
			secondSession.value.end();
			await second.close();
		} finally {
			await started.close();
		}
	});

	it('opens the page again for a token that expired, and no earlier', async () => {
		const started = await startTarget({
			role: 'home',
			virtualTime: true,
			waits: { sessionLifetimeMs: 10_000 }
		});
		try {
			const first = await started.target.makeContext();
			const visitsAtTheStart = started.person.visits.length;
			started.clock.milliseconds += 9_000;
			const before = await openCaseSession(first, 'home');
			const visitsBeforeTheEnd = started.person.visits.length;

			started.clock.milliseconds += 2_000;
			const second = await started.target.makeContext();
			const after = await openCaseSession(second, 'home');

			expect(before.ok).toBe(true);
			expect(visitsBeforeTheEnd).toBe(visitsAtTheStart);
			expect(after.ok).toBe(true);
			// The run's own token and the session's: one page each.
			expect(started.person.visits.length - visitsBeforeTheEnd).toBe(2);
			expect(started.person.problems).toEqual([]);
		} finally {
			await started.close();
		}
	});

	it('reads nothing of the tenant at the end, and asks for no page, once its own token ran out', async () => {
		const started = await startTarget({
			role: 'home',
			virtualTime: true,
			waits: { sessionLifetimeMs: 10_000 }
		});
		try {
			const context = await started.target.makeContext();
			await context.close();
			const visits = started.person.visits.length;
			started.clock.milliseconds += 11_000;

			const leftovers = await started.target.finish();

			expect(started.person.visits).toHaveLength(visits);
			expect(leftovers).toEqual({ applications: [], accounts: [] });
			expect(started.printed.join('')).toContain('own token is gone');
		} finally {
			await started.close();
		}
	});

	it('removes the test app that an earlier run left, with what it holds, before a case, and checks that it is gone', async () => {
		const started = await startTarget({ role: 'home' });
		try {
			await started.microsoft.control.grantToAllByHand(started.tenantId, started.bridgeAppId, [
				'User.Read'
			]);
			const leftBehind = await started.microsoft.control.listApplications(started.tenantId);

			const context = await started.target.makeContext();
			const held = await started.microsoft.control.listApplications(started.tenantId);
			const listed = await context.listApplications();

			expect(leftBehind.some(({ appId }) => appId === started.bridgeAppId)).toBe(true);
			expect(held.some(({ appId }) => appId === started.bridgeAppId)).toBe(false);
			expect(listed.some(({ appId }) => appId === started.bridgeAppId)).toBe(false);
			await context.close();
		} finally {
			await started.close();
		}
	});

	it('stops at its first page where the tenant holds the app of the settings under another name, and deletes nothing', async () => {
		const started = await startTarget({ role: 'home', bridgeAppName: TEST_APP_NAME });
		try {
			await started.microsoft.control.grantToAllByHand(started.tenantId, started.bridgeAppId, [
				'User.Read'
			]);

			await expect(started.target.makeContext()).rejects.toThrow(`“${SIMULATED_APP_NAME}”`);
			await expect(started.target.makeContext()).rejects.toThrow(`“${SIMULATED_APP_NAME}”`);

			const held = await started.microsoft.control.listApplications(started.tenantId);
			expect(held.some(({ appId }) => appId === started.bridgeAppId)).toBe(true);
			expect(started.person.visits).toHaveLength(1);
		} finally {
			await started.close();
		}
	});

	it('wipes the consent that an earlier run left, so that the tokens of this one carry what they ask and no more', async () => {
		const started = await startTarget({ role: 'home' });
		try {
			// An earlier run's sign-in asked for the right to invite and to delete, and the admin accepted.
			const earlier = new URL(
				'/organizations/oauth2/v2.0/authorize',
				started.microsoft.authorityUrl
			);
			earlier.search = new URLSearchParams({
				client_id: started.onboardingAppId,
				response_type: 'code',
				redirect_uri: `http://localhost:${started.callbacks.port}/connect/signin/callback`,
				scope: [...listSessionScopes('partner'), DELETE_SCOPE].join(' '),
				state: 'earlier',
				code_challenge: makeCodeChallenge('earlier'),
				code_challenge_method: 'S256'
			}).toString();
			const form = readForm((await visit(earlier)).html, earlier);
			await visit(makeSubmissionUrl(form, { login: ADMIN, decision: 'accept' }));

			const context = await started.target.makeContext();
			const opened = await openCaseSession(context, 'home');
			if (!opened.ok) throw new Error('The session did not open');
			const invited = await opened.value.inviteGuest({
				address: context.guestAddress,
				displayName: null,
				tenantId: context.organization.id
			});

			// A home tenant's session holds no right to invite, which Microsoft refuses.
			expect(invited).toMatchObject({ ok: false, failure: 'REFUSED' });
			expect(started.printed.join('')).toContain('An earlier run left permissions');
			await context.close();
		} finally {
			await started.close();
		}
	});

	it('says what stays in the tenant, by id: a guest account that it could not delete, and the apps it holds', async () => {
		const started = await startTarget({ role: 'partner' });
		try {
			const context = await started.target.makeContext();
			const opened = await openCaseSession(context, 'partner');
			if (!opened.ok) throw new Error('The session did not open');
			const added = await opened.value.addApplication(context.bridgeAppId);
			const invited = await opened.value.inviteGuest({
				address: context.guestAddress,
				displayName: null,
				tenantId: context.organization.id
			});
			if (!added.ok || !invited.ok) throw new Error('The session could not change the tenant');
			await started.microsoft.control.scriptSetupFault('deleteAccount', 403);

			const leftovers = await started.target.finish();

			expect(leftovers.accounts).toEqual([invited.value.account.id]);
			expect(leftovers.applications.map(({ id }) => id)).toContain(added.value.id);
			const printed = started.printed.join('');
			expect(printed).toContain(`guest account ${invited.value.account.id}`);
			expect(printed).toContain(`enterprise application ${added.value.id}`);
		} finally {
			await started.close();
		}
	});

	it('reads every page of the grants and of the assignments that the tenant holds, and assigns by hand with its own token', async () => {
		const started = await startTarget({ role: 'home' });
		try {
			const context = await started.target.makeContext();
			await started.microsoft.control.consentIndividually(
				started.tenantId,
				started.bridgeAppId,
				12
			);
			const ids: string[] = [];
			for (let made = 0; made < 12; made += 1) {
				const id = await started.microsoft.control.addUser(
					started.tenantId,
					`person-${made}@contoso.test`,
					'Member'
				);
				ids.push(id);
				await context.assignByHand?.(id);
			}

			const held = (await context.listApplications()).find(
				({ appId }) => appId === started.bridgeAppId
			);

			expect(held?.grants).toHaveLength(12);
			expect(held?.assignedAccountIds.toSorted()).toEqual(ids.toSorted());
			await context.close();
		} finally {
			await started.close();
		}
	});

	it('tries a read again that Graph failed, which the run meets as the code under test does', async () => {
		const started = await startTarget({ role: 'home', virtualTime: true });
		try {
			await started.microsoft.control.scriptSetupFault('findApplication', 503);

			const context = await started.target.makeContext();

			expect(context.organization.name).toBe('Contoso');
			// The wait between the two tries is the run's, which a clock that only sleeps counts.
			expect(started.clock.milliseconds).toBeGreaterThanOrEqual(1_000);
			await context.close();
		} finally {
			await started.close();
		}
	});

	it('prints no code, no token and nothing of the app’s credential', async () => {
		const started = await startTarget({ role: 'partner' });
		try {
			const context = await started.target.makeContext();
			await context.signInToBridge?.('member');
			await started.target.finish();

			const output = started.printed.join('');
			expect(started.person.codes.length).toBeGreaterThan(0);
			for (const code of started.person.codes) expect(output).not.toContain(code);
			expect(output).not.toContain(started.privateKeyPem);
			expect(output).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
		} finally {
			await started.close();
		}
	});
});

describe('the settings of the Graph run', () => {
	const certificate = makeTestCertificate();
	const own = randomUUID();
	const base = {
		CONTRACT_SETUP_ROLE: 'partner',
		CONTRACT_SETUP_APP_ID: randomUUID().toUpperCase(),
		CONTRACT_SETUP_ADMIN: 'admin@contoso.test',
		CONTRACT_SETUP_MEMBER: 'member@contoso.test',
		CONTRACT_SETUP_GUEST_DOMAIN: 'Guests.Test',
		ONBOARDING_MICROSOFT_CLIENT_ID: own,
		ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
		ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: certificate.privateKeyPem
	} satisfies NodeJS.ProcessEnv;

	it('read the role, the accounts, the test app, the onboarding app’s certificate and the defaults', () => {
		const loaded = loadGraphSetupSettings(base);

		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		expect(loaded.value).toMatchObject({
			role: 'partner',
			bridgeAppId: base.CONTRACT_SETUP_APP_ID.toLowerCase(),
			adminAddress: 'admin@contoso.test',
			memberAddress: 'member@contoso.test',
			guestDomain: 'guests.test',
			pageCases: true,
			callbackPort: 8765,
			browserCommand: undefined
		});
		expect(loaded.value.onboardingClient.clientId).toBe(own);
	});

	it('leave out the cases that watch a page when the setting says so, and read the browser command', () => {
		const loaded = loadGraphSetupSettings({
			...base,
			CONTRACT_SETUP_PAGE_CASES: 'no',
			CONTRACT_BROWSER_COMMAND: '["open","-na","Chrome"]'
		});

		expect(loaded.ok && loaded.value.pageCases).toBe(false);
		expect(loaded.ok && loaded.value.browserCommand).toEqual(['open', '-na', 'Chrome']);
	});

	it.each(['MICROSOFT_CLIENT_ID', 'BRIDGE_MICROSOFT_CLIENT_ID', 'ONBOARDING_MICROSOFT_CLIENT_ID'])(
		'refuse the app that %s names for the test app, whose enterprise application the cases delete',
		(key) => {
			const app = key === 'ONBOARDING_MICROSOFT_CLIENT_ID' ? own : randomUUID();

			const loaded = loadGraphSetupSettings({
				...base,
				[key]: app,
				CONTRACT_SETUP_APP_ID: app.toUpperCase()
			});

			expect(loaded.ok).toBe(false);
			if (loaded.ok) return;
			expect(loaded.invalid.map(({ key: invalid }) => invalid)).toContain('CONTRACT_SETUP_APP_ID');
			expect(JSON.stringify(loaded.invalid)).toContain(key);
		}
	);

	it('name each setting that is missing or wrong, and never quote the private key', () => {
		const loaded = loadGraphSetupSettings({
			...base,
			CONTRACT_SETUP_ROLE: 'elsewhere',
			CONTRACT_SETUP_ADMIN: '',
			CONTRACT_SETUP_GUEST_DOMAIN: 'not a domain',
			ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: 'not a key'
		});

		expect(loaded.ok).toBe(false);
		if (loaded.ok) return;
		expect(loaded.invalid.map(({ key }) => key).sort()).toEqual(
			[
				'CONTRACT_SETUP_ADMIN',
				'CONTRACT_SETUP_GUEST_DOMAIN',
				'CONTRACT_SETUP_ROLE',
				'ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'
			].sort()
		);
		expect(JSON.stringify(loaded.invalid)).not.toContain('not a key');
	});

	it('take a member that is the admin for a mistake, since the member holds no role', () => {
		const loaded = loadGraphSetupSettings({
			...base,
			CONTRACT_SETUP_MEMBER: base.CONTRACT_SETUP_ADMIN.toUpperCase()
		});

		expect(loaded.ok).toBe(false);
	});

	it('ask for a certificate, not a client secret', () => {
		const loaded = loadGraphSetupSettings({
			...base,
			ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: '',
			ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: ''
		});

		expect(loaded.ok).toBe(false);
		if (loaded.ok) return;
		expect(loaded.invalid.map(({ key }) => key)).toContain(
			'ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE'
		);
	});
});

describe('the person at the terminal', () => {
	// A keyboard that the test types on.
	function makeKeyboard(): {
		readonly keyboard: Keyboard;
		type(line: string): void;
		listening(): number;
	} {
		const listeners = new Set<(line: string) => void>();
		return {
			keyboard: {
				listen: (onLine) => {
					listeners.add(onLine);
					return () => listeners.delete(onLine);
				}
			},
			type: (line) => {
				for (const listener of [...listeners]) listener(line);
			},
			listening: () => listeners.size
		};
	}

	const visit: PageVisit = {
		url: 'https://login.example.test/authorize?state=s',
		account: 'admin@contoso.test',
		instruction: 'Do what the page says.',
		decision: 'accept',
		answers: [
			{ key: 'n', meaning: 'a page that says the account is not assigned' },
			{ key: 'o', meaning: 'any other page' }
		]
	};

	it('numbers each sign-in, names the account and the way to answer, and prints the address where no browser opens', () => {
		const written: string[] = [];
		const { keyboard } = makeKeyboard();
		const person = makeTerminalPerson({
			browserCommand: undefined,
			write: (text) => written.push(text),
			keyboard,
			plannedPages: 2
		});

		person.open(visit).stop();
		person.open({ ...visit, answers: [] }).stop();

		expect(written[0]).toContain('Sign-in 1 of 2: sign in as admin@contoso.test.');
		expect(written[0]).toContain('Do what the page says.');
		expect(written[0]).toContain('n for a page that says the account is not assigned');
		expect(written[0]).toContain(visit.url);
		expect(written[0]).not.toContain('the last page');
		expect(written[1]).toContain('Sign-in 2 of 2:');
		expect(written[1]).toContain('This is the last page that the run plans');
		expect(written[1]).not.toContain('type its letter');
	});

	it('takes the first line that is one of the answers, tells the others what is expected, and stops listening', async () => {
		const written: string[] = [];
		const { keyboard, type, listening } = makeKeyboard();
		const person = makeTerminalPerson({
			browserCommand: undefined,
			write: (text) => written.push(text),
			keyboard
		});
		const watch = person.open(visit);

		type('what');
		type(' N ');

		expect(await watch.typed).toBe('n');
		expect(written.join('')).toContain('Type one of n, o.');
		watch.stop();
		expect(listening()).toBe(0);
	});

	it('opens the address in the browser it is given, with none of the apps’ credentials in its environment', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'ttc-person-'));
		const report = join(folder, 'report.json');
		const previous = process.env['ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'];
		process.env['ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'] = 'a canary';
		try {
			const person = makeTerminalPerson({
				browserCommand: [
					process.execPath,
					'-e',
					'require("node:fs").writeFileSync(process.argv[1], JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env) }))',
					report
				],
				write: () => undefined,
				keyboard: makeKeyboard().keyboard
			});

			person.open({ ...visit, answers: [] }).stop();
			await waitUntil(async () => existsSync(report), 'the browser command to run');

			const ran = JSON.parse(readFileSync(report, 'utf8')) as { args: string[]; env: string[] };
			expect(ran.args).toEqual([visit.url]);
			expect(ran.env.filter((key) => key.includes('MICROSOFT_CLIENT_'))).toEqual([]);
		} finally {
			if (previous === undefined) delete process.env['ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'];
			else process.env['ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY'] = previous;
			rmSync(folder, { recursive: true, force: true });
		}
	});
});
