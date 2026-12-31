import { and, desc, eq, isNotNull, isNull, lt, notInArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';

import type { Tenant } from '../../config.js';
import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { hashToken, makeRandomToken, type SecretBox } from '../../infra/crypto.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { readLanguage, sendPage } from '../../infra/pages.js';
import { makeUrlUnder } from '../../infra/url.js';
import type { LinkKind } from '../../notices.js';
import { makeCodeChallenge, type TeamsAdapter } from '../../product/port.js';
import { addCatchUp } from '../catch-up/catch-ups.js';
import { enqueueReviewsOfStartedLink } from '../room-reviews/queue.js';
import { addSubscription, restartSubscription } from '../subscription/subscriptions.js';
import { findAllowedTenant, isSameAddress, type Allowlist } from './allowlist.js';
import { reportBridgeCredentialsRejected } from './bridge-credentials.js';
import {
	describeCallbackOutcome,
	describeLinkedUrl,
	describeNoDoublePuppet,
	describeOtherAccount,
	describeSignInFailed,
	describeUnknownSignInUrl,
	type CallbackOutcomeKind
} from './pages.js';
import { openLinkPeriod } from './periods.js';
import { sealRefreshToken } from './refresh-token.js';
import { links, pendingSignIns, signInUrls } from './schema.js';

// The visits of sign-in URLs kept at once of one internal user for one tenant.
const MOST_PENDING_SIGN_INS = 20;

export interface SignInRoutesDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAdapter;
	readonly fetchDoublePuppetUserId: HomeserverGateway['fetchDoublePuppetUserId'];
	readonly allowlist: Allowlist;
	readonly secretBox: SecretBox;
	readonly logger: Logger;
	// Where Microsoft sends the browser back, which forwards the callback to this bridge.
	readonly redirectUri: string;
	// What each state starts with, by which a platform finds a callback's bridge.
	readonly statePrefix: string;
	readonly twakeChatUrl: string;
	readonly signInTimeoutMs: number;
	// A link made queued its confirmation in the homeserver outbox, and its subscription for the
	// subscription manager.
	readonly onLinked: () => void;
}

// The sign-in, as browsers reach it: a sign-in URL opens a sign-in at its tenant, with a state of
// its own for each visit; the callback makes the link. A failure is reported, and its page says so
// rather than Fastify's, which would show the error's message.
export function registerSignInRoutes(app: FastifyInstance, deps: SignInRoutesDeps): void {
	app.get('/signin/callback', async (request, reply) => {
		const language = readLanguage(request);
		try {
			const query = new URL(request.url, 'http://bridge').searchParams;
			const outcome = await completeSignIn(deps, query);
			deps.logger.info(
				{ tenantId: outcome.tenantId, linkId: outcome.linkId, outcome: outcome.kind },
				'sign-in callback'
			);
			const page =
				outcome.kind === 'other account'
					? describeOtherAccount(language, outcome.accountEmail)
					: describeCallbackOutcome(language, outcome.kind, outcome.tenantName, deps.twakeChatUrl);
			return await sendPage(reply, page);
		} catch (error: unknown) {
			reportError(deps.logger, error, { requestId: request.id }, 'sign-in callback failed');
			return sendPage(reply, describeSignInFailed(language));
		}
	});

	app.get<{ Params: { token: string } }>('/signin/:token', async (request, reply) => {
		const language = readLanguage(request);
		try {
			const started = await startSignIn(deps, request.params.token);
			switch (started.kind) {
				case 'unknown url':
					return await sendPage(reply, describeUnknownSignInUrl(language));
				case 'tenant linked':
					return await sendPage(reply, describeLinkedUrl(language, started.tenant.name));
				case 'no double puppet': {
					const ids = { tenantId: started.tenant.id };
					deps.logger.warn(
						started.failure === null
							? { ...ids, answeredFor: 'another user' }
							: makeFailureIds(started.failure, ids),
						'sign-in refused: the homeserver does not let the bridge act as the user'
					);
					return await sendPage(reply, describeNoDoublePuppet(language));
				}
				case 'homeserver unavailable':
					deps.logger.warn(
						makeFailureIds(started.failure, { tenantId: started.tenant.id }),
						'sign-in not started: the homeserver did not answer whether the bridge acts as the user'
					);
					return await sendPage(reply, describeSignInFailed(language));
				case 'started':
					deps.logger.info({ tenantId: started.tenant.id }, 'sign-in started');
					return reply
						.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
						.redirect(started.authorizeUrl, 302);
			}
		} catch (error: unknown) {
			reportError(deps.logger, error, { requestId: request.id }, 'sign-in start failed');
			return sendPage(reply, describeSignInFailed(language));
		}
	});
}

