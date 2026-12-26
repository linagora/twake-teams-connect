import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleepFor } from 'node:timers/promises';
import { z } from 'zod';

import type { ConfidentialClient } from '../../src/config.js';
import type { Logger } from '../../src/infra/logger.js';
import { makeUrlUnder } from '../../src/infra/url.js';
import {
	DELETE_SCOPE,
	listSessionScopes,
	makeTenantSetupMicrosoft,
	type OnboardingScope,
	type TenantSetupMicrosoft,
	type TenantSetupSession
} from '../../src/platform/connections/setup-microsoft.js';
import type { RetryPlan } from '../../src/platform/connections/retry.js';
import type { ConnectionRole } from '../../src/platform/schema.js';
import { fetchTokenAnswer, type MicrosoftDeps } from '../../src/product/graph/client.js';
import type { CallFailure } from '../../src/product/graph/protocol.js';
import { makeCodeChallenge, SIGN_IN_SCOPES } from '../../src/product/port.js';
import type { CallbackServer } from '../harness/sign-in-callback.js';
import type { HeldApplication } from '../harness/simulator.js';
import { waitUntil } from '../harness/wait.js';
import { makeCaseSession, type CaseSessionHooks } from './tenant-setup-graph-case-session.js';
import { makeTenantReader, type TenantReader } from './tenant-setup-graph-reads.js';
import type { PageAnswer, PageVisit, Person } from './tenant-setup-person.js';
import type { SignInAnswer, TenantSetupContext } from './tenant-setup.js';

// The Graph target of the tenant setup's contract suite (ticket #391): the context that
// describeTenantSetupContract takes, made of a tenant that Microsoft holds and a person who signs in
// when a page opens. The cases are the simulator's, and run unchanged. What the target adds is what a
// run by hand needs: a few sign-ins for the whole run, never one for each case; a tenant that holds
// nothing of the app at the start of each case; what the tenant holds read apart from the code under
// test; and what Graph cannot do left null, so that the case skips.

// How long the run waits, which a test shortens.
export interface GraphSetupWaits {
	// After a write, before the next read: the directory is eventually consistent, and a read right
	// after a write may meet a replica that is behind ("replication delays for app role assignments that
	// were recently granted or removed", List appRoleAssignments granted for a service principal, updated
	// 2026-05-14, as src/platform/connections/retry.ts cites it, read 2026-12-24).
	readonly settleMs: number;
	// How long a token is served, which Microsoft says is 60 to 90 minutes (Access tokens in the Microsoft
	// identity platform, updated 2026-12-17, read 2026-12-22): a page opens again after this.
	readonly sessionLifetimeMs: number;
	// How long the run waits for a page to come back or for the person to say what it showed.
	readonly pageTimeoutMs: number;
	// How long the removal of an enterprise application takes to show, and how often the run looks.
	readonly goneTimeoutMs: number;
	readonly goneIntervalMs: number;
}

export const REAL_WAITS: GraphSetupWaits = {
	settleMs: 3_000,
	sessionLifetimeMs: 45 * 60_000,
	pageTimeoutMs: 5 * 60_000,
	goneTimeoutMs: 60_000,
	goneIntervalMs: 2_000
};

export interface GraphTenantSetupConfig {
	readonly role: ConnectionRole;
	// The onboarding app's registration, which the code under test signs in with.
	readonly onboardingClient: ConfidentialClient;
	// The app that the cases add to the tenant and delete from it, and the name it goes by there, which
	// the run checks before it deletes anything: an id pasted by mistake may be a running bridge's app.
	readonly bridgeAppId: string;
	readonly bridgeAppName: string;
	readonly adminAddress: string;
	readonly memberAddress: string;
	readonly guestDomain: string;
	readonly authorityUrl: string;
	readonly graphUrl: string;
	readonly callbackPort: number;
	readonly logger: Logger;
	readonly waits: GraphSetupWaits;
	// How long the code under test waits for Graph to see what it has just made.
	readonly retries?: { readonly grant?: RetryPlan; readonly assignment?: RetryPlan };
}

