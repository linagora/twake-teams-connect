import { tenantId as tenantIdSchema, type Tenant } from '../../config.js';
import { hashToken, makeRandomToken, type Sealed } from '../../infra/crypto.js';
import { reportError } from '../../infra/errors.js';
import { reportBridgeCredentialsRejected } from '../../modules/link/bridge-credentials.js';
import { makeCodeChallenge, SIGN_IN_SCOPES, type AdapterFailure } from '../../product/port.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import type { ChangeResult } from '../bridges/tenants-and-allowlist.js';
import { runUntilSaved, type EndLogWords, type UntilSaved } from '../bridges/until-saved.js';
import type { ConnectionFailure, ConnectionStep, SetupStep, TraceTarget } from '../schema.js';
import { changeTenantsOrAllowlistAs } from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import { findRoleRefusal, isConnectable } from './ask.js';
import { keepFailure, recordFailedUse, type OpenedConnection, type UseStep } from './failures.js';
import { LEG_LIFETIME_MS, makeLegCookieName, makeLegKey, type LegCookie } from './legs.js';
import type { ConnectionMicrosoft } from './microsoft.js';
import { findSpentReason } from './pending.js';
import type {
	EnterpriseApplication,
	TenantSetupMicrosoft,
	TenantSetupSession
} from './setup-microsoft.js';
import { deleteTenantSetup, saveTenantSetup } from './setups.js';
import {
	claimConnection,
	findConnection,
	findConnectionByToken,
	releaseConnection,
	saveAttempt,
	takeAttempt,
	type AttemptRow,
	type ConnectionRow,
	type TakenAttempt
} from './store.js';
import {
	describeBridgeProgress,
	findTenantConflict,
	makeTenantOf,
	type BridgeProgress
} from './tenants.js';

export interface ConnectionDeps extends BridgeRunnerDeps {
	readonly microsoft: ConnectionMicrosoft;
	// The tenant setup in the tenant admin's session, null while the platform's settings name no
	// onboarding app: tenants then connect by the consent to the LINAGORA app alone, as they did
	// before the setup.
	readonly setup: TenantSetupMicrosoft | null;
}

export interface Failed {
	readonly kind: 'failed';
	readonly failure: ConnectionFailure;
}

export type OpenResult = ({ readonly kind: 'open' } & OpenedConnection) | Failed;

// The connection a URL's token names, if it still serves.
export async function openConnection(deps: ConnectionDeps, token: string): Promise<OpenResult> {
	return checkConnection(deps, 'open', await findConnectionByToken(deps.database, token));
}

// Where Microsoft's page is, and the cookie that ties the leg it answers to the browser that goes
// there.
export type RedirectResult =
	{ readonly kind: 'redirect'; readonly url: string; readonly leg: LegCookie } | Failed;

// Saves a leg that Microsoft will send the browser back from, under a key that only the browser it
// goes to holds, in the cookie that the answer sets.
async function saveLeg(
	deps: ConnectionDeps,
	values: {
		readonly state: string;
		readonly connectionId: string;
		readonly step: ConnectionStep;
		readonly tenantId?: string;
		readonly sealedCodeVerifier?: Sealed;
	}
): Promise<LegCookie> {
	const browserKey = makeLegKey();
	await saveAttempt(deps.database, {
		...values,
		browserKey,
		expiresAt: new Date(Date.now() + LEG_LIFETIME_MS)
	});
	return { name: makeLegCookieName(values.state), value: browserKey };
}

// Sends the tenant admin to Microsoft's admin consent, with a state of its own for each visit.
export async function startConsent(deps: ConnectionDeps, token: string): Promise<RedirectResult> {
	const opened = await openConnection(deps, token);
	if (opened.kind === 'failed') return opened;
	const state = makeRandomToken();
	const leg = await saveLeg(deps, { state, connectionId: opened.connection.id, step: 'consent' });
	return { kind: 'redirect', url: deps.microsoft.makeConsentUrl(state), leg };
}

