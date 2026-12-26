import { tenantId as tenantIdSchema, type Tenant } from '../../config.js';
import { hashToken, makeRandomToken, type Sealed } from '../../infra/crypto.js';
import { reportError } from '../../infra/errors.js';
import { reportBridgeCredentialsRejected } from '../../modules/link/bridge-credentials.js';
import { makeCodeChallenge, type AdapterFailure } from '../../product/port.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import type { ChangeResult } from '../bridges/tenants-and-allowlist.js';
import { runUntilSaved, type EndLogWords, type UntilSaved } from '../bridges/until-saved.js';
import type { Directory } from '../directory/directory.js';
import type { ConnectionFailure, ConnectionStep } from '../schema.js';
import { changeTenantsOrAllowlistAs } from '../trace/changes.js';
import { readAuthor } from '../trace/store.js';
import { findRoleRefusal, isConnectable } from './ask.js';
import { keepFailure, recordFailedUse, type OpenedConnection, type UseStep } from './failures.js';
import { LEG_LIFETIME_MS, makeLegCookieName, makeLegKey, type LegCookie } from './legs.js';
import type { ConnectionMicrosoft } from './microsoft.js';
import { findSpentReason } from './pending.js';
import {
	isOnboardingScope,
	listSessionScopes,
	listUpdateScopes,
	type OnboardingScope,
	type TenantSetupMicrosoft,
	type TenantSetupSession
} from './setup-microsoft.js';
import {
	removeOnboardingApp,
	removeOnboardingAppUnlessRunning,
	startSetupRun,
	type SetupRuns
} from './setup-run.js';
import { deleteTenantSetup } from './setups.js';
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
import { OPTIONAL_CONSENTS, readConsentWords, type OptionalConsent } from './optional-consents.js';
import { makeGuestsDigest, readUpdate, recordUpdateUse, type UpdatePlan } from './update.js';

export interface ConnectionDeps extends BridgeRunnerDeps {
	readonly microsoft: ConnectionMicrosoft;
	// The tenant setup in the tenant admin's session, null while the platform's settings name no
	// onboarding app: tenants then connect by the consent to the LINAGORA app alone, as they did
	// before the setup.
	readonly setup: TenantSetupMicrosoft | null;
	// The turns of the sessions that run, which a stop of the platform asks to end.
	readonly setupRuns: SetupRuns;
	// The organizations' people, whom a session of a partner tenant invites under their names. Null while
	// the platform's settings name no directory: the guest accounts then have no name of the directory's,
	// and Microsoft shows their address.
	readonly directory: Directory | null;
}

export interface Failed {
	readonly kind: 'failed';
	readonly failure: ConnectionFailure;
	// Whether the URL that failed is an update URL, whose page says it in its own words.
	readonly isUpdate: boolean;
}

// A connection that serves, with the plan of its session where it is an update URL.
type Opened = OpenedConnection & { readonly update: UpdatePlan | null };

// What the URL opens to: a connection URL's page, or an update URL's.
export type OpenResult = ({ readonly kind: 'open' } & Opened) | Failed;

// The connection a URL's token names, if it still serves.
export async function openConnection(deps: ConnectionDeps, token: string): Promise<OpenResult> {
	return checkConnection(deps, 'open', await findConnectionByToken(deps.database, token));
}

// Where Microsoft's page is, and the cookie that ties the leg it answers to the browser that goes
// there.
export type RedirectResult =
	{ readonly kind: 'redirect'; readonly url: string; readonly leg: LegCookie } | Failed;

// The start of a session, or the page again: the tenant admin ticked the deletion of guest accounts that the
// page listed, and the accounts that the platform finds now are not those it listed, so that they consent
// to nothing, and the page shows them the list as it stands.
export type StartResult = RedirectResult | { readonly kind: 'list changed' };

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
	// An update URL's tenant has consented to the LINAGORA app already: it has no consent of its own, and
	// this path is no path of its URL.
	if (opened.update !== null) return makeFailed('unknown', true);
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
): Promise<
	{ readonly kind: 'taken'; readonly attempt: AttemptRow; readonly browserKey: string } | Failed