export interface GraphTenantSetupDeps {
	readonly person: Person;
	readonly callbacks: CallbackServer;
	readonly write: (text: string) => void;
	readonly now?: () => number;
	readonly sleep?: (milliseconds: number) => Promise<void>;
}

// What the run leaves in the tenant, by id: the enterprise applications of its two apps with their
// grants, and the guest accounts that it invited and could not delete.
export interface TenantLeftovers {
	readonly applications: readonly {
		readonly appId: string;
		readonly id: string;
		readonly grantIds: readonly string[];
	}[];
	readonly accounts: readonly string[];
}

export interface GraphTenantSetup {
	makeContext(): Promise<TenantSetupContext>;
	// Deletes the guest accounts that the run invited, ends its sessions, and tells what stays.
	finish(): Promise<TenantLeftovers>;
}

// The onboarding app's sign-in comes back at the platform's own callback, which the `contract`
// environment registers (docs/setup-m365.md), and the test app's at the adapter's suite's.
const ONBOARDING_PATH = '/connect/signin/callback';
const BRIDGE_PATH = '/signin/callback';

// Microsoft Graph's own app, whose enterprise application a grant names as its resource.
const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';

// What a token carries whatever the sign-in asked: OpenID Connect's.
const BASIC_SCOPES: ReadonlySet<string> = new Set(['openid', 'profile', 'email', 'offline_access']);

// A session that an earlier case opened, which a later one gets back under a code of this form.
const CACHED_CODE = 'cached-';

const ownTokenSchema = z
	.object({ access_token: z.string().min(1), scope: z.string().optional() })
	.transform(({ access_token: accessToken, scope }) => ({ accessToken, scope: scope ?? null }));

const PAGE_TEXTS = {
	own:
		'This sign-in reads your tenant for the whole run. Microsoft asks you to accept the permissions ' +
		'of Twake Teams Connect onboarding, an app that is not verified: accept them for your own ' +
		'account alone, and leave the box for the whole organization unticked. The page then takes you ' +
		'back by itself.',
	session:
		'This sign-in is for the sessions that the cases open. Microsoft takes you back by itself, ' +
		'since you accepted these permissions a moment ago; if it shows its page again, accept it for ' +
		'your own account alone.',
	sessionWithDeletion:
		'A second page follows by itself and asks for one permission more, to delete users: accept it ' +
		'too, for your own account alone.',
	decline:
		'Decline the page that asks for the permissions of Twake Teams Connect onboarding: select ' +
		'Cancel. Microsoft then takes you back by itself.',
	member:
		'This account holds no role: Microsoft should not let it give the permissions of Twake Teams ' +
		'Connect onboarding, and should say that an admin must approve. Leave the link back of that ' +
		'page alone.',
	bridge:
		'This signs the account in to the test app. Microsoft takes you back by itself, unless it ' +
		'refuses the account.'
} as const;

const MEMBER_ANSWERS: readonly PageAnswer[] = [
	{ key: 'a', meaning: 'a page that says an admin must approve' },
	{ key: 'o', meaning: 'any other page' }
];
const BRIDGE_ANSWERS: readonly PageAnswer[] = [
	{ key: 'n', meaning: 'a page that says the account is not assigned to the app' },
	{ key: 'o', meaning: 'any other page' }
];

interface PreparedTenant {
	readonly organization: TenantSetupContext['organization'];
	readonly accounts: TenantSetupContext['accounts'];
	readonly graphApplicationId: string;
}

// A session that a case got back, with when it opened and what it asked for.
interface HeldSession {
	readonly session: TenantSetupSession;
	readonly openedAt: number;
	readonly scopes: readonly string[];
}

interface OwnAccess {
	readonly token: string;
	readonly expiresAt: number;
}

// One request of Microsoft's sign-in for a page that the person opens.
interface PageRequest {
	readonly state: string;
	readonly url: string;
	readonly path: string;
}

