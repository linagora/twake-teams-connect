import { tenantId as tenantIdSchema, type Tenant } from '../../config.js';
import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import { reportError, summarizeError, type LogIds } from '../../infra/errors.js';
import { reportBridgeCredentialsRejected } from '../../modules/link/bridge-credentials.js';
import { makeCodeChallenge, type AdapterFailure } from '../../product/port.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import type { ChangeResult } from '../bridges/tenants-and-allowlist.js';
import type { ConnectionFailure } from '../schema.js';
import { changeTenantsOrAllowlistAs } from '../trace/changes.js';
import { readAuthor } from '../trace/store.js';
import { findRoleRefusal, isConnectable } from './ask.js';
import { keepFailure, recordFailedUse, type OpenedConnection, type UseStep } from './failures.js';
import type { ConnectionMicrosoft } from './microsoft.js';
import { findSpentReason } from './pending.js';
import {
	claimConnection,
	findConnection,
	findConnectionByToken,
	releaseConnection,
	saveAttempt,
	takeAttempt,
	type ConnectionRow
} from './store.js';
import {
	describeBridgeProgress,
	findTenantConflict,
	makeTenantOf,
	type BridgeProgress
} from './tenants.js';

// How long a tenant admin may take on one of Microsoft's pages, before it sends the browser back.
const ATTEMPT_LIFETIME_MS = 30 * 60 * 1000;