type StartOutcome =
	| { readonly kind: 'unknown url' }
	| { readonly kind: 'tenant linked'; readonly tenant: Tenant }
	// The homeserver's refusal, or null when it answered for another user.
	| {
			readonly kind: 'no double puppet';
			readonly tenant: Tenant;
			readonly failure: HomeserverFailure | null;
	  }
	| {
			readonly kind: 'homeserver unavailable';
			readonly tenant: Tenant;
			readonly failure: HomeserverFailure;
	  }
	| { readonly kind: 'started'; readonly tenant: Tenant; readonly authorizeUrl: string };

// Opens a sign-in at the URL's tenant, with a state and a PKCE verifier of its own, unless the URL
// is unknown, its account or tenant left the allowlist, the tenant is linked, or the homeserver
// does not let the bridge act as the account (#7).
async function startSignIn(deps: SignInRoutesDeps, token: string): Promise<StartOutcome> {
	const { db } = deps.database;
	const [url] = await db
		.select()
		.from(signInUrls)
		.where(eq(signInUrls.tokenHash, hashToken(token)))
		.limit(1);
	if (url === undefined) return { kind: 'unknown url' };
	const allowed = findAllowedTenant(deps.allowlist, url.matrixUserId, url.tenantId);
	if (allowed === null) return { kind: 'unknown url' };
	const { user, tenant } = allowed;
	const [linked] = await db
		.select({ id: links.id })
		.from(links)
		.where(
			and(
				eq(links.matrixUserId, user.matrixUserId),
				eq(links.tenantId, tenant.id),
				isNull(links.brokenAt)
			)
		)
		.limit(1);
	if (linked !== undefined) return { kind: 'tenant linked', tenant };
	// A homeserver that drops the user_id parameter answers for the registration's own user.
	const answered = await deps.fetchDoublePuppetUserId(user.matrixUserId);
	if (!answered.ok) {
		const { failure } = answered;
		return failure.kind === 'transient'
			? { kind: 'homeserver unavailable', tenant, failure }
			: { kind: 'no double puppet', tenant, failure };
	}
	if (answered.value !== user.matrixUserId) {
		return { kind: 'no double puppet', tenant, failure: null };
	}
	const state = `${deps.statePrefix}${makeRandomToken()}`;
	const codeVerifier = makeRandomToken();
	const stateHash = hashToken(state);
	const sealed = deps.secretBox.seal(codeVerifier, makeVerifierContext(stateHash));
	await db.transaction(async (tx) => {
		await tx.delete(pendingSignIns).where(lt(pendingSignIns.expiresAt, new Date()));
		await tx.insert(pendingSignIns).values({
			stateHash,
			matrixUserId: user.matrixUserId,
			tenantId: tenant.id,
			roomId: url.roomId,
			codeVerifier: sealed.ciphertext,
			keyId: sealed.keyId,
			expiresAt: new Date(Date.now() + deps.signInTimeoutMs)
		});
		await forgetOldestVisits(tx, user.matrixUserId, tenant.id);
	});
	return {
		kind: 'started',
		tenant,
		authorizeUrl: deps.adapter.makeAuthorizeUrl({
			tenantId: tenant.id,
			state,
			codeChallenge: makeCodeChallenge(codeVerifier),
			loginHint: user.email,
			redirectUri: deps.redirectUri
		})
	};
}

// A URL opens a sign-in at each visit, so that whoever holds one could store as many as they like:
// the visits of one internal user for one tenant are kept up to MOST_PENDING_SIGN_INS, the oldest
// forgotten first, whose sign-in then answers as one that expired.
async function forgetOldestVisits(
	tx: DatabaseTransaction,
	matrixUserId: string,
	tenantId: string
): Promise<void> {
	const isOfOwner = and(
		eq(pendingSignIns.matrixUserId, matrixUserId),
		eq(pendingSignIns.tenantId, tenantId)
	);
	const latest = tx
		.select({ stateHash: pendingSignIns.stateHash })
		.from(pendingSignIns)
		.where(isOfOwner)
		.orderBy(desc(pendingSignIns.expiresAt))
		.limit(MOST_PENDING_SIGN_INS);
	await tx
		.delete(pendingSignIns)
		.where(and(isOfOwner, notInArray(pendingSignIns.stateHash, latest)));
}

interface CallbackIds {
	readonly tenantId: string | null;
	readonly tenantName: string | null;
	readonly linkId: string | null;
}

// The sign-in refused for another address carries the account that signed in: only its page names
// it, a log holds ids.
type CallbackOutcome =
	| (CallbackIds & { readonly kind: Exclude<CallbackOutcomeKind, 'other account'> })
	| (CallbackIds & { readonly kind: 'other account'; readonly accountEmail: string });