type PageCame =
	| { readonly kind: 'came'; readonly params: URLSearchParams }
	| { readonly kind: 'typed'; readonly key: string };

export function makeGraphTenantSetup(
	config: GraphTenantSetupConfig,
	deps: GraphTenantSetupDeps
): GraphTenantSetup {
	const { person, callbacks, write } = deps;
	const now = deps.now ?? Date.now;
	const sleep =
		deps.sleep ??
		(async (milliseconds: number): Promise<void> => {
			await sleepFor(milliseconds);
		});
	const { waits } = config;
	const onboardingId = config.onboardingClient.clientId;
	const callbackAddress = `http://localhost:${config.callbackPort}`;
	const onboardingRedirectUri = `${callbackAddress}${ONBOARDING_PATH}`;
	const bridgeRedirectUri = `${callbackAddress}${BRIDGE_PATH}`;
	const microsoftDeps: MicrosoftDeps = {
		client: config.onboardingClient,
		logger: config.logger,
		authorityUrl: config.authorityUrl,
		graphUrl: config.graphUrl
	};
	const real = makeTenantSetupMicrosoft({
		client: config.onboardingClient,
		authorityUrl: config.authorityUrl,
		graphUrl: config.graphUrl,
		redirectUri: onboardingRedirectUri,
		logger: config.logger,
		retry: config.retries?.grant,
		assignmentRetry: config.retries?.assignment
	});

	// The directory takes a moment to show a write: the run waits that moment before the next read.
	let lastWriteAt = Number.NEGATIVE_INFINITY;
	const noteWrite = (): void => {
		lastWriteAt = now();
	};
	const settle = async (): Promise<void> => {
		const wait = lastWriteAt + waits.settleMs - now();
		if (wait > 0) await sleep(wait);
	};

	let own: OwnAccess | null = null;
	const reader: TenantReader = makeTenantReader({
		graphUrl: config.graphUrl,
		getToken: async () => {
			if (own === null || now() >= own.expiresAt) own = (await signInOwn()).access;
			return own.token;
		},
		sleep
	});

	// What a page comes to: the browser comes back, or the person says what Microsoft showed instead.
	// A request that has a next one sends the browser on to it once it came back with a code.
	async function watchPages(
		visit: Omit<PageVisit, 'url'>,
		requests: readonly PageRequest[]
	): Promise<readonly PageCame[]> {
		const [first] = requests;
		if (first === undefined) return [];
		const returns = requests.map((request, index) => {
			const next = requests[index + 1];
			return callbacks.waitForReturn({
				state: request.state,
				path: request.path,
				// All the waits start together: a page that follows another has the time of the pages before it too.
				timeoutMs: waits.pageTimeoutMs * (index + 1),
				...(next === undefined ? {} : { then: next.url })
			});
		});
		const page = person.open({ ...visit, url: first.url });
		const came: PageCame[] = [];
		try {
			for (const pending of returns) {
				const outcome = await Promise.race([
					pending.then((returned) => ({ from: 'browser' as const, returned })),
					page.typed.then((key) => ({ from: 'person' as const, key }))
				]);
				if (outcome.from === 'person') {
					callbacks.abort();
					await Promise.all(returns);
					return [{ kind: 'typed', key: outcome.key }];
				}
				if (outcome.returned.kind !== 'returned') {
					callbacks.abort();
					throw new Error('No sign-in came back in time');
				}
				came.push({ kind: 'came', params: outcome.returned.params });
				// A person who declined or was refused goes no further. The error's name is what the run records
				// of the page: Microsoft's own description may quote an account.
				if (!outcome.returned.params.has('code')) {
					const error = outcome.returned.params.get('error') ?? '';
					write(
						`Microsoft sent the browser back with ${/^[a-z_]{1,64}$/.test(error) ? `the error ${error}` : 'an error'}.\n`
					);
					callbacks.abort();
					await Promise.all(returns);
					break;
				}
			}
			return came;
		} finally {
			page.stop();
		}
	}

	const makeReturnUrl = (params: URLSearchParams): URL =>
		new URL(`${onboardingRedirectUri}?${params.toString()}`);

	// A sign-in request of the onboarding app, at the address that the code under test makes, for an
	// account.
	const makeOnboardingRequest = (
		scopes: readonly OnboardingScope[],
		address: string
	): PageRequest & { readonly verifier: string; readonly scopes: readonly OnboardingScope[] } => {
		const verifier = randomUUID() + randomUUID();
		const state = randomUUID();
		const url = addParams(
			real.makeSignInUrl({ state, codeChallenge: makeCodeChallenge(verifier), scopes }),
			{ login_hint: address }
		);
		return { state, url, path: ONBOARDING_PATH, verifier, scopes };
	};

	const readCode = (came: PageCame | undefined, what: string): string => {
		const code = came?.kind === 'came' ? came.params.get('code') : null;
		if (code !== null && code !== undefined) return code;
		const error = came?.kind === 'came' ? came.params.get('error') : null;
		throw new Error(`The ${what} gave no code${error === null ? '' : `: ${error}`}`);
	};

	// The run's own token, which reads the tenant and removes the app before each case: a sign-in of the
	// admin, with the permissions of the role's session, redeemed by the run and not by the code under
	// test. It tells the permissions that the token carries beyond those it asked for, which Entra adds
	// for each that the account consented to before (run of 2026-12-23,
	// docs/research/2026-12-23-tenant-setup-run.md, section 8.2).
	async function signInOwn(): Promise<{ access: OwnAccess; extras: readonly string[] }> {
		const scopes = listSessionScopes(config.role);
		const request = makeOnboardingRequest(scopes, config.adminAddress);
		const came = await watchPages(
			{
				account: config.adminAddress,
				instruction: PAGE_TEXTS.own,
				decision: 'accept',
				answers: []
			},
			[request]
		);
		const redeemed = await fetchTokenAnswer(
			microsoftDeps,
			'tenantSetup',
			'organizations',
			scopes,
			{
				grant_type: 'authorization_code',
				code: readCode(came[0], 'sign-in of the run’s own token'),
				redirect_uri: onboardingRedirectUri,
				code_verifier: request.verifier
			},
			ownTokenSchema
		);
		if (!redeemed.ok) {
			throw new Error(
				`The code of the run’s own token did not redeem: ${describeFailure(redeemed.failure)}`
			);
		}
		const carried = (redeemed.value.scope ?? '').split(' ').filter((word) => word !== '');
		return {
			access: { token: redeemed.value.accessToken, expiresAt: now() + waits.sessionLifetimeMs },
			extras: carried.filter(
				(word) => !scopes.some((asked) => asked === word) && !BASIC_SCOPES.has(word)
			)
		};
	}

	const held = new Map<string, HeldSession>();
	// The codes that stand for a session a case gets back, and the key of the session that a page just
	// opened, whose code the code under test redeems.
	const reservations = new Map<string, HeldSession>();
	const pendingKeys = new Map<string, string>();
	const keyOf = (address: string, scopes: readonly string[]): string =>
		`${address.toLowerCase()}|${[...scopes].sort().join(' ')}`;

	// A session that is still served, or none.
	const takeHeld = (key: string): HeldSession | null => {
		const found = held.get(key);
		if (found === undefined) return null;
		if (now() < found.openedAt + waits.sessionLifetimeMs) return found;
		found.session.end();
		held.delete(key);
		return null;
	};

	// One page for the sessions of the run, or two where the second follows the first by itself: the
	// code under test redeems each code.
	async function openSessions(
		address: string,
		kinds: readonly (readonly OnboardingScope[])[]
	): Promise<void> {
		const requests = kinds.map((scopes) => makeOnboardingRequest(scopes, address));
		const came = await watchPages(
			{
				account: address,
				instruction:
					requests.length > 1
						? `${PAGE_TEXTS.session} ${PAGE_TEXTS.sessionWithDeletion}`
						: PAGE_TEXTS.session,
				decision: 'accept',
				answers: []
			},
			requests
		);
		for (const [index, request] of requests.entries()) {
			const opened = await real.openSession({
				code: readCode(came[index], 'sign-in of a session'),
				codeVerifier: request.verifier,
				scopes: request.scopes
			});
			if (!opened.ok) throw new Error(`The code of a session did not redeem: ${opened.failure}`);
			held.set(keyOf(address, request.scopes), {
				session: opened.value,
				openedAt: now(),
				scopes: request.scopes
			});
		}
	}

	const waitUntilGone = async (appId: string, what: string): Promise<void> => {
		await waitUntil(async () => (await reader.findApplication(appId)) === null, what, {
			timeoutMs: waits.goneTimeoutMs,
			intervalMs: waits.goneIntervalMs
		});
	};

	// The onboarding app's enterprise application leaves the tenant with every consent it holds, which
	// the next sign-in asks for again.
	async function removeOnboardingApp(): Promise<void> {
		const found = await reader.findApplication(onboardingId);
		if (found === null) return;
		await reader.removeApplication(found.id);
		noteWrite();
		await waitUntilGone(onboardingId, 'the onboarding app’s enterprise application to be gone');
		await sleep(waits.settleMs);
	}

	// Each case starts from a tenant without the test app: the run removes it with its own token, and
	// checks that it is gone, since the case adds it again.
	async function removeTestApp(): Promise<void> {
		await settle();
		const found = await reader.findApplication(config.bridgeAppId);
		if (found === null) return;
		await reader.removeApplication(found.id);
		noteWrite();
		await waitUntilGone(config.bridgeAppId, 'the test app’s enterprise application to be gone');
		await sleep(waits.settleMs);
	}

	const findAccount = async (address: string): Promise<{ id: string; address: string }> => {
		const ids = await reader.findAccountIds(address);
		const [id] = ids;
		if (id === undefined || ids.length > 1) {
			throw new Error(
				`${ids.length === 0 ? 'No account' : 'More than one account'} carries ${address} in the tenant`
			);
		}
		return { id, address };
	};

	let preparing: Promise<PreparedTenant> | null = null;
	const prepare = (): Promise<PreparedTenant> => (preparing ??= doPrepare());

	async function doPrepare(): Promise<PreparedTenant> {
		const signedIn = await signInOwn();
		own = signedIn.access;
		const organization = await reader.readOrganization();
		if (
			organization.verifiedDomains.some((domain) => domain.toLowerCase() === config.guestDomain)
		) {
			throw new Error('The guest domain is one of the tenant’s verified domains');
		}
		const heldApp = await reader.findApplication(config.bridgeAppId);
		if (heldApp !== null && heldApp.displayName !== config.bridgeAppName) {
			throw new Error(
				`The tenant holds the test app’s id under the name “${heldApp.displayName}”, and the run deletes no app but “${config.bridgeAppName}”`
			);
		}
		const admin = await findAccount(config.adminAddress);
		const member = await findAccount(config.memberAddress);
		const graph = await reader.findApplication(GRAPH_APP_ID);
		if (graph === null)
			throw new Error('The tenant holds no enterprise application of Microsoft Graph');
		// A token carries what its account consented to before, asked or not, so that a session of a
		// narrower request than an earlier run's would carry more than it asks: the onboarding app leaves
		// the tenant, and the next page asks for its permissions again.
		if (signedIn.extras.length > 0) {
			write(
				'An earlier run left permissions that the next tokens would carry: the onboarding app’s ' +
					'enterprise application leaves the tenant, and Microsoft asks for its permissions again.\n'
			);
			await removeOnboardingApp();
		}
		const scopes = listSessionScopes(config.role);
		await openSessions(
			config.adminAddress,
			config.role === 'partner' ? [scopes, [...scopes, DELETE_SCOPE]] : [scopes]
		);
		return {
			organization,
			accounts: { admin, deleter: admin, member },
			graphApplicationId: graph.id
		};
	}

	// The enterprise applications of the run's two apps, with their grants and their assignments.
	async function listApplications(): Promise<readonly HeldApplication[]> {
		const prepared = await prepare();
		await settle();
		const applications: HeldApplication[] = [];
		for (const appId of [config.bridgeAppId, onboardingId]) {
			const found = await reader.findApplication(appId);
			if (found === null) continue;
			const grants = await reader.listGrants(found.id);
			applications.push({
				id: found.id,
				appId: found.appId.toLowerCase(),
				displayName: found.displayName,
				assignmentRequired: found.assignmentRequired,
				tags: [...found.tags],
				assignedAccountIds: [...(await reader.listAssignedIds(found.id))],
				grants: grants.map((grant) => ({
					consentType: toConsentType(grant.consentType),
					principalId: grant.principalId,
					resource:
						grant.resourceId === prepared.graphApplicationId ? GRAPH_APP_ID : grant.resourceId,
					scope: grant.scope
						.split(' ')
						.filter((word) => word !== '')
						.join(' ')
				}))
			});
		}
		return applications;
	}

	// What Microsoft answers an account that signs in to the test app: it depends on the app and the
	// account, not on the moment, so that the run asks it once for each situation, and a case that meets
	// the situation again has the answer it saw. An app that asks for no assignment lets every account
	// in, and one that does lets in the accounts assigned and refuses the others, but a Global
	// Administrator, who "can sign in to applications, regardless of the assignment required settings"
	// (Properties of an enterprise application, as docs/setup-m365.md quotes it): the admin of the run
	// holds no such role.
	const bridgeAnswers = new Map<string, 'signed in' | 'not assigned' | 'other'>();
	async function signInToBridge(
		who: 'admin' | 'member'
	): Promise<'signed in' | 'not assigned' | 'other'> {
		const prepared = await prepare();
		await settle();
		const address = who === 'member' ? config.memberAddress : config.adminAddress;
		const application = await reader.findApplication(config.bridgeAppId);
		const accountId = prepared.accounts[who].id;
		const isAssigned =
			application !== null && (await reader.listAssignedIds(application.id)).includes(accountId);
		const situation =
			application === null
				? `absent:${who}`
				: !application.assignmentRequired
					? 'open'
					: isAssigned
						? 'assigned'
						: `refused:${who}`;
		const known = bridgeAnswers.get(situation);
		if (known !== undefined) return known;
		const verifier = randomUUID() + randomUUID();
		const state = randomUUID();
		const url = makeUrlUnder(
			config.authorityUrl,
			`${encodeURIComponent(prepared.organization.id)}/oauth2/v2.0/authorize`
		);
		url.search = new URLSearchParams({
			client_id: config.bridgeAppId,
			response_type: 'code',
			redirect_uri: bridgeRedirectUri,
			response_mode: 'query',
			scope: SIGN_IN_SCOPES.join(' '),
			state,
			code_challenge: makeCodeChallenge(verifier),
			code_challenge_method: 'S256',
			login_hint: address
		}).toString();
		const came = await watchPages(
			{
				account: address,
				instruction: PAGE_TEXTS.bridge,
				decision: 'accept',
				answers: BRIDGE_ANSWERS
			},
			[{ state, url: url.toString(), path: BRIDGE_PATH }]
		);
		const [outcome] = came;
		const answer =
			outcome?.kind === 'typed'
				? outcome.key === 'n'
					? 'not assigned'
					: 'other'
				: outcome?.params.has('code') === true
					? 'signed in'
					: 'other';
		bridgeAnswers.set(situation, answer);
		return answer;
	}

	const signIn: TenantSetupContext['signIn'] = async (
		url,
		account,
		answer
	): Promise<SignInAnswer> => {
		const requested = new URL(url);
		const state = requested.searchParams.get('state') ?? '';
		const scopes = (requested.searchParams.get('scope') ?? '')
			.split(' ')
			.filter((word) => word !== '');
		const address = account === 'member' ? config.memberAddress : config.adminAddress;
		if (answer === 'decline') {
			// Without it, Microsoft shows no page to an account that consented already.
			const came = await watchPages(
				{ account: address, instruction: PAGE_TEXTS.decline, decision: 'decline', answers: [] },
				[
					{
						state,
						url: addParams(url, { login_hint: address, prompt: 'consent' }),
						path: ONBOARDING_PATH
					}
				]
			);
			const [outcome] = came;
			if (outcome?.kind !== 'came') throw new Error('The page gave no answer');
			return { kind: 'redirect', url: makeReturnUrl(outcome.params) };
		}
		if (account === 'member') {
			const came = await watchPages(
				{
					account: address,
					instruction: PAGE_TEXTS.member,
					decision: 'accept',
					answers: MEMBER_ANSWERS
				},
				[{ state, url: addParams(url, { login_hint: address }), path: ONBOARDING_PATH }]
			);
			const [outcome] = came;
			if (outcome?.kind === 'typed') {
				return { kind: 'refused', because: outcome.key === 'a' ? 'needs admin approval' : 'other' };
			}
			if (outcome === undefined) throw new Error('The page gave no answer');
			return { kind: 'redirect', url: makeReturnUrl(outcome.params) };
		}
		const key = keyOf(address, scopes);
		const cached = takeHeld(key);
		if (cached !== null) {
			const code = `${CACHED_CODE}${randomUUID()}`;
			reservations.set(code, cached);
			return { kind: 'redirect', url: makeReturnUrl(new URLSearchParams({ code, state })) };
		}
		const came = await watchPages(
			{ account: address, instruction: PAGE_TEXTS.session, decision: 'accept', answers: [] },
			[{ state, url: addParams(url, { login_hint: address }), path: ONBOARDING_PATH }]
		);
		const [outcome] = came;
		if (outcome?.kind !== 'came') throw new Error('The page gave no answer');
		const code = outcome.params.get('code');
		if (code !== null) pendingKeys.set(code, key);
		return { kind: 'redirect', url: makeReturnUrl(outcome.params) };
	};

	const invitedIds = new Set<string>();
	const invitedAddresses = new Set<string>();
	const hooks: CaseSessionHooks = {
		settle,
		noteWrite,
		noteInvited: ({ address }, { id }) => {
			invitedIds.add(id);
			invitedAddresses.add(address);
		}
	};

	const makeCaseSetup = (): TenantSetupMicrosoft => ({
		makeSignInUrl: (request) => real.makeSignInUrl(request),
		openSession: async (request) => {
			const reserved = reservations.get(request.code);
			if (reserved !== undefined) {
				reservations.delete(request.code);
				return { ok: true, value: makeCaseSession(reserved.session, false, hooks) };
			}
			const key = pendingKeys.get(request.code);
			pendingKeys.delete(request.code);
			const opened = await real.openSession(request);
			if (!opened.ok) return opened;
			if (key === undefined) return { ok: true, value: makeCaseSession(opened.value, true, hooks) };
			held.set(key, { session: opened.value, openedAt: now(), scopes: request.scopes });
			return { ok: true, value: makeCaseSession(opened.value, false, hooks) };
		}
	});

	// What the tenant holds of the run, by id, read with the run's own token: nothing is read where the
	// run never got one, or where it ran out, which would ask for a page that nobody is there for at the
	// end of the run.
	async function readLeftovers(notDeleted: ReadonlySet<string>): Promise<TenantLeftovers | null> {
		if (own === null || now() >= own.expiresAt) return null;
		await settle();
		const applications: { appId: string; id: string; grantIds: string[] }[] = [];
		for (const appId of [config.bridgeAppId, onboardingId]) {
			const found = await reader.findApplication(appId);
			if (found === null) continue;
			const grants = await reader.listGrants(found.id);
			applications.push({ appId, id: found.id, grantIds: grants.map(({ id }) => id) });
		}
		const accounts = new Set<string>(notDeleted);
		for (const address of invitedAddresses) {
			for (const id of await reader.findAccountIds(address)) accounts.add(id);
		}
		return { applications, accounts: [...accounts] };
	}

	return {
		makeContext: async () => {
			const prepared = await prepare();
			await removeTestApp();
			return {
				setup: makeCaseSetup(),
				bridgeAppId: config.bridgeAppId,
				onboardingAppId: onboardingId,
				signIn,
				organization: prepared.organization,
				// An address that no account carries, for each case: a guest account of an address that an earlier
				// case invited, or deleted, is not what the cases assume.
				guestAddress: `contract-${randomBytes(4).toString('hex')}@${config.guestDomain}`,
				listApplications,
				accounts: prepared.accounts,
				// What Graph cannot do stays null, and the case skips: scripted faults, the delay of a guest
				// account, the list of invitations, the accounts' own consents and accounts made on demand.
				addAccount: null,
				assignByHand: async (accountId) => {
					await settle();
					const found = await reader.findApplication(config.bridgeAppId);
					if (found === null) throw new Error('The tenant holds no test app');
					await reader.assign(found.id, accountId);
					noteWrite();
				},
				signInToBridge,
				scriptFault: null,
				listInvitations: null,
				blockInvitations: null,
				setGuestVisibleAfter: null,
				consentIndividually: null,
				close: async () => undefined
			};
		},
		finish: async () => {
			const notDeleted = new Set<string>();
			const deleter = [...held.values()].find(
				(candidate) =>
					candidate.scopes.includes(DELETE_SCOPE) &&
					now() < candidate.openedAt + waits.sessionLifetimeMs
			);
			for (const id of invitedIds) {
				const deleted = await deleter?.session.deleteAccount({ id });
				if (deleted?.ok !== true) notDeleted.add(id);
			}
			for (const { session } of held.values()) session.end();
			held.clear();
			const read = await readLeftovers(notDeleted);
			const leftovers = read ?? { applications: [], accounts: [...notDeleted] };
			write(
				read === null
					? `The run’s own token is gone, so that it read nothing of the tenant: ${describeAccounts(leftovers.accounts)}\n`
					: describeLeftovers(leftovers)
			);
			return leftovers;
		}
	};
}