// Takes Microsoft's answer to a leg, once, for the browser that gives the leg's key. The answer of
// another browser is a use of the URL that failed, which stays pending, and leaves the leg to its
// own browser.
async function takeLeg(
	deps: ConnectionDeps,
	state: string,
	step: ConnectionStep | readonly ConnectionStep[],
	browserKey: string | null
): Promise<{ readonly kind: 'taken'; readonly attempt: AttemptRow } | Failed> {
	const taken: TakenAttempt = await takeAttempt(deps.database, state, step, browserKey);
	if (taken.kind === 'taken') return taken;
	if (taken.kind === 'none') return makeFailed('step expired');
	const opened = await checkConnection(
		deps,
		taken.step,
		await findConnection(deps.database, taken.connectionId),
		taken.tenantId
	);
	if (opened.kind === 'failed') return opened;
	deps.logger.info(
		{ ...describeConnection(opened.connection), step: taken.step },
		'connection answer in another browser'
	);
	return fail(deps, taken.step, 'other browser', opened, taken.tenantId);
}

// Takes Microsoft's answer to the admin consent, once. The tenant it names is not relied on to
// authorize anything: "Never use the tenant ID value of the `tenant` parameter to authenticate or
// authorize users" (Microsoft identity platform admin consent protocols, updated 2026-12-05, read
// 2026-12-20). It is where the tenant admin signs in next, and the organization read there must be
// its.
export async function receiveConsent(
	deps: ConnectionDeps,
	query: URLSearchParams,
	browserKey: string | null
): Promise<RedirectResult> {
	const taken = await takeLeg(deps, query.get('state') ?? '', 'consent', browserKey);
	if (taken.kind === 'failed') return taken;
	const { attempt } = taken;
	const opened = await checkConnection(
		deps,
		'consent',
		await findConnection(deps.database, attempt.connectionId)
	);
	if (opened.kind === 'failed') return opened;
	const ids = describeConnection(opened.connection);
	// An answer that carries an error says admin_consent=True too.
	const consented = query.get('admin_consent')?.toLowerCase() === 'true' && !query.has('error');
	const tenant = tenantIdSchema.safeParse(query.get('tenant'));
	if (!consented || !tenant.success) {
		deps.logger.info({ ...ids, consented }, 'connection consent not given');
		return fail(deps, 'consent', 'consent refused', opened);
	}
	const state = makeRandomToken();
	const codeVerifier = makeRandomToken();
	const leg = await saveLeg(deps, {
		state,
		connectionId: opened.connection.id,
		step: 'sign-in',
		tenantId: tenant.data,
		sealedCodeVerifier: deps.secretBox.seal(codeVerifier, makeVerifierContext(hashToken(state)))
	});
	deps.logger.info({ ...ids, tenantId: tenant.data }, 'connection consent given');
	return {
		kind: 'redirect',
		url: deps.microsoft.makeSignInUrl({
			tenantId: tenant.data,
			state,
			codeChallenge: makeCodeChallenge(codeVerifier)
		}),
		leg
	};
}

// How the tenant was set up when it connected: by hand, which the tenant admin does with the page's
// steps, or by the platform's session, which may stop at a step.
export type SetupOutcome =
	| { readonly kind: 'by hand' }
	| { readonly kind: 'done' }
	| { readonly kind: 'incomplete'; readonly step: SetupStep };

export interface Connected {
	readonly kind: 'connected';
	readonly connection: ConnectionRow;
	readonly bridge: BridgeRow;
	readonly tenant: Tenant;
	readonly progress: BridgeProgress;
	readonly setup: SetupOutcome;
}

export type ConnectedResult = Connected | Failed;

// The tenant admin declined the onboarding app's consent page: Microsoft's admin consent for the
// LINAGORA app, as before the setup, is where they go on, with the leg that it answers to already
// saved, and tied to the browser that holds this cookie.
export interface Declined {
	readonly kind: 'declined';
	readonly consentUrl: string;
	readonly leg: LegCookie;
}