export interface ConnectionDeps extends BridgeRunnerDeps {
	readonly microsoft: ConnectionMicrosoft;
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

export type RedirectResult = { readonly kind: 'redirect'; readonly url: string } | Failed;

// Sends the tenant admin to Microsoft's admin consent, with a state of its own for each visit.
export async function startConsent(deps: ConnectionDeps, token: string): Promise<RedirectResult> {
	const opened = await openConnection(deps, token);
	if (opened.kind === 'failed') return opened;
	const state = makeRandomToken();
	await saveAttempt(deps.database, {
		state,
		connectionId: opened.connection.id,
		step: 'consent',
		expiresAt: new Date(Date.now() + ATTEMPT_LIFETIME_MS)
	});
	return { kind: 'redirect', url: deps.microsoft.makeConsentUrl(state) };
}

// Takes Microsoft's answer to the admin consent, once. The tenant it names is not relied on to
// authorize anything: "Never use the tenant ID value of the `tenant` parameter to authenticate or
// authorize users" (Microsoft identity platform admin consent protocols, updated 2026-12-05, read
// 2026-12-20). It is where the tenant admin signs in next, and the organization read there must be
// its.
export async function receiveConsent(
	deps: ConnectionDeps,
	query: URLSearchParams
): Promise<RedirectResult> {
	const attempt = await takeAttempt(deps.database, query.get('state') ?? '', 'consent');
	if (attempt === null) return makeFailed('step expired');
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
	await saveAttempt(deps.database, {
		state,
		connectionId: opened.connection.id,
		step: 'sign-in',
		tenantId: tenant.data,
		sealedCodeVerifier: deps.secretBox.seal(codeVerifier, makeVerifierContext(hashToken(state))),
		expiresAt: new Date(Date.now() + ATTEMPT_LIFETIME_MS)
	});
	deps.logger.info({ ...ids, tenantId: tenant.data }, 'connection consent given');
	return {
		kind: 'redirect',
		url: deps.microsoft.makeSignInUrl({
			tenantId: tenant.data,
			state,
			codeChallenge: makeCodeChallenge(codeVerifier)
		})
	};
}

export type ConnectedResult =
	| {
			readonly kind: 'connected';
			readonly connection: ConnectionRow;
			readonly bridge: BridgeRow;
			readonly tenant: Tenant;
			readonly progress: BridgeProgress;
	  }
	| Failed;

// Takes Microsoft's answer to the sign-in, once, reads the tenant's organization with it, and
// connects the tenant if it is the one that consented. The tokens of the sign-in stay in memory
// just long enough to read the organization.
export async function receiveSignIn(
	deps: ConnectionDeps,
	query: URLSearchParams
): Promise<ConnectedResult> {
	const state = query.get('state') ?? '';
	const attempt = await takeAttempt(deps.database, state, 'sign-in');
	if (attempt === null) return makeFailed('step expired');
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
	return connectTenant(deps, opened, tenant);
}

// What a change comes to once it ended: its result, or the failure nobody expected that ended it.
type ChangeEnd =
	| { readonly kind: 'ended'; readonly result: ChangeResult }
	| { readonly kind: 'threw'; readonly error: unknown };

async function settleChange(change: Promise<ChangeResult>): Promise<ChangeEnd> {
	try {
		return { kind: 'ended', result: await change };
	} catch (error: unknown) {
		return { kind: 'threw', error };
	}
}

async function awaitSaved(
	saved: Promise<BridgeRow>
): Promise<{ readonly kind: 'saved'; readonly bridge: BridgeRow }> {
	return { kind: 'saved', bridge: await saved };
}

// Joins the tenant to the bridge's tenants, once the connection is claimed: only one request
// connects a tenant through a URL. It answers once the tenant is saved: the registration and the
// start of a bridge that gets its home tenant take the control plane's update, which the Ingress's
// timeout does not wait for, so that they go on in the bridge's turn after the answer, with their
// outcome in the trace and in the bridge's state. A connection whose tenant was not saved goes back
// to its URL, for the tenant admin to try again once what stopped it is mended.
async function connectTenant(
	deps: ConnectionDeps,
	opened: OpenedConnection,
	tenant: Tenant
): Promise<ConnectedResult> {
	const { connection, bridge } = opened;
	const ids = { ...describeConnection(connection), tenantId: tenant.id };
	const conflict = findTenantConflict(bridge.tenants, tenant);
	if (conflict !== null) {
		deps.logger.info({ ...ids, conflict }, 'connection tenant refused');
		return fail(deps, 'sign-in', conflict, opened, tenant.id);
	}
	if (!(await claimConnection(deps.database, connection.id, tenant.id))) {
		// Another request used the URL since the checks, or it was revoked or expired.
		const latest = await findConnection(deps.database, connection.id);
		const spent = (latest === null ? null : findSpentReason(latest)) ?? 'used';
		return fail(deps, 'sign-in', spent, opened, tenant.id);
	}
	const saved = Promise.withResolvers<BridgeRow>();
	const end = settleChange(
		changeTenantsOrAllowlistAs(
			deps,
			// Whoever gave the URL answers for the tenant that connects through it: a tenant admin has no
			// account to be named by.
			readAuthor(connection),
			bridge.id,
			{ kind: 'connection', connectionId: connection.id, role: connection.role, tenant },
			{ onSaved: saved.resolve }
		)
	);
	const first = await Promise.race([awaitSaved(saved.promise), end]);
	if (first.kind === 'saved') {
		const progress = describeBridgeProgress(first.bridge);
		deps.logger.info({ ...ids, progress }, 'connection tenant saved');
		reportEnd(deps, end, ids).catch((error: unknown) => {
			deps.logger.error(
				{ ...ids, error: summarizeError(error) },
				'connection change end not reported'
			);
		});
		return { kind: 'connected', connection, bridge: first.bridge, tenant, progress };
	}
	if (first.kind === 'threw') {
		await releaseUnlessSaved(deps, connection, tenant);
		throw first.error;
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

// What a change that goes on after the answer comes to, which nobody waits for: it is logged, and a
// failure nobody expected is reported. It never rejects.
async function reportEnd(
	deps: ConnectionDeps,
	end: Promise<ChangeEnd>,
	ids: LogIds
): Promise<void> {
	const ended = await end;
	if (ended.kind === 'threw') {
		reportError(deps.logger, ended.error, ids, 'connection change failed after the answer');
	} else if (ended.result.kind === 'changed') {
		deps.logger.info(ids, 'connection tenant connected');
	} else {
		deps.logger.warn(
			{ ...ids, change: ended.result.kind },
			'connection tenant saved, bridge not ready'
		);
	}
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