function describeAccounts(accounts: readonly string[]): string {
	return accounts.length === 0
		? 'no guest account is known to stay.'
		: `the guest accounts that it could not delete, by id: ${accounts.join(', ')}.`;
}

function describeLeftovers(leftovers: TenantLeftovers): string {
	if (leftovers.applications.length === 0 && leftovers.accounts.length === 0) {
		return 'Nothing of the run stays in the tenant.\n';
	}
	return [
		'What the run leaves in the tenant, by id:',
		...leftovers.applications.map(
			({ appId, id, grantIds }) =>
				`  enterprise application ${id} of the app ${appId}, with ${grantIds.length} grant(s)${grantIds.map((grant) => ` ${grant}`).join('')}`
		),
		...leftovers.accounts.map((id) => `  guest account ${id}`),
		''
	].join('\n');
}

function toConsentType(consentType: string): 'AllPrincipals' | 'Principal' {
	if (consentType === 'AllPrincipals' || consentType === 'Principal') return consentType;
	throw new Error(`A grant has a consent type that the suite does not know: ${consentType}`);
}

// A failure of a call, as its status and code: nothing that its answer holds.
function describeFailure(failure: CallFailure): string {
	return failure.kind === 'answered'
		? `${failure.status} ${failure.code ?? 'without a code'}`
		: failure.kind;
}

function addParams(url: string, params: Readonly<Record<string, string>>): string {
	const next = new URL(url);
	for (const [name, value] of Object.entries(params)) next.searchParams.set(name, value);
	return next.toString();
}