// Takes Microsoft's answer to the sign-in, once, reads the tenant's organization with it, and
// connects the tenant if it is the one that consented. The tokens of the sign-in stay in memory
// just long enough to read the organization.
export async function receiveSignIn(
	deps: ConnectionDeps,
	query: URLSearchParams,
	browserKey: string | null
): Promise<ConnectedResult | Declined> {
	const state = query.get('state') ?? '';
	const taken = await takeLeg(deps, state, ['sign-in', 'onboarding'], browserKey);
	if (taken.kind === 'failed') return taken;
	const { attempt } = taken;
	if (attempt.step === 'onboarding') return receiveOnboarding(deps, query, state, attempt);
	// The tenant that consented, which the sign-in is for, and the failures of the sign-in name.
	const consentedId = attempt.tenantId;
	const opened = await checkConnection(
		deps,
		'sign-in',
		await findConnection(deps.database, attempt.connectionId),
		consentedId
	);
	if (opened.kind === 'failed') return opened;
	const ids = describeConnection(opened.connection);
	const code = query.get('code');
	if (code === null || query.has('error') || consentedId === null) {
		deps.logger.info(ids, 'connection sign-in not completed');
		return fail(deps, 'sign-in', 'sign-in refused', opened, consentedId);
	}
	const codeVerifier =
		attempt.codeVerifier === null || attempt.keyId === null
			? null
			: deps.secretBox.open(
					{ ciphertext: attempt.codeVerifier, keyId: attempt.keyId },
					makeVerifierContext(hashToken(state))
				);
	if (codeVerifier === null) return fail(deps, 'sign-in', 'sign-in refused', opened, consentedId);
	const read = await deps.microsoft.readOrganization({
		tenantId: consentedId,
		code,
		codeVerifier
	});
	if (!read.ok) {
		deps.logger.warn(
			{ ...ids, tenantId: consentedId, adapterFailure: read.failure },
			'connection organization not read'
		);
		return fail(
			deps,
			'sign-in',
			describeAdapterFailure(deps, read.failure, ids),
			opened,
			consentedId
		);
	}
	if (read.value.id.toLowerCase() !== consentedId) {
		deps.logger.warn({ ...ids, tenantId: consentedId }, 'connection signed in to another tenant');
		return fail(deps, 'sign-in', 'other tenant', opened, consentedId);
	}
	const tenant = makeTenantOf(read.value);
	if (tenant === null) {
		deps.logger.warn({ ...ids, tenantId: consentedId }, 'connection organization unusable');
		return fail(deps, 'sign-in', 'unusable organization', opened, consentedId);
	}
	const connected = await connectTenant(deps, opened, tenant);
	// A tenant connected by hand has no record of a session: one left by an earlier connection of the
	// same tenant would say that a session set it up.
	if (connected.kind === 'connected') {
		await deleteTenantSetup(deps.database, {
			bridgeId: connected.bridge.id,
			tenantId: connected.tenant.id
		});
	}
	return connected;
}

// Sends the tenant admin to the onboarding app's page, where they sign in and accept or decline its
// consent for their own account alone, with a state of its own for each visit.
export async function startSetup(deps: ConnectionDeps, token: string): Promise<RedirectResult> {
	if (deps.setup === null) return startConsent(deps, token);
	const opened = await openConnection(deps, token);
	if (opened.kind === 'failed') return opened;
	const state = makeRandomToken();
	const codeVerifier = makeRandomToken();
	const leg = await saveLeg(deps, {
		state,
		connectionId: opened.connection.id,
		step: 'onboarding',
		sealedCodeVerifier: deps.secretBox.seal(codeVerifier, makeVerifierContext(hashToken(state)))
	});
	return {
		kind: 'redirect',
		url: deps.setup.makeSignInUrl({ state, codeChallenge: makeCodeChallenge(codeVerifier) }),
		leg
	};
}