// Takes the visit's state, once, then links the account that signed in if it is the one the
// allowlist expects in the URL's tenant. Any other account's tokens are dropped.
async function completeSignIn(
	deps: SignInRoutesDeps,
	query: URLSearchParams
): Promise<CallbackOutcome> {
	const { db } = deps.database;
	const stateHash = hashToken(query.get('state') ?? '');
	const [pending] = await db
		.delete(pendingSignIns)
		.where(eq(pendingSignIns.stateHash, stateHash))
		.returning();
	const codeVerifier =
		pending === undefined || pending.expiresAt.getTime() < Date.now()
			? null
			: deps.secretBox.open(
					{ ciphertext: pending.codeVerifier, keyId: pending.keyId },
					makeVerifierContext(stateHash)
				);
	if (pending === undefined || codeVerifier === null) return makeOutcome('expired');
	const allowed = findAllowedTenant(deps.allowlist, pending.matrixUserId, pending.tenantId);
	if (allowed === null) return makeOutcome('not on allowlist');
	const { user, tenant } = allowed;
	const code = query.get('code');
	if (code === null || query.has('error')) return makeOutcome('not completed', tenant);
	const connected = await deps.adapter.connect({
		tenantId: tenant.id,
		code,
		codeVerifier,
		redirectUri: deps.redirectUri
	});
	if (!connected.ok) {
		if (connected.failure !== 'CREDENTIALS_REJECTED') return makeOutcome('not confirmed', tenant);
		reportBridgeCredentialsRejected(deps.logger, { tenantId: tenant.id });
		return makeOutcome('credentials rejected', tenant);
	}
	const { account, refreshToken } = connected.value;
	if (account.tenantId !== tenant.id) return makeOutcome('other tenant', tenant);
	if (!isSameAddress(account.email, user.email)) {
		return {
			kind: 'other account',
			tenantId: tenant.id,
			tenantName: tenant.name,
			linkId: null,
			accountEmail: account.email
		};
	}
	const kind: LinkKind = account.type === 'Guest' ? 'guest' : 'licensed';
	const sealed = sealRefreshToken(
		deps.secretBox,
		{ matrixUserId: user.matrixUserId, tenantId: tenant.id },
		refreshToken
	);
	const linkValues: NewLink = {
		matrixUserId: user.matrixUserId,
		tenantId: tenant.id,
		kind,
		teamsUserId: account.id,
		refreshToken: sealed.ciphertext,
		keyId: sealed.keyId,
		roomId: pending.roomId,
		accountEmail: account.email,
		toldEmail: null
	};
	const linkId = await db.transaction(async (tx) => {
		const id = (await addLink(tx, linkValues)) ?? (await relinkBrokenLink(tx, linkValues));
		if (id === null) return null;
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: pending.roomId,
			notice: { kind: 'linked', tenant: tenant.name, linkKind: kind, email: account.email },
			audience: { kind: 'person', matrixUserId: user.matrixUserId }
		});
		return id;
	});
	if (linkId === null) return makeOutcome('already linked', tenant);
	deps.onLinked();
	return { ...makeOutcome('linked', tenant), linkId };
}

type NewLink = typeof links.$inferInsert;

// A first link, with its subscription, its catch-up and its period, and the review of the portal
// rooms where its Teams account has a ghost, which the user takes the place of (#17); or null when
// the tenant has a link. A broken link that takes a new token queues none: its user never left the
// rooms, and no ghost took their place.
async function addLink(tx: DatabaseTransaction, values: NewLink): Promise<string | null> {
	const [link] = await tx.insert(links).values(values).onConflictDoNothing().returning({
		id: links.id,
		matrixUserId: links.matrixUserId,
		tenantId: links.tenantId,
		teamsUserId: links.teamsUserId,
		linkedAt: links.linkedAt
	});
	if (link === undefined) return null;
	await addSubscription(tx, link.id);
	await addCatchUp(tx, link.id);
	await openLinkPeriod(tx, link);
	await enqueueReviewsOfStartedLink(tx, link);
	return link.id;
}

// The tenant's broken link takes the account that signed in, with its refresh token, and keeps its
// id, so its portal rooms and its catch-up's cursor; or null when the tenant's link is not broken.
async function relinkBrokenLink(tx: DatabaseTransaction, values: NewLink): Promise<string | null> {
	const [link] = await tx
		.update(links)
		.set({ ...values, brokenAt: null })
		.where(
			and(
				eq(links.matrixUserId, values.matrixUserId),
				eq(links.tenantId, values.tenantId),
				isNotNull(links.brokenAt)
			)
		)
		.returning({ id: links.id });
	if (link === undefined) return null;
	await restartSubscription(tx, link.id);
	return link.id;
}

function makeOutcome(
	kind: Exclude<CallbackOutcomeKind, 'other account'>,
	tenant: Tenant | null = null
): CallbackOutcome {
	return { kind, tenantId: tenant?.id ?? null, tenantName: tenant?.name ?? null, linkId: null };
}

export function makeRedirectUri(publicUrl: string): string {
	return makeUrlUnder(publicUrl, 'signin/callback').toString();
}

// A verifier opens only for the state it was sealed with.
function makeVerifierContext(stateHash: string): string {
	return `code-verifier:${stateHash}`;
}