> {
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

// The name of Microsoft's error, for the log. Its description, which may quote an account, stays out, and so
// does a name that is no word of the protocol, since anyone can write the address of an answer.
function readErrorName(query: URLSearchParams): string | null {
	const name = query.get('error');
	return name !== null && /^[a-z_]{1,64}$/u.test(name) ? name : null;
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
		deps.logger.info(
			{ ...ids, consented, microsoftError: readErrorName(query) },
			'connection consent not given'
		);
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

export interface Connected {
	readonly kind: 'connected';
	readonly connection: ConnectionRow;
	readonly bridge: BridgeRow;
	readonly tenant: Tenant;
	readonly progress: BridgeProgress;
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
): Promise<ConnectedResult | Declined | SetupStarted> {
	const state = query.get('state') ?? '';
	const taken = await takeLeg(deps, state, ['sign-in', 'onboarding'], browserKey);
	if (taken.kind === 'failed') return taken;
	const { attempt } = taken;
	if (attempt.step === 'onboarding') {
		return receiveOnboarding(deps, query, state, attempt, taken.browserKey);
	}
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
		deps.logger.info(
			{ ...ids, microsoftError: readErrorName(query) },
			'connection sign-in not completed'
		);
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

// What a request to start the session carries of the page's boxes: the digest of the guest accounts that the
// page listed, which the tick of the box of the deletion sends, and the optional permissions that the person
// ticked, by their words. Nothing in it is believed, only compared or looked up in what the platform knows.
export interface Ticks {
	readonly deleteGuests: string | null;
	readonly consents: readonly OptionalConsent[];
}

export const NO_TICKS: Ticks = { deleteGuests: null, consents: [] };

// Sends the tenant admin to the onboarding app's page, where they sign in and accept or decline its
// consent for their own account alone, with a state of its own for each visit.
export async function startSetup(
	deps: ConnectionDeps,
	token: string,
	ticks: Ticks = NO_TICKS
): Promise<StartResult> {
	const opened = await openConnection(deps, token);
	if (opened.kind === 'failed') return opened;
	if (deps.setup === null) {
		// An update URL has no way by hand: a platform that sets no tenant up has nothing to update.
		return opened.update === null
			? startConsent(deps, token)
			: fail(deps, 'open', 'no tenant setup', opened);
	}
	// What a tick asks to delete is the list that it names, which the platform finds again here: nothing that
	// a browser sends is believed, only compared.
	let guestIds: readonly string[] = [];
	if (ticks.deleteGuests !== null) {
		const offered = opened.update?.guests ?? [];
		if (offered.length === 0 || makeGuestsDigest(offered) !== ticks.deleteGuests)
			return { kind: 'list changed' };
		guestIds = offered.map(({ accountId }) => accountId);
	}
	// A box that the person ticked gives its permission only where the platform offers it: any for a tenant
	// that a connection URL connects, and for an update URL those that the grant is not recorded to hold.
	const consentsOffered =
		opened.update === null ? OPTIONAL_CONSENTS : opened.update.consentsOffered;
	const consents = OPTIONAL_CONSENTS.filter(
		(word) => ticks.consents.includes(word) && consentsOffered.includes(word)
	);
	const state = makeRandomToken();
	const codeVerifier = makeRandomToken();
	const scopes = findSessionScopes(opened, {
		deletesGuests: guestIds.length > 0,
		givesConsents: consents.length > 0
	});
	const leg = await saveLeg(deps, {
		state,
		connectionId: opened.connection.id,
		step: 'onboarding',
		sealedCodeVerifier: deps.secretBox.seal(
			makeLegSecret(codeVerifier, scopes, guestIds, consents),
			makeVerifierContext(hashToken(state))
		)
	});
	return {
		kind: 'redirect',
		url: deps.setup.makeSignInUrl({
			state,
			codeChallenge: makeCodeChallenge(codeVerifier),
			scopes
		}),
		leg
	};
}

// What the boxes ask of a sign-in: nothing, where none was ticked, or where a leg that an earlier platform
// sealed says nothing of them.
const NO_BOXES_TICKED = { deletesGuests: false, givesConsents: false } as const;

// The permissions that the session of this URL asks for: the tenant's role's for a connection, and what
// its changes need for an update, with the ones that the boxes that were ticked need.
function findSessionScopes(
	opened: { update: UpdatePlan | null; connection: ConnectionRow },
	ticked: { readonly deletesGuests: boolean; readonly givesConsents: boolean }
) {
	return opened.update === null
		? listSessionScopes(opened.connection.role)
		: listUpdateScopes({ ...opened.update.needs, ...ticked });
}

// What an onboarding leg seals: the PKCE verifier, the permissions that its sign-in asked for, so that
// the redemption of its code names them as they were asked, whatever the bridge and its setups say by
// the time Microsoft answers, the accounts that the tenant admin ticked the deletion of, which the
// session deletes among, and never beyond, and the optional permissions that they ticked, by their words.
// A verifier has no `|`, and a leg that an earlier platform sealed, with the verifier alone, names no
// permissions: the role's are then the ones that it asked for.
const SCOPES_SEPARATOR = '|';

function makeLegSecret(
	codeVerifier: string,
	scopes: readonly OnboardingScope[],
	guestIds: readonly string[],
	consents: readonly OptionalConsent[]
): string {
	const sealed = `${codeVerifier}${SCOPES_SEPARATOR}${scopes.join(' ')}`;
	if (consents.length > 0) {
		return `${sealed}${SCOPES_SEPARATOR}${guestIds.join(' ')}${SCOPES_SEPARATOR}${consents.join(' ')}`;
	}
	return guestIds.length === 0 ? sealed : `${sealed}${SCOPES_SEPARATOR}${guestIds.join(' ')}`;
}

function readLegSecret(secret: string): {
	readonly codeVerifier: string;
	readonly scopes: readonly OnboardingScope[] | null;
	readonly guestIds: readonly string[];
	readonly consents: readonly OptionalConsent[];
} {
	const [codeVerifier = '', scopeWords, guestWords, consentWords] = secret.split(SCOPES_SEPARATOR);
	if (scopeWords === undefined) return { codeVerifier, scopes: null, guestIds: [], consents: [] };
	const asked = scopeWords.split(' ').filter(isOnboardingScope);
	return {
		codeVerifier,
		scopes: asked.length === 0 ? null : asked,
		guestIds: (guestWords ?? '').split(' ').filter((id) => id !== ''),
		consents: readConsentWords((consentWords ?? '').split(' '))
	};
}

// What a session's sign-in comes to: the tenant is connected, and the setup runs in the platform's own
// turn, which the page at this address follows. The leg's cookie goes on for that page, which only the
// browser that started the session reads.
export interface SetupStarted {
	readonly kind: 'setup';
	readonly pageToken: string;
	readonly leg: LegCookie;
}

// The errors that Microsoft's page sends back where the onboarding app did not get the consent, as the run
// of 2026-12-26 saw them: `consent_required` from the Cancel button of the permissions, and `access_denied`,
// the error that Microsoft documents for a decline (Microsoft identity platform and OAuth 2.0 authorization
// code flow, updated 2026-12-05, read 2026-12-24), from the link back of the page that asks for an admin's
// approval.
const CONSENT_REFUSED_ERRORS: ReadonlySet<string> = new Set(['consent_required', 'access_denied']);

// Takes Microsoft's answer to the onboarding app's page, once. A tenant admin who declined goes on
// with the consent to the LINAGORA app. One who accepted has the platform set their tenant up with
// the token that Microsoft gave: it stays in memory, for this session alone.
async function receiveOnboarding(
	deps: ConnectionDeps,
	query: URLSearchParams,
	state: string,
	attempt: AttemptRow,
	browserKey: string
): Promise<SetupStarted | Declined | Failed> {
	const opened = await checkConnection(
		deps,
		'onboarding',
		await findConnection(deps.database, attempt.connectionId)
	);
	if (opened.kind === 'failed') return opened;
	const ids = describeConnection(opened.connection);
	if (CONSENT_REFUSED_ERRORS.has(query.get('error') ?? '')) {
		deps.logger.info(
			{ ...ids, microsoftError: readErrorName(query) },
			'connection onboarding app declined'
		);
		// An update URL has no way by hand: a tenant admin who declines changes nothing.
		if (opened.update !== null) return fail(deps, 'onboarding', 'consent refused', opened);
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
	const secret =
		attempt.codeVerifier === null || attempt.keyId === null
			? null
			: deps.secretBox.open(
					{ ciphertext: attempt.codeVerifier, keyId: attempt.keyId },
					makeVerifierContext(hashToken(state))
				);
	if (deps.setup === null || code === null || query.has('error') || secret === null) {
		deps.logger.info(
			{ ...ids, microsoftError: readErrorName(query) },
			'connection onboarding sign-in not completed'
		);
		return fail(deps, 'onboarding', 'sign-in refused', opened);
	}
	const { codeVerifier, scopes, guestIds, consents } = readLegSecret(secret);
	const session = await deps.setup.openSession({
		code,
		codeVerifier,
		scopes: scopes ?? findSessionScopes(opened, NO_BOXES_TICKED)
	});
	if (!session.ok) {
		deps.logger.warn({ ...ids, adapterFailure: session.failure }, 'connection session not opened');
		return fail(deps, 'onboarding', describeSessionFailure(deps, session.failure, ids), opened);
	}
	return runSession(
		deps,
		opened,
		session.value,
		ids,
		{ cookie: makeLegCookieName(state), key: browserKey },
		guestIds,
		consents
	);
}

// Connects the tenant that the session's token reads, then hands the session to the turn that makes the
// steps, which ends it. A session that does not get that far is ended here, with the deletion of the
// onboarding app, which leaves none of it in the tenant, and the token goes with it. The tenant is
// recorded incomplete once it connects, before the first step, so that a platform that stops among the
// steps leaves it so; a platform that stops between the connection and the record leaves a connected
// tenant that reads as set up by hand, with the onboarding app still in it: the window is one write
// wide, and the admin guide tells the tenant admin to delete that app where the page never came.
//
// The session of an update URL does the same for a tenant that is connected already: it checks that the
// account signed in to the tenant that the URL names, which is all it reads there before it writes
// anything, claims the URL, and takes the tenant's setup unless another session holds it. A session that
// fails at any of these deletes the onboarding app, which the sign-in's consent made, and nothing else:
// the other tenant of an account that signed in elsewhere, and the tenant of a URL that was revoked or
// used meanwhile, are left as they were. The app stays where a session of the bridge runs in that
// tenant, whose turn deletes it. Once a session holds its tenant, its turn is the only one to delete the
// app: nothing here goes on after the handover.
async function runSession(
	deps: ConnectionDeps,
	opened: Opened,
	session: TenantSetupSession,
	ids: Record<string, string>,
	browser: { readonly cookie: string; readonly key: string },
	guestIds: readonly string[],
	consents: readonly OptionalConsent[]
): Promise<SetupStarted | Failed> {
	let isHandedOver = false;
	let claimed: ConnectionRow | null = null;
	try {
		const { update } = opened;
		const ready =
			update === null
				? await connectSessionTenant(deps, opened, session, ids)
				: await claimUpdateTenant(deps, opened, update, session, ids);
		if (ready.kind === 'failed') {
			await removeOnboardingAppUnlessRunning(
				deps,
				session,
				ids,
				ready.tenantId === null ? null : { bridgeId: opened.bridge.id, tenantId: ready.tenantId }
			);
			return ready;
		}
		if (update !== null) claimed = ready.connection;
		const pageToken = makeRandomToken();
		const isStarted = await startSetupRun(deps, {
			session,
			connection: ready.connection,
			bridge: ready.bridge,
			tenant: ready.tenant,
			bridgeProgress: ready.kind === 'connected' ? ready.progress : null,
			update,
			guestIds: update === null ? [] : guestIds,
			optionalConsents: consents,
			// The use of an update URL is recorded once its session holds the tenant, and before its turn
			// writes anything, so that nothing comes before it in the trace.
			onHolding:
				update === null
					? null
					: () => recordUpdateUse(deps, ready.bridge, ready.connection, ready.tenant.id),
			pageToken,
			browserCookie: browser.cookie,
			browserHash: hashToken(browser.key),
			ids
		});
		if (!isStarted) {
			// Another session is setting the tenant up: the URL goes back to its tenant admin, who opens it
			// again once that session ended, and nothing was written in the tenant.
			await releaseConnection(deps.database, ready.connection.id);
			claimed = null;
			await removeOnboardingAppUnlessRunning(deps, session, ids, {
				bridgeId: ready.bridge.id,
				tenantId: ready.tenant.id
			});
			return fail(deps, 'onboarding', 'setup running', opened);
		}
		isHandedOver = true;
		return { kind: 'setup', pageToken, leg: { name: browser.cookie, value: browser.key } };
	} catch (error: unknown) {
		// A session that holds its tenant has a turn of its own, which deletes the app: nothing here may.
		// The first error is the one that goes on, whatever the deletion does.
		if (!isHandedOver) {
			try {
				await removeOnboardingApp(deps, session, ids);
				if (claimed !== null) await releaseConnection(deps.database, claimed.id);
			} catch (second: unknown) {
				reportError(deps.logger, second, ids, 'connection onboarding app not removed');
			}
		}
		throw error;
	} finally {
		if (!isHandedOver) session.end();
	}
}

// The tenant that an update session works in, once the URL is claimed for it: the tenant the bridge holds.
interface UpdateReady {
	readonly kind: 'update ready';
	readonly connection: ConnectionRow;
	readonly bridge: BridgeRow;
	readonly tenant: Tenant;
}

// A session that goes no further, with the tenant that its token read where it read one, whose onboarding
// app the session's consent made, and which another session of the bridge may be working in.
type Stopped = Failed & { readonly tenantId: string | null };

function stop(failed: Failed, tenantId: string | null): Stopped {
	return { ...failed, tenantId };
}

// Checks, with the session's token, that the account signed in to the tenant that the URL names, then
// claims the URL for it: only one request uses it. This reads the tenant's organization and writes
// nothing, so that an account of another tenant changes nothing in its tenant or in the URL's, and the
// refusal names neither on its page nor in the trace, which only names the URL's tenant.
async function claimUpdateTenant(
	deps: ConnectionDeps,
	opened: Opened,
	update: UpdatePlan,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<UpdateReady | Stopped> {
	const organization = await session.readOrganization();
	if (!organization.ok) {
		deps.logger.warn(
			{ ...ids, adapterFailure: organization.failure },
			'update organization not read'
		);
		return stop(
			await fail(
				deps,
				'onboarding',
				describeSessionFailure(deps, organization.failure, ids),
				opened
			),
			null
		);
	}
	const signedInTo = organization.value.id.toLowerCase();
	if (signedInTo !== update.tenant.id.toLowerCase()) {
		deps.logger.warn(ids, 'update session in another tenant');
		return stop(await fail(deps, 'onboarding', 'other tenant', opened), signedInTo);
	}
	const { connection, bridge } = opened;
	if (!(await claimConnection(deps.database, connection.id, update.tenant.id))) {
		// Another request used the URL since the checks, or it was revoked or expired.
		const latest = await findConnection(deps.database, connection.id);
		const spent = (latest === null ? null : findSpentReason(latest)) ?? 'used';
		return stop(await fail(deps, 'onboarding', spent, opened), update.tenant.id);
	}
	return { kind: 'update ready', connection, bridge, tenant: update.tenant };
}

// Reads the organization with the session's token and connects the tenant it names, which a connection
// by hand does the same way.
async function connectSessionTenant(
	deps: ConnectionDeps,
	opened: OpenedConnection,
	session: TenantSetupSession,
	ids: Record<string, string>
): Promise<Connected | Stopped> {
	const organization = await session.readOrganization();
	if (!organization.ok) {
		deps.logger.warn(
			{ ...ids, adapterFailure: organization.failure },
			'connection organization not read'
		);
		return stop(
			await fail(
				deps,
				'onboarding',
				describeSessionFailure(deps, organization.failure, ids),
				opened
			),
			null
		);
	}
	const tenant = makeTenantOf(organization.value);
	if (tenant === null) {
		deps.logger.warn(
			{ ...ids, tenantId: organization.value.id },
			'connection organization unusable'
		);
		return stop(
			await fail(deps, 'onboarding', 'unusable organization', opened, organization.value.id),
			organization.value.id.toLowerCase()
		);
	}
	const connected = await connectTenant(deps, opened, tenant, 'onboarding');
	return connected.kind === 'failed' ? stop(connected, tenant.id) : connected;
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
			progress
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
	if (bridge === null) return makeFailed('bridge unavailable', connection.forTenantId !== null);
	const opened = { connection, bridge };
	const spent = findSpentReason(connection);
	if (spent !== null) return fail(deps, step, spent, opened, consentedId);
	if (!isConnectable(bridge)) return fail(deps, step, 'bridge unavailable', opened, consentedId);
	if (connection.forTenantId === null) {
		const refusal = findRoleRefusal(bridge, connection.role);
		return refusal === null
			? { kind: 'open', update: null, ...opened }
			: fail(deps, step, refusal, opened, consentedId);
	}
	// An update URL is for a tenant that the bridge holds and that a session set up, as it was when the
	// URL was asked for: a tenant disconnected since, or connected again by hand, has nothing to update.
	const read = await readUpdate(deps.database, bridge, connection);
	return read.kind === 'plan'
		? { kind: 'open', update: read.plan, ...opened }
		: fail(deps, step, 'no tenant setup', opened);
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

function makeFailed(failure: ConnectionFailure, isUpdate = false): Failed {
	return { kind: 'failed', failure, isUpdate };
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
	return makeFailed(failure, opened.connection.forTenantId !== null);
}

// A verifier opens only for the state it was sealed with.
function makeVerifierContext(stateHash: string): string {
	return `connection-code-verifier:${stateHash}`;
}