// The English words that the trace gives for why a step of the setup stopped, as an application
// shows them.
const SETUP_REASONS: Readonly<Record<AdapterFailure, string>> = {
	REFUSED: 'refused',
	UNSUPPORTED: 'unsupported',
	NOT_FOUND: 'not found',
	RATE_LIMITED: 'rate limited',
	TRANSIENT: 'microsoft unavailable',
	UNKNOWN: 'unknown',
	SIGN_IN_REQUIRED: 'sign-in required',
	CREDENTIALS_REJECTED: 'credentials rejected',
	QUOTA_REACHED: 'quota reached'
};

interface SetupStop {
	readonly step: SetupStep;
	readonly failure: AdapterFailure;
}

type SessionOutcome =
	| { readonly kind: 'failed'; readonly failed: Failed }
	| { readonly kind: 'connected'; readonly connected: Connected; readonly stop: SetupStop | null };

// Takes Microsoft's answer to the onboarding app's page, once. A tenant admin who declined goes on
// with the consent to the LINAGORA app. One who accepted has the platform set their tenant up with
// the token that Microsoft gave: it stays in memory, for this session alone.
async function receiveOnboarding(
	deps: ConnectionDeps,
	query: URLSearchParams,
	state: string,
	attempt: AttemptRow
): Promise<ConnectedResult | Declined> {
	const opened = await checkConnection(
		deps,
		'onboarding',
		await findConnection(deps.database, attempt.connectionId)
	);
	if (opened.kind === 'failed') return opened;
	const ids = describeConnection(opened.connection);
	if (query.get('error') === 'access_denied') {
		deps.logger.info(ids, 'connection onboarding app declined');
		await recordFailedUse(deps, 'onboarding', 'consent refused', opened, null);
		const consentState = makeRandomToken();
		const leg = await saveLeg(deps, {
			state: consentState,
			connectionId: opened.connection.id,
			step: 'consent'
		});
		return { kind: 'declined', consentUrl: deps.microsoft.makeConsentUrl(consentState), leg };
	}
	const code = query.get('code');
	const codeVerifier =
		attempt.codeVerifier === null || attempt.keyId === null
			? null
			: deps.secretBox.open(
					{ ciphertext: attempt.codeVerifier, keyId: attempt.keyId },
					makeVerifierContext(hashToken(state))
				);
	if (deps.setup === null || code === null || query.has('error') || codeVerifier === null) {
		deps.logger.info(ids, 'connection onboarding sign-in not completed');
		return fail(deps, 'onboarding', 'sign-in refused', opened);
	}
	const session = await deps.setup.openSession({ code, codeVerifier });
	if (!session.ok) {
		deps.logger.warn({ ...ids, adapterFailure: session.failure }, 'connection session not opened');
		return fail(deps, 'onboarding', describeSessionFailure(deps, session.failure, ids), opened);
	}
	return runSession(deps, opened, session.value, ids);
}

// The session's steps, then the deletion of the onboarding app, whatever came before: a step that
// failed, or threw, leaves none of the onboarding app in the tenant, and the token goes with the
// session.
async function runSession(
	deps: ConnectionDeps,
	opened: OpenedConnection,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<ConnectedResult> {
	try {
		let outcome: SessionOutcome;
		try {
			outcome = await connectAndSetUp(deps, opened, session, ids);
		} catch (error: unknown) {
			// The first error is the one that goes on, whatever the deletion does.
			try {
				await removeOnboardingApp(deps, session, ids);
			} catch (second: unknown) {
				reportError(deps.logger, second, ids, 'connection onboarding app not removed');
			}
			throw error;
		}
		const removal = await removeOnboardingApp(deps, session, ids);
		if (outcome.kind === 'failed') return outcome.failed;
		const stop: SetupStop | null =
			outcome.stop ?? (removal === null ? null : { step: 'cleanup', failure: removal });
		const { connected } = outcome;
		const target = { bridgeId: connected.bridge.id, tenantId: connected.tenant.id };
		await saveTenantSetup(
			deps.database,
			target,
			stop === null
				? { state: 'done', failedStep: null }
				: { state: 'incomplete', failedStep: stop.step }
		);
		await recordSetup(deps, connected, stop);
		deps.logger.info(
			{ ...ids, tenantId: connected.tenant.id, ...(stop === null ? {} : { step: stop.step }) },
			stop === null ? 'connection tenant set up' : 'connection tenant set up in part'
		);
		return {
			...connected,
			setup: stop === null ? { kind: 'done' } : { kind: 'incomplete', step: stop.step }
		};
	} finally {
		// The token goes with the session, though the deletion or the record threw.
		session.end();
	}
}

// Reads the organization with the session's token, connects the tenant it names, and makes the
// setup's steps. The tenant is recorded incomplete after it connects and before the first step, so
// that a platform that stops among the steps leaves it so. A platform that stops between the
// connection and the record leaves a connected tenant that reads as set up by hand, with the
// onboarding app still in it: the window is one write wide, and the admin guide tells the tenant
// admin to delete that app where the page never came.
async function connectAndSetUp(
	deps: ConnectionDeps,
	opened: OpenedConnection,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<SessionOutcome> {
	const organization = await session.readOrganization();
	if (!organization.ok) {
		deps.logger.warn(
			{ ...ids, adapterFailure: organization.failure },
			'connection organization not read'
		);
		const failure = describeSessionFailure(deps, organization.failure, ids);
		return { kind: 'failed', failed: await fail(deps, 'onboarding', failure, opened) };
	}
	const tenant = makeTenantOf(organization.value);
	if (tenant === null) {
		deps.logger.warn(
			{ ...ids, tenantId: organization.value.id },
			'connection organization unusable'
		);
		const failed = await fail(
			deps,
			'onboarding',
			'unusable organization',
			opened,
			organization.value.id
		);
		return { kind: 'failed', failed };
	}
	const connected = await connectTenant(deps, opened, tenant, 'onboarding');
	if (connected.kind === 'failed') return { kind: 'failed', failed: connected };
	await saveTenantSetup(
		deps.database,
		{ bridgeId: connected.bridge.id, tenantId: tenant.id },
		{ state: 'incomplete', failedStep: null }
	);
	const stop = await ensureLinagoraApp(deps, session, { ...ids, tenantId: tenant.id });
	return { kind: 'connected', connected, stop };
}

// The LINAGORA app's enterprise application, where the tenant holds none, and the grant of its six
// permissions to every account of the tenant, which Microsoft's page does not show the tenant admin.
async function ensureLinagoraApp(
	deps: ConnectionDeps,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<SetupStop | null> {
	const appId = deps.config.microsoft.client.clientId;
	const stopAt = (step: SetupStep, failure: AdapterFailure): SetupStop => {
		deps.logger.warn({ ...ids, step, adapterFailure: failure }, 'connection setup step failed');
		return { step, failure };
	};
	const found = await session.findApplication(appId);
	if (!found.ok) return stopAt('application', found.failure);
	let application: EnterpriseApplication | null = found.value;
	if (application === null) {
		const added = await session.addApplication(appId);
		if (!added.ok) return stopAt('application', added.failure);
		application = added.value;
	}
	const granted = await session.grantToAllAccounts(application, SIGN_IN_SCOPES);
	return granted.ok ? null : stopAt('grant', granted.failure);
}

// Deletes the onboarding app's enterprise application from the tenant, which the token survives:
// null when none is left in it, else why the deletion failed.
async function removeOnboardingApp(
	deps: ConnectionDeps,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<AdapterFailure | null> {
	const clientId = deps.config.onboarding?.clientId;
	if (clientId === undefined) return null;
	const found = await session.findApplication(clientId);
	const removed =
		found.ok && found.value !== null ? await session.removeApplication(found.value) : found;
	if (removed.ok) return null;
	deps.logger.warn(
		{ ...ids, step: 'cleanup', adapterFailure: removed.failure },
		'connection setup step failed'
	);
	return removed.failure;
}

// The trace names the connection, the bridge and the tenant, as `connection.use` does, since the
// tenant admin has no account to be named by.
async function recordSetup(
	deps: ConnectionDeps,
	{ connection, bridge, tenant }: Connected,
	stop: SetupStop | null
): Promise<void> {
	const targets: TraceTarget[] = [
		{ kind: 'bridge', id: bridge.id, change: null },
		{ kind: 'tenant', id: tenant.id, change: null },
		{ kind: 'connection', id: connection.id, change: null }
	];
	await recordChange(deps, readAuthor(connection), {
		action: 'tenant.setup',
		organizationId: bridge.organizationId,
		targets,
		outcome: stop === null ? 'done' : 'failed',
		...(stop === null ? {} : { step: stop.step, reason: SETUP_REASONS[stop.failure] })
	});
}

// What the log says of a connection's change once it ended after the answer.
const END_LOG_WORDS: EndLogWords = {
	made: 'connection tenant connected',
	notReady: 'connection tenant saved, bridge not ready',
	failed: 'connection change failed after the answer',
	notReported: 'connection change end not reported'
};

// Joins the tenant to the bridge's tenants, once the connection is claimed: only one request
// connects a tenant through a URL. It answers once the tenant is saved: the registration and the
// start of a bridge that gets its home tenant take the control plane's update, which the Ingress's
// timeout does not wait for, so that they go on in the bridge's turn after the answer, with their
// outcome in the trace and in the bridge's state. A connection whose tenant was not saved goes back
// to its URL, for the tenant admin to try again once what stopped it is mended.
async function connectTenant(
	deps: ConnectionDeps,
	opened: OpenedConnection,
	tenant: Tenant,
	step: UseStep = 'sign-in'
): Promise<ConnectedResult> {
	const { connection, bridge } = opened;
	const ids = { ...describeConnection(connection), tenantId: tenant.id };
	const conflict = findTenantConflict(bridge.tenants, tenant);
	if (conflict !== null) {
		deps.logger.info({ ...ids, conflict }, 'connection tenant refused');
		return fail(deps, step, conflict, opened, tenant.id);
	}
	if (!(await claimConnection(deps.database, connection.id, tenant.id))) {
		// Another request used the URL since the checks, or it was revoked or expired.
		const latest = await findConnection(deps.database, connection.id);
		const spent = (latest === null ? null : findSpentReason(latest)) ?? 'used';
		return fail(deps, step, spent, opened, tenant.id);
	}
	let first: UntilSaved;
	try {
		first = await runUntilSaved(
			deps.logger,
			ids,
			(listener) =>
				changeTenantsOrAllowlistAs(
					deps,
					// Whoever gave the URL answers for the tenant that connects through it: a tenant admin has
					// no account to be named by.
					readAuthor(connection),
					bridge.id,
					{ kind: 'connection', connectionId: connection.id, role: connection.role, tenant },
					listener
				),
			END_LOG_WORDS
		);
	} catch (error: unknown) {
		await releaseUnlessSaved(deps, connection, tenant);
		throw error;
	}
	if (first.kind === 'saved') {
		const progress = describeBridgeProgress(first.bridge);
		deps.logger.info({ ...ids, progress }, 'connection tenant saved');
		return {
			kind: 'connected',
			connection,
			bridge: first.bridge,
			tenant,
			progress,
			setup: { kind: 'by hand' }
		};
	}
	// The change ended before it saved the tenant: the bridge refused it, or is gone, or could not be
	// made ready to restart, and nothing of its tenants changed, even where another request has joined
	// the tenant since.
	const { result } = first;
	const latest = await findBridge(deps.database, bridge.id);
	deps.logger.warn({ ...ids, change: result.kind }, 'connection tenant not saved');
	await releaseConnection(deps.database, connection.id);
	// The change recorded the use as it ended: the URL only keeps why, for the list.
	const failure = describeUnsaved(result, latest, connection, tenant);
	await keepFailure(deps, connection, failure);
	return makeFailed(failure);
}

// Why the change joined the tenant to nothing: the bridge is gone, or another request joined the
// tenant, or its name, or a home tenant, to the bridge between this request's check and the change.
function describeUnsaved(
	result: ChangeResult,
	latest: BridgeRow | null,
	connection: ConnectionRow,
	tenant: Tenant
): ConnectionFailure {
	if (result.kind === 'not found' || result.kind === 'not running' || latest === null) {
		return 'bridge unavailable';
	}
	return (
		findTenantConflict(latest.tenants, tenant) ??
		findRoleRefusal(latest, connection.role) ??
		'not connected'
	);
}

// A change that threw may have saved the tenant before it did: the connection goes back to its URL
// only when it did not.
async function releaseUnlessSaved(
	deps: ConnectionDeps,
	connection: ConnectionRow,
	tenant: Tenant
): Promise<void> {
	const saved = await findBridge(deps.database, connection.bridgeId);
	if (saved === null || findTenantConflict(saved.tenants, tenant) !== 'already connected') {
		await releaseConnection(deps.database, connection.id);
	}
}

// Whether the connection can still be used, at the step the tenant admin is at. A URL the platform
// does not know, and an answer of Microsoft that no connection is behind, fail with no record: the
// trace names the organization they would be about.
async function checkConnection(
	deps: ConnectionDeps,
	step: UseStep,
	connection: ConnectionRow | null,
	consentedId: string | null = null
): Promise<OpenResult> {
	if (connection === null) return makeFailed('unknown');
	const bridge = await findBridge(deps.database, connection.bridgeId);
	if (bridge === null) return makeFailed('bridge unavailable');
	const opened = { connection, bridge };
	const spent = findSpentReason(connection);
	if (spent !== null) return fail(deps, step, spent, opened, consentedId);
	if (!isConnectable(bridge)) return fail(deps, step, 'bridge unavailable', opened, consentedId);
	const refusal = findRoleRefusal(bridge, connection.role);
	return refusal === null
		? { kind: 'open', ...opened }
		: fail(deps, step, refusal, opened, consentedId);
}

function describeConnection(connection: ConnectionRow): Record<string, string> {
	return { bridge: connection.bridgeId, connection: connection.id, role: connection.role };
}

// What Microsoft's failure means to the tenant admin. The platform's own credentials rejected
// raise an alert, since only a platform admin can mend them.
function describeAdapterFailure(
	deps: ConnectionDeps,
	failure: AdapterFailure,
	ids: Record<string, string>
): ConnectionFailure {
	switch (failure) {
		case 'CREDENTIALS_REJECTED':
			reportBridgeCredentialsRejected(deps.logger, ids);
			return 'credentials rejected';
		case 'REFUSED':
			return 'sign-in refused';
		default:
			return 'microsoft unavailable';
	}
}

// What Microsoft's failure means to the tenant admin of a session. The onboarding app's own
// credentials rejected raise an alert too, which only a platform admin can mend.
function describeSessionFailure(
	deps: ConnectionDeps,
	failure: AdapterFailure,
	ids: Record<string, string>
): ConnectionFailure {
	if (failure === 'CREDENTIALS_REJECTED') {
		deps.logger.error(ids, "the onboarding app's credentials were rejected");
		return 'credentials rejected';
	}
	return describeAdapterFailure(deps, failure, ids);
}

function makeFailed(failure: ConnectionFailure): Failed {
	return { kind: 'failed', failure };
}

// A failure of a connection that is known: it joins the trace, and the URL that stays pending keeps
// why, before the page says it.
async function fail(
	deps: ConnectionDeps,
	step: UseStep,
	failure: ConnectionFailure,
	opened: OpenedConnection,
	tenantId: string | null = null
): Promise<Failed> {
	await recordFailedUse(deps, step, failure, opened, tenantId);
	return makeFailed(failure);
}

// A verifier opens only for the state it was sealed with.
function makeVerifierContext(stateHash: string): string {
	return `connection-code-verifier:${stateHash}`;
}
