import { allowlistSchema, type Tenant } from '../../config.js';
import { hashToken, isSameSecret, makeRandomToken, type Sealed } from '../../infra/crypto.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { InvitationSetting } from '../../product/graph/protocol.js';
import { SIGN_IN_SCOPES, type AdapterFailure } from '../../product/port.js';
import { findBridge, findBridgeState, isBridgeGoing, type BridgeRow } from '../bridges/store.js';
import { fetchEntryPeople } from '../console/allowlist-people.js';
import type { ConnectionRole, LeftReason, SetupStep, TraceTarget } from '../schema.js';
import { recordChange } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import {
	markTenantAccountAssigned,
	deleteTenantAccount,
	markTenantAccountUnassigned,
	saveTenantAccount
} from './accounts.js';
import { makeConnectionUrl } from './ask.js';
import {
	findPeopleWaiting,
	listAccountsLeft,
	listDeparturesToRemove,
	listGuestsToOffer,
	listPeopleOfTenant,
	listRecordedAccounts,
	type PersonOfTenant
} from './changes.js';
import type { ConnectionDeps } from './flow.js';
import { isInvitableAddress } from './guest-address.js';
import { readCookie, SETUP_PAGE_LIFETIME_MS } from './legs.js';
import { listConsentScopes, listConsentsHeld, type OptionalConsent } from './optional-consents.js';
import { restartBridgeOfPeopleMadeReady } from './ready-restart.js';
import type { Account, EnterpriseApplication, TenantSetupSession } from './setup-microsoft.js';
import {
	endTenantSetup,
	findRunningSetup,
	findSetupByPage,
	findStopStep,
	interruptRunningSetups,
	saveOptionalConsents,
	saveSetupProgress,
	startTenantSetup,
	type InvitationRefusal,
	type LeftPerson,
	type SetupKind,
	type SetupPageRow,
	type SetupProgress,
	type SetupTarget
} from './setups.js';
import {
	findConnection,
	findConnectionByToken,
	saveConnection,
	type ConnectionRow
} from './store.js';
import { findSpentReason } from './pending.js';
import { findRolesToMend, type EntraRole } from './roles.js';
import { isAccountNamedElsewhere } from './shared-accounts.js';
import type { BridgeProgress } from './tenants.js';
import type { UpdatePlan } from './update.js';

// The platform's own turn for a session's setup. The sign-in's answer connects the tenant and ends
// with the page that follows the setup, and the steps run after it, with the token that the session
// holds in memory alone and drops when they end, whatever ends them: nobody waits on a request for the
// assignments of an allowlist, nor for Graph to see an app that was just made.

// The steps of a session in each role, in the order it makes them. A partner tenant's session invites a
// guest account for each person before it assigns them, which gives Graph the time to see the accounts.
const HOME_PLAN: readonly SetupStep[] = [
	'application',
	'grant',
	'assignment',
	'requirement',
	'cleanup'
];
const PARTNER_PLAN: readonly SetupStep[] = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
];

// Records the optional permissions that the grant holds, as the session just read or wrote them, whatever
// put them there.
async function recordGrantHeld(
	deps: ConnectionDeps,
	input: SetupRunInput,
	held: readonly string[]
): Promise<void> {
	await saveOptionalConsents(deps.database, targetOf(input), listConsentsHeld(held));
}

// The plan of a session in a tenant of this role, with the deletion of guest accounts after the assignments
// where the tenant admin ticked it.
function makePlan(role: ConnectionRole, hasDeletion: boolean): SetupStep[] {
	const plan = role === 'home' ? HOME_PLAN : PARTNER_PLAN;
	if (!hasDeletion) return [...plan];
	const at = plan.indexOf('assignment') + 1;
	return [...plan.slice(0, at), 'deletion', ...plan.slice(at)];
}

// The English words that the trace gives for why a step of the setup stopped, as an application
// shows them.
const ADAPTER_REASONS: Readonly<Record<AdapterFailure, string>> = {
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

// What stops a step besides a refusal of Microsoft's: the setting of the tenant that an invitation's
// refusal points to, people of the allowlist with no account to assign, an assignment not required
// while one is left, the platform's own stop, and the removal of the bridge.
type LeftWhy =
	| AdapterFailure
	| InvitationSetting
	| 'people left'
	| 'assignment left'
	| 'platform stopped'
	| 'bridge removed';

function isAdapterFailure(why: LeftWhy): why is AdapterFailure {
	return Object.hasOwn(ADAPTER_REASONS, why);
}

// A setting is its own English words, as the others are.
function describeWhy(why: LeftWhy): string {
	return isAdapterFailure(why) ? ADAPTER_REASONS[why] : why;
}

// The platform stops: no step starts after it, and the ones left are left.
class SetupStopped extends Error {}

// The organization removes its bridge while the setup runs: no call goes on after it, which would put
// guest accounts into a tenant for a bridge that is gone, and the page says so.
class BridgeRemoved extends Error {}

// The sessions' turns that run, so that a stop of the platform can ask them to end.
export class SetupRuns {
	readonly #active = new Set<Promise<void>>();
	#stopping = false;

	get isStopping(): boolean {
		return this.#stopping;
	}

	track(turn: Promise<void>): void {
		this.#active.add(turn);
		void turn.finally(() => this.#active.delete(turn));
	}

	// Asks every turn to end at its next call, and waits for them to say so, up to the time given: a
	// turn that outlasts it is left to the platform's next start, which ends it.
	async stopAll(waitMs: number): Promise<void> {
		this.#stopping = true;
		const ended = Promise.allSettled([...this.#active]);
		await Promise.race([
			ended,
			new Promise<void>((resolve) => setTimeout(resolve, waitMs).unref())
		]);
	}
}

// What a session that the platform follows needs: the tenant it connected, with what the page says of
// it, the session's token, and what ties the page to the browser that started it.
export interface SetupRunInput {
	readonly session: TenantSetupSession;
	readonly connection: ConnectionRow;
	readonly bridge: BridgeRow;
	readonly tenant: Tenant;
	// What the bridge does next with the tenant that joined it: none for an update session, whose tenant
	// is the bridge's already.
	readonly bridgeProgress: BridgeProgress | null;
	// What an update session applies, null for the session of a connection URL, which sets its tenant up.
	readonly update: UpdatePlan | null;
	// The guest accounts that the tenant admin ticked the deletion of, by their object ids, which an update
	// session deletes among and never beyond: none where the box was not ticked, and for a connection URL's.
	readonly guestIds: readonly string[];
	// The optional permissions that the tenant admin ticked, which the session adds to the LINAGORA app's
	// grant: any for a connection URL's, and for an update URL's those that its record did not hold.
	readonly optionalConsents: readonly OptionalConsent[];
	// Runs once the session holds its tenant, and before its turn starts, so that what it writes comes
	// before anything the turn writes. A failure of it is reported, and the turn starts all the same.
	readonly onHolding: (() => Promise<void>) | null;
	// The page's address holds this token, of which the platform keeps a hash.
	readonly pageToken: string;
	// The cookie that the page asks of the browser, and the hash of the key it holds.
	readonly browserCookie: string;
	readonly browserHash: string;
	readonly ids: LogIds;
}

// Records the session, `incomplete` from the start, and runs its steps in the platform's own turn,
// which this does not wait for: the answer that follows it only needs the record, for its page. An update
// session of a tenant that another session is setting up starts nothing, and the answer says so, false.
export async function startSetupRun(deps: ConnectionDeps, input: SetupRunInput): Promise<boolean> {
	const { connection, bridge, tenant } = input;
	const initial: SetupProgress = {
		organization: bridge.serverName,
		role: connection.role,
		tenantName: tenant.name,
		kind: input.update === null ? 'connect' : 'update',
		bridgeProgress: input.bridgeProgress,
		plan: makePlan(connection.role, input.guestIds.length > 0),
		done: [],
		left: [],
		leftBefore: input.update?.leftBefore ?? [],
		running: null,
		named: 0,
		invited: 0,
		assigned: 0,
		unassigned: 0,
		kept: 0,
		deleted: 0,
		guestsKept: 0,
		deletedPeople: [],
		people: [],
		refusal: null,
		interrupted: false,
		removed: false,
		finishUrl: null
	};
	const target = { bridgeId: bridge.id, tenantId: tenant.id };
	const isStarted = await startTenantSetup(
		deps.database,
		target,
		{
			connectionId: connection.id,
			pageToken: input.pageToken,
			browserCookie: input.browserCookie,
			browserHash: input.browserHash,
			progress: initial
		},
		{ unlessRunning: input.update !== null }
	);
	if (!isStarted) return false;
	// From here the session holds the tenant, and its turn runs whatever this does: nothing may stop it
	// between the record and the turn, which deletes the onboarding app at its end.
	try {
		await input.onHolding?.();
	} catch (error: unknown) {
		reportError(deps.logger, error, input.ids, 'connection setup start not recorded');
	}
	deps.setupRuns.track(
		runTurn(deps, input, target, initial).catch((error: unknown) => {
			reportError(deps.logger, error, input.ids, 'connection setup turn failed');
		})
	);
	return true;
}

// What the session counts as it goes, which its page shows.
interface Tally {
	named: number;
	invited: number;
	assigned: number;
	// The assignments removed for the people who left, and the accounts of people who left that stay assigned
	// for now.
	unassigned: number;
	kept: number;
	// The guest accounts deleted, with the Matrix account of each one's person, and those listed that stay.
	deleted: number;
	guestsKept: number;
	deletedPeople: string[];
	people: LeftPerson[];
}

// How a step ended: done, or left, and why.
type StepOutcome = { readonly isDone: true } | { readonly isDone: false; readonly reason: string };

// Keeps what the page shows up to date, step by step.
class ProgressKeeper {
	#progress: SetupProgress;

	constructor(
		private readonly deps: ConnectionDeps,
		private readonly target: SetupTarget,
		initial: SetupProgress
	) {
		this.#progress = initial;
	}

	get current(): SetupProgress {
		return this.#progress;
	}

	async begin(step: SetupStep): Promise<void> {
		this.#progress = { ...this.#progress, running: step };
		await saveSetupProgress(this.deps.database, this.target, this.#progress);
	}

	// A step ends done, or left with why: the reasons stay with the steps, which a stop that comes
	// after must not lose.
	async finish(step: SetupStep, outcome: StepOutcome): Promise<void> {
		const { done } = this.#progress;
		this.#progress = {
			...this.#progress,
			running: null,
			done: outcome.isDone ? [...done, step] : done
		};
		if (!outcome.isDone) await this.leave(step, outcome.reason);
		else await saveSetupProgress(this.deps.database, this.target, this.#progress);
	}

	// A step is left, once: the first reason it was left for stays.
	async leave(step: SetupStep, reason: string): Promise<void> {
		const { left } = this.#progress;
		this.#progress = {
			...this.#progress,
			running: null,
			left: left.some((candidate) => candidate.step === step) ? left : [...left, { step, reason }]
		};
		await saveSetupProgress(this.deps.database, this.target, this.#progress);
	}

	// An invitation that Microsoft refused, which the page says why of: noted before the step ends, which
	// saves it.
	noteRefusal(refusal: InvitationRefusal): void {
		this.#progress = { ...this.#progress, refusal };
	}

	// The organization removed the bridge: what the page says of the setup's end.
	markRemoved(): void {
		this.#progress = { ...this.#progress, removed: true };
	}

	// The update URL that the page of an incomplete setup gives: noted before the setup ends, which saves it.
	giveFinishUrl(sealed: Sealed, expiresAt: Date): void {
		this.#progress = {
			...this.#progress,
			finishUrl: { ...sealed, expiresAt: expiresAt.toISOString() }
		};
	}

	// What the page counts: the people the tenant is named for, the guest accounts invited, the accounts
	// assigned, the assignments removed and the accounts kept, and the people left.
	async keepTally(tally: Tally): Promise<void> {
		const { named, invited, assigned, unassigned, kept, deleted, guestsKept } = tally;
		this.#progress = {
			...this.#progress,
			named,
			invited,
			assigned,
			unassigned,
			kept,
			deleted,
			guestsKept,
			deletedPeople: [...tally.deletedPeople],
			people: [...tally.people]
		};
		await saveSetupProgress(this.deps.database, this.target, this.#progress);
	}

	async end(isInterrupted: boolean): Promise<void> {
		this.#progress = { ...this.#progress, running: null, interrupted: isInterrupted };
		const [first] = this.#progress.left;
		await endTenantSetup(this.deps.database, this.target, {
			state: first === undefined ? 'done' : 'incomplete',
			failedStep: first?.step ?? null,
			progress: this.#progress
		});
	}
}

// The turn: the steps, then the deletion of the onboarding app whatever came before, then the end of
// the record and the trace's, and the token goes with the session whatever ends it.
async function runTurn(
	deps: ConnectionDeps,
	input: SetupRunInput,
	target: SetupTarget,
	initial: SetupProgress
): Promise<void> {
	const keeper = new ProgressKeeper(deps, target, initial);
	let isInterrupted = false;
	try {
		try {
			await makeSteps(deps, input, keeper);
		} catch (error: unknown) {
			// The step that the stop, the removal or the error broke is left, after those left before it,
			// which stay the first: the one the trace tells.
			isInterrupted = error instanceof SetupStopped;
			const isRemoved = error instanceof BridgeRemoved;
			if (!isInterrupted && !isRemoved) {
				reportError(deps.logger, error, input.ids, 'connection setup failed');
			}
			if (isRemoved) keeper.markRemoved();
			await keeper.leave(
				findStopStep(keeper.current),
				isInterrupted ? 'platform stopped' : isRemoved ? 'bridge removed' : 'unknown'
			);
		}
		await makeCleanup(deps, input, keeper);
		await endRun(deps, input, keeper, isInterrupted);
	} catch (error: unknown) {
		reportError(deps.logger, error, input.ids, 'connection setup not recorded');
	} finally {
		input.session.end();
	}
}

// What the update URL that a page gives seals its token under, so that it opens for that tenant alone.
function makeFinishUrlContext(target: SetupTarget): string {
	return `connection-finish-url:${target.bridgeId}:${target.tenantId.toLowerCase()}`;
}

// Gives the page of an incomplete setup an update URL for its tenant, in the name of whoever asked for the
// URL that the session went through: its use is recorded under them, and the organization admin finds it
// in the list of the URLs not used yet. The token is kept sealed, for as long as the page that shows it
// may be read, and the URL's own row keeps its hash. A URL that cannot be made leaves the page without it,
// and is reported: the setup's end is recorded all the same.
async function giveFinishUrl(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper
): Promise<void> {
	try {
		const token = makeRandomToken();
		const expiresAt = new Date(Date.now() + deps.config.connectionUrlLifetimeMs);
		const author = readAuthor(input.connection);
		const given = await saveConnection(deps.database, {
			bridgeId: input.bridge.id,
			role: input.connection.role,
			token,
			expiresAt,
			forTenantId: input.tenant.id,
			author
		});
		await recordChange(deps, author, {
			action: 'connection.ask',
			organizationId: input.bridge.organizationId,
			targets: [
				{ kind: 'bridge', id: input.bridge.id, change: null },
				{ kind: 'tenant', id: input.tenant.id, change: null },
				{ kind: 'connection', id: given.id, change: 'added' }
			],
			outcome: 'done'
		});
		keeper.giveFinishUrl(
			deps.secretBox.seal(token, makeFinishUrlContext(targetOf(input))),
			expiresAt
		);
	} catch (error: unknown) {
		reportError(deps.logger, error, input.ids, 'connection setup update url not made');
	}
}

// The end of every session, of a connection URL's and of an update URL's, whatever its steps came to:
// the trace first, since a page that says the setup ended is read after a record that tells it, then
// the record of the tenant's setup, with the accounts of its people as the steps left them. It is the
// one place where the platform knows what a session made of its tenant, and where what follows a
// session hooks on: the bridge starts again, once, if the session made the account of a person ready,
// so that its bot writes to them (#386).
async function endRun(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper,
	isInterrupted: boolean
): Promise<void> {
	const [first] = keeper.current.left;
	// A setup that ended incomplete gives its page an update URL, which finishes it, unless the bridge is
	// gone: there is nothing to finish for it.
	if (first !== undefined && !keeper.current.removed) await giveFinishUrl(deps, input, keeper);
	await recordSetup(
		deps,
		input.connection,
		input.bridge,
		input.tenant.id,
		first ?? null,
		keeper.current.deletedPeople
	);
	await keeper.end(isInterrupted);
	deps.logger.info(
		{
			...input.ids,
			tenantId: input.tenant.id,
			invited: keeper.current.invited,
			assigned: keeper.current.assigned,
			unassigned: keeper.current.unassigned,
			kept: keeper.current.kept,
			people: keeper.current.people.length,
			...(first === undefined ? {} : { step: first.step })
		},
		first === undefined ? 'connection tenant set up' : 'connection tenant set up in part'
	);
	// The session's calls are over: its token goes before the restart, which waits for the bridge to be
	// ready, and drops again at the turn's end.
	input.session.end();
	await restartBridgeOfPeopleMadeReady(deps, input.bridge.id, input.ids);
}

// The steps that make the tenant ready for the bridge: the LINAGORA app's enterprise application, the
// grant of its six permissions, in a partner tenant the invitation of a guest account for each person of
// the allowlist whose entry names the tenant, the assignment of their accounts, and the requirement of
// an assignment to sign in. The steps that depend on a step left are not made; the others are.
async function makeSteps(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper
): Promise<void> {
	const { session, tenant } = input;
	const appId = deps.config.microsoft.client.clientId;
	// Before each call that goes on: the platform has not stopped, and the bridge is not being deleted,
	// which a turn that goes on inviting guest accounts would meet too late.
	const check = async (): Promise<void> => {
		if (deps.setupRuns.isStopping) throw new SetupStopped();
		if (isBridgeGoing(await findBridgeState(deps.database, input.bridge.id))) {
			throw new BridgeRemoved();
		}
	};
	// How a step ended, from why it was left, if it was: a step left is logged by its ids.
	const outcomeOf = (step: SetupStep, why: LeftWhy | null): StepOutcome => {
		if (why === null) return { isDone: true };
		deps.logger.warn(
			{ ...input.ids, tenantId: tenant.id, step, why },
			'connection setup step left'
		);
		return { isDone: false, reason: describeWhy(why) };
	};

	await check();
	await keeper.begin('application');
	const found = await session.findApplication(appId);
	let application: EnterpriseApplication | null = null;
	let applicationWhy: LeftWhy | null = null;
	// An enterprise application that this session makes has no grant, whatever an earlier session did.
	let wasApplicationAdded = false;
	if (!found.ok) {
		applicationWhy = found.failure;
	} else if (found.value !== null) {
		application = found.value;
	} else {
		const added = await session.addApplication(appId);
		if (added.ok) {
			application = added.value;
			wasApplicationAdded = true;
		} else {
			applicationWhy = added.failure;
		}
	}
	await keeper.finish('application', outcomeOf('application', applicationWhy));
	// Nothing else can be made without the app's enterprise application.
	if (application === null) return;

	await check();
	await keeper.begin('grant');
	// An update session grants only where the tenant lacks the grant, or where a box of the optional
	// permissions was ticked, which are the only cases where its sign-in asked for the permission to: a
	// tenant whose session made the grant keeps it, and the step is done.
	const mustGrant =
		input.update === null ||
		input.update.needsGrant ||
		wasApplicationAdded ||
		input.optionalConsents.length > 0;
	let grantFailure: AdapterFailure | null = null;
	if (mustGrant) {
		const granted = await session.grantToAllAccounts(application, [
			...SIGN_IN_SCOPES,
			...listConsentScopes(input.optionalConsents)
		]);
		if (granted.ok) await recordGrantHeld(deps, input, granted.value);
		else grantFailure = granted.failure;
	} else {
		// Nothing to write, but the grant is read all the same, so that the record of the optional permissions
		// is what the grant holds, a permission taken back since included, and a wrong record is corrected.
		// Nothing that the session needs rests on this read, and Microsoft's table does not promise it to a
		// token without the permission to grant (docs/decisions.md, 2026-12-25): a refusal leaves the record
		// and the step as they are, and is logged.
		const read = await session.readGrantedScopes(application);
		if (read.ok) await recordGrantHeld(deps, input, read.value);
		else {
			deps.logger.warn(
				{ ...input.ids, tenantId: tenant.id, adapterFailure: read.failure },
				'grant not read'
			);
		}
	}
	await keeper.finish('grant', outcomeOf('grant', grantFailure));

	// The allowlist as it is now, which may have changed since the tenant connected, read once for the
	// steps that follow: the invitations and the assignments are about the same people.
	await check();
	const people = await readPeople(deps, input);
	const tally: Tally = {
		named: people.length,
		invited: 0,
		assigned: 0,
		unassigned: 0,
		kept: 0,
		deleted: 0,
		guestsKept: 0,
		deletedPeople: [],
		people: []
	};
	await keeper.keepTally(tally);
	let accounts: readonly Resolved[] = [];
	// Whether the accounts of every person were looked for: where they were not, a person whose account
	// exists, and who has a link, would be locked out of an app that requires assignment.
	let wereAllLookedUp = true;

	if (input.connection.role === 'partner') {
		await check();
		await keeper.begin('invitation');
		const invitation = await inviteGuests(deps, input, people, tally, keeper, check);
		accounts = invitation.resolved;
		wereAllLookedUp = invitation.stoppedBy !== 'lookup';
		if (invitation.refusal !== null) keeper.noteRefusal(invitation.refusal);
		await keeper.finish(
			'invitation',
			outcomeOf(
				'invitation',
				invitation.failure === null
					? tally.people.length > 0
						? 'people left'
						: null
					: (invitation.setting ?? invitation.failure)
			)
		);
	}

	await check();
	await keeper.begin('assignment');
	let assignmentFailure: AdapterFailure | null = null;
	if (input.connection.role === 'home') {
		// A home tenant's people have their accounts already, which their addresses lead to.
		const resolution = await findHomeAccounts(deps, input, people, tally, keeper, check);
		accounts = resolution.resolved;
		assignmentFailure = resolution.failure;
	}
	if (assignmentFailure === null) {
		assignmentFailure = await assignAccounts(
			deps,
			input,
			application,
			accounts,
			tally,
			keeper,
			check
		);
	}
	// The people who left lose their assignments unless a call of Microsoft's failed, which the next call
	// would meet too. A person of a home tenant who has no account to assign leaves the step, and holds
	// nobody else back: the departures are not theirs. The person whose own new address is not ready stays
	// protected by the list of the departures that a session may remove.
	const removalFailure =
		assignmentFailure === null
			? await removeDepartures(deps, input, application, tally, keeper, check)
			: null;
	await keeper.finish(
		'assignment',
		outcomeOf(
			'assignment',
			assignmentFailure ??
				removalFailure ??
				(input.connection.role === 'home' && tally.people.length > 0 ? 'people left' : null)
		)
	);

	if (input.guestIds.length > 0) {
		await check();
		await keeper.begin('deletion');
		// A guest account is deleted once its assignment is removed: where a call of Microsoft's failed in
		// the step before, the deletion is left with it, and the update URL finishes both.
		const deletionWhy: LeftWhy | null =
			assignmentFailure === null
				? await deleteGuests(deps, input, tally, keeper, check)
				: 'assignment left';
		await keeper.finish('deletion', outcomeOf('deletion', deletionWhy));
	}

	await check();
	await keeper.begin('requirement');
	let requirementWhy: LeftWhy | null = null;
	if (application.assignmentRequired) {
		// The tenant admin made it, or an earlier session did.
	} else if (assignmentFailure !== null || !wereAllLookedUp) {
		// An account that failed to be assigned, or that was never looked for, would be locked out of an
		// app that requires assignment. An invitation that Microsoft refused is another case: every
		// lookup was made, so that nobody whose account exists is left out, and nobody who has none has
		// a link.
		requirementWhy = 'assignment left';
	} else {
		const required = await session.requireAssignment(application);
		if (!required.ok) requirementWhy = required.failure;
	}
	await keeper.finish('requirement', outcomeOf('requirement', requirementWhy));
}

type Person = PersonOfTenant;

// A person and the account of the tenant that they are to use, which the session found or made.
interface Resolved {
	readonly person: Person;
	readonly account: Account;
}

// The people whose allowlist entry names the tenant, in the bridge's allowlist as it is now: for an update
// session, those among them whose account no setup recorded assigned, which are its changes waiting.
async function readPeople(deps: ConnectionDeps, input: SetupRunInput): Promise<Person[]> {
	const bridge = (await findBridge(deps.database, input.bridge.id)) ?? input.bridge;
	return input.update === null
		? listPeopleOfTenant(bridge, input.tenant.id)
		: findPeopleWaiting(deps.database, bridge, input.tenant.id);
}

function targetOf(input: SetupRunInput): SetupTarget {
	return { bridgeId: input.bridge.id, tenantId: input.tenant.id };
}

// Whether the address is of one of the tenant's own domains, which the tenant's members have: a guest
// account is not made for it. Domains compare in lowercase.
function isOwnDomain(tenant: Tenant, address: string): boolean {
	const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
	return tenant.emailDomains.some((own) => own.toLowerCase() === domain);
}

// What the tenant holds for a person's address: the account that carries it, which is used as it is, none,
// or several, which the session does not choose between.
type Lookup =
	| { readonly kind: 'failed'; readonly failure: AdapterFailure }
	| { readonly kind: 'left'; readonly reason: LeftReason }
	| { readonly kind: 'found'; readonly account: Account }
	| { readonly kind: 'absent' };

async function lookUp(session: TenantSetupSession, person: Person): Promise<Lookup> {
	const found = await session.findAccounts(person.email);
	if (!found.ok) return { kind: 'failed', failure: found.failure };
	const [account, ...others] = found.value;
	if (account === undefined) return { kind: 'absent' };
	return others.length > 0
		? { kind: 'left', reason: 'several accounts' }
		: { kind: 'found', account };
}

// Saves the counts once a loop ended, however it ended, so that a stop between two saves leaves none
// out. A write that fails here is reported, and does not hide what ended the loop.
async function keepTallyAnyway(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper,
	tally: Tally
): Promise<void> {
	try {
		await keeper.keepTally(tally);
	} catch (error: unknown) {
		reportError(deps.logger, error, input.ids, 'connection setup counts not saved');
	}
}

// Records the account that a person uses, as the session found it or made it.
async function recordAccount(
	deps: ConnectionDeps,
	input: SetupRunInput,
	person: Person,
	account: Account,
	isCreated: boolean
): Promise<void> {
	await saveTenantAccount(deps.database, targetOf(input), {
		accountId: account.id,
		matrixUserId: person.matrixUserId,
		address: person.email,
		isCreated
	});
}

interface Resolution {
	// Why a call of Microsoft's stopped the step, where one did.
	readonly failure: AdapterFailure | null;
	readonly resolved: readonly Resolved[];
}

// Finds the account that each person of a home tenant has, by the address of their entry. A person whose
// address no account, or several, carry is left, and named. No address goes to a log.
async function findHomeAccounts(
	deps: ConnectionDeps,
	input: SetupRunInput,
	people: readonly Person[],
	tally: Tally,
	keeper: ProgressKeeper,
	check: () => Promise<void>
): Promise<Resolution> {
	const resolved: Resolved[] = [];
	try {
		for (const person of people) {
			await check();
			const lookup = await lookUp(input.session, person);
			if (lookup.kind === 'failed') return { failure: lookup.failure, resolved };
			if (lookup.kind === 'found') {
				await recordAccount(deps, input, person, lookup.account, false);
				resolved.push({ person, account: lookup.account });
			} else {
				const reason = lookup.kind === 'left' ? lookup.reason : 'no account';
				tally.people.push({ matrixUserId: person.matrixUserId, reason });
			}
		}
		return { failure: null, resolved };
	} finally {
		await keepTallyAnyway(deps, input, keeper, tally);
	}
}

interface Invitations extends Resolution {
	// What stopped the step: a lookup, so that not every person was looked up, or an invitation, after
	// every lookup.
	readonly stoppedBy: 'lookup' | 'invitation' | null;
	// The setting of the tenant that Microsoft's refusal of an invitation points to, where it can be told.
	readonly setting: InvitationSetting | null;
	// Why an invitation was refused, where one was: the page says it of an invitation and of no lookup.
	readonly refusal: InvitationRefusal | null;
}

// Finds or invites the guest account of each person of a partner tenant. An account of the tenant that
// carries the address is used as it is, and recorded as not made by the session. An address of the
// tenant's own domains is left, since its person is a member, whose account the tenant admin gives, and
// so is one that Microsoft does not accept for a guest account. Any other address is invited, under the
// person's name in the directory where it has one, without Microsoft's invitation message. A refusal of
// Microsoft's stops the step, since the next invitation would meet it too. An invitation that does not
// answer with a guest account that it made is not recorded as made by the session. No address and no
// name goes to a log.
async function inviteGuests(
	deps: ConnectionDeps,
	input: SetupRunInput,
	people: readonly Person[],
	tally: Tally,
	keeper: ProgressKeeper,
	check: () => Promise<void>
): Promise<Invitations> {
	const resolved: Resolved[] = [];
	const toInvite: Person[] = [];
	try {
		for (const person of people) {
			await check();
			const lookup = await lookUp(input.session, person);
			if (lookup.kind === 'failed') {
				return {
					failure: lookup.failure,
					stoppedBy: 'lookup',
					setting: null,
					refusal: null,
					resolved
				};
			}
			if (lookup.kind === 'found') {
				await recordAccount(deps, input, person, lookup.account, false);
				resolved.push({ person, account: lookup.account });
			} else if (lookup.kind === 'left') {
				tally.people.push({ matrixUserId: person.matrixUserId, reason: lookup.reason });
			} else if (isOwnDomain(input.tenant, person.email)) {
				tally.people.push({ matrixUserId: person.matrixUserId, reason: 'own domain' });
			} else if (!isInvitableAddress(person.email)) {
				tally.people.push({ matrixUserId: person.matrixUserId, reason: 'invalid address' });
			} else {
				toInvite.push(person);
			}
		}
		await keeper.keepTally(tally);
		await check();
		const names = await readNames(deps, input, toInvite);
		for (const person of toInvite) {
			await check();
			const made = await input.session.inviteGuest({
				address: person.email,
				displayName: names.get(person.matrixUserId) ?? null,
				tenantId: input.tenant.id
			});
			if (!made.ok) {
				return {
					failure: made.failure,
					stoppedBy: 'invitation',
					setting: made.setting,
					refusal: made.setting ?? (made.failure === 'REFUSED' ? 'other' : null),
					resolved
				};
			}
			const { account, isNew } = made.value;
			await recordAccount(deps, input, person, account, isNew);
			resolved.push({ person, account });
			if (isNew) tally.invited += 1;
			if (isNew && tally.invited % PROGRESS_EVERY === 0) await keeper.keepTally(tally);
		}
		return { failure: null, stoppedBy: null, setting: null, refusal: null, resolved };
	} finally {
		await keepTallyAnyway(deps, input, keeper, tally);
	}
}

// The names that the directory gives the people to invite, by their Matrix account: a person it does not
// list, or a directory that does not answer, leaves the guest account without a name, which Microsoft then
// fills with the address.
async function readNames(
	deps: ConnectionDeps,
	input: SetupRunInput,
	people: readonly Person[]
): Promise<ReadonlyMap<string, string>> {
	const names = new Map<string, string>();
	if (people.length === 0) return names;
	const read = await fetchEntryPeople(
		deps.directory,
		input.bridge.organizationId,
		people.map(({ matrixUserId }) => matrixUserId),
		(error) => {
			reportError(deps.logger, error, input.ids, 'connection setup directory failed');
		}
	);
	for (const { matrixUserId } of people) {
		const person = read.findPerson(matrixUserId);
		const name = person.state === 'listed' ? person.displayName.trim() : '';
		if (name !== '') names.set(matrixUserId, name);
	}
	return names;
}

// Assigns each person's account to the app, and only the ones still to assign: it reads what the app is
// assigned to first. A refusal of Microsoft's stops the step, since the next call would meet it too.
async function assignAccounts(
	deps: ConnectionDeps,
	input: SetupRunInput,
	application: EnterpriseApplication,
	accounts: readonly Resolved[],
	tally: Tally,
	keeper: ProgressKeeper,
	check: () => Promise<void>
): Promise<AdapterFailure | null> {
	if (accounts.length === 0) return null;
	const read = await input.session.listAssignments(application);
	if (!read.ok) return read.failure;
	const held = new Set(read.value.map(({ accountId }) => accountId));
	try {
		for (const { account } of accounts) {
			await check();
			if (!held.has(account.id)) {
				const made = await input.session.assignAccount(application, account);
				if (!made.ok) return made.failure;
				held.add(account.id);
			}
			await markTenantAccountAssigned(deps.database, targetOf(input), account.id);
			tally.assigned += 1;
			if (tally.assigned % PROGRESS_EVERY === 0) await keeper.keepTally(tally);
		}
		return null;
	} finally {
		await keepTallyAnyway(deps, input, keeper, tally);
	}
}

// Removes the assignments of the people who left, once the people waiting are assigned. The assignments of
// the app are listed once for the step, and nothing else is read from a list made at its start: before each
// removal the allowlist and the accounts that the setups recorded are read again, and an account that is no
// departure by then is skipped, uncounted. A person put back while a long session runs would otherwise be
// told ready by their bridge, then lose the assignment with nothing to start the bridge again, and the
// assignment that a person's account was just found to hold, at an address that an entry was corrected to,
// would go. An account stays assigned, and is counted as kept, where its person's account at a new address
// is not assigned yet, or where another bridge of the platform still names it in the tenant, which is
// computed at each removal and recorded nowhere: the next session computes it again. An account that holds
// no assignment is done. A refusal of Microsoft's stops the step, since the next call would meet it too.
async function removeDepartures(
	deps: ConnectionDeps,
	input: SetupRunInput,
	application: EnterpriseApplication,
	tally: Tally,
	keeper: ProgressKeeper,
	check: () => Promise<void>
): Promise<AdapterFailure | null> {
	const read = async () => {
		const bridge = (await findBridge(deps.database, input.bridge.id)) ?? input.bridge;
		const accounts = await listRecordedAccounts(deps.database, input.bridge.id);
		return {
			// The accounts that left and hold the assignment, and those of them that a session may remove now.
			left: listAccountsLeft(bridge, input.tenant.id, accounts).filter(
				({ isAssigned }) => isAssigned
			),
			departures: listDeparturesToRemove(bridge, input.tenant.id, accounts)
		};
	};
	const first = await read();
	// An account that holds back for its person's new address is kept before any call is made, and the
	// counts are saved whichever way the step ends, an early end included.
	tally.kept += first.left.length - first.departures.length;
	try {
		if (first.departures.length === 0) return null;
		const listed = await input.session.listAssignments(application);
		if (!listed.ok) return listed.failure;
		for (const candidate of first.departures) {
			await check();
			const { departures } = await read();
			if (!departures.some(({ accountId }) => accountId === candidate.accountId)) continue;
			if (
				await isAccountNamedElsewhere(deps.database, input.bridge.id, input.tenant.id, candidate)
			) {
				tally.kept += 1;
				continue;
			}
			for (const assignment of listed.value.filter(
				({ accountId }) => accountId === candidate.accountId
			)) {
				const removed = await input.session.removeAssignment(application, assignment);
				if (!removed.ok) return removed.failure;
			}
			await markTenantAccountUnassigned(deps.database, targetOf(input), candidate.accountId);
			tally.unassigned += 1;
			if (tally.unassigned % PROGRESS_EVERY === 0) await keeper.keepTally(tally);
		}
		return null;
	} finally {
		await keepTallyAnyway(deps, input, keeper, tally);
	}
}

// Deletes the guest accounts that the tenant admin ticked the deletion of, among the ones that the page
// listed when they ticked, and never beyond: an account that left after the page was shown only loses its
// assignment, and the next page offers its deletion. Just before each deletion the allowlist and the accounts
// that the setups recorded are read again, and an account is kept where it is no longer one that the box
// covers, whether an entry names its address again, its person's account at a new address is not assigned
// yet, no setup made it, or another bridge of the platform names it, or where its assignment was not
// removed, by this session or an earlier one. A deletion takes the account's record with it, so that a
// person put back later is invited as a new person. An account that is gone is done. A refusal of
// Microsoft's stops the step, since the next call would meet it too.
async function deleteGuests(
	deps: ConnectionDeps,
	input: SetupRunInput,
	tally: Tally,
	keeper: ProgressKeeper,
	check: () => Promise<void>
): Promise<AdapterFailure | null> {
	try {
		for (const accountId of input.guestIds) {
			await check();
			const bridge = (await findBridge(deps.database, input.bridge.id)) ?? input.bridge;
			const accounts = await listRecordedAccounts(deps.database, input.bridge.id);
			const guest = listGuestsToOffer(bridge, input.tenant.id, accounts).find(
				(candidate) => candidate.accountId === accountId
			);
			if (
				guest === undefined ||
				guest.isAssigned ||
				(await isAccountNamedElsewhere(deps.database, input.bridge.id, input.tenant.id, guest))
			) {
				tally.guestsKept += 1;
				continue;
			}
			const deleted = await input.session.deleteAccount({ id: guest.accountId });
			if (!deleted.ok) return deleted.failure;
			await deleteTenantAccount(deps.database, targetOf(input), guest.accountId);
			tally.deleted += 1;
			tally.deletedPeople.push(guest.matrixUserId);
			// Saved at each deletion, which no one undoes: a session that a stop of the platform cuts short
			// writes its trace from what the progress holds, and a deletion that it lacks is one that the
			// trace never says was made.
			await keeper.keepTally(tally);
		}
		return null;
	} finally {
		await keepTallyAnyway(deps, input, keeper, tally);
	}
}

// How many invitations, or assignments, pass between two saves of the page's counts.
const PROGRESS_EVERY = 25;

// Deletes the onboarding app's enterprise application from the tenant, which the token survives:
// null when none is left in it, else why the deletion failed.
export async function removeOnboardingApp(
	deps: Pick<ConnectionDeps, 'config' | 'logger'>,
	session: TenantSetupSession,
	ids: LogIds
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

// Deletes the onboarding app from the tenant of a session that goes no further, which is refused, or
// whose URL was spent, unless a session of the bridge runs in that tenant: it works through the same app,
// in the same tenant, and its own cleanup deletes it, where nobody has checked what Graph answers to a
// token whose app has left the tenant. The refused session leaves the app to it, except where that
// session's progress says that its cleanup is done already: the app is then the one that this session's
// consent made, and nothing else would delete it. A tenant that the token did not read is not known, and
// its app is deleted as before.
export async function removeOnboardingAppUnlessRunning(
	deps: Pick<ConnectionDeps, 'config' | 'logger' | 'database'>,
	session: TenantSetupSession,
	ids: LogIds,
	target: SetupTarget | null
): Promise<AdapterFailure | null> {
	if (target !== null) {
		const running = await findRunningSetup(deps.database, target);
		if (running !== null && !running.isCleanupSettled) {
			deps.logger.info(
				{ ...ids, tenantId: target.tenantId },
				'connection onboarding app left to the session that runs'
			);
			return null;
		}
	}
	return removeOnboardingApp(deps, session, ids);
}

// The last step, whatever came before: it is left where the onboarding app is not gone.
async function makeCleanup(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper
): Promise<void> {
	await keeper.begin('cleanup');
	const failure = await removeOnboardingApp(deps, input.session, input.ids);
	await keeper.finish(
		'cleanup',
		failure === null ? { isDone: true } : { isDone: false, reason: describeWhy(failure) }
	);
}

// The trace names the connection, the bridge and the tenant, as `connection.use` does, since the
// tenant admin has no account to be named by. Each guest account that the session deleted is one more
// target, `matrix-user` removed, which names the person it was made for, as `allowlist.set` names each
// entry: no address and no Microsoft id, and the count of the deletions is the count of those targets.
async function recordSetup(
	deps: ConnectionDeps,
	connection: ConnectionRow,
	bridge: Pick<BridgeRow, 'id' | 'organizationId'>,
	tenantId: string,
	left: { readonly step: SetupStep; readonly reason: string } | null,
	deletedPeople: readonly string[]
): Promise<void> {
	const targets: TraceTarget[] = [
		{ kind: 'bridge', id: bridge.id, change: null },
		{ kind: 'tenant', id: tenantId, change: null },
		{ kind: 'connection', id: connection.id, change: null },
		...deletedPeople.map((id) => ({ kind: 'matrix-user' as const, id, change: 'removed' as const }))
	];
	await recordChange(deps, readAuthor(connection), {
		action: 'tenant.setup',
		organizationId: bridge.organizationId,
		targets,
		outcome: left === null ? 'done' : 'failed',
		...(left === null ? {} : { step: left.step, reason: left.reason })
	});
}

// Ends the sessions that the platform's last stop interrupted: each stays `incomplete` with the
// steps it did, its page says the platform stopped, and the trace records it.
export async function endInterruptedSetups(deps: ConnectionDeps): Promise<void> {
	for (const run of await interruptRunningSetups(deps.database)) {
		const connection =
			run.connectionId === null ? null : await findConnection(deps.database, run.connectionId);
		const bridge = await findBridge(deps.database, run.bridgeId);
		deps.logger.warn(
			{ bridge: run.bridgeId, tenantId: run.tenantId },
			'connection setup interrupted by a stop of the platform'
		);
		if (connection === null || bridge === null) continue;
		await recordSetup(
			deps,
			connection,
			bridge,
			run.tenantId,
			run.progress.left[0] ?? null,
			run.progress.deletedPeople
		);
	}
}

// What the page that follows a session shows, for the browser that started it.
export interface SetupPageView {
	readonly organization: string;
	readonly role: ConnectionRow['role'];
	readonly tenantName: string;
	// Whether the session connected the tenant or applied the changes waiting in it.
	readonly kind: SetupKind;
	// What the bridge does next with the tenant, which a session of an update URL has none to say.
	readonly bridgeProgress: BridgeProgress | null;
	readonly appId: string;
	readonly state: 'running' | 'interrupted' | 'ended';
	readonly plan: readonly SetupStep[];
	readonly done: readonly SetupStep[];
	// The steps left, with why, in the English words of the trace, and the Entra roles that would have let
	// the account make each, none where no role mends it.
	readonly left: readonly {
		readonly step: SetupStep;
		readonly reason: string;
		readonly roles: readonly EntraRole[];
	}[];
	// The steps that the session left as the session before it had, for the same reason.
	readonly leftAgain: readonly SetupStep[];
	readonly running: SetupStep | null;
	// The first step left, which the page's closing words name.
	readonly failedStep: SetupStep | null;
	// Why the invitations stopped, where Microsoft refused an invitation, and no other.
	readonly refusal: InvitationRefusal | null;
	// Whether the organization removed its bridge before the setup ended.
	readonly isBridgeRemoved: boolean;
	// How many people of the allowlist name the tenant, how many guest accounts the session invited,
	// how many of the accounts are assigned, how many assignments it removed for the people who left, and
	// how many accounts of people who left stay assigned for now.
	readonly named: number;
	readonly invited: number;
	readonly assigned: number;
	readonly unassigned: number;
	readonly kept: number;
	// How many guest accounts the session deleted, and how many that its tenant admin ticked stay.
	readonly deleted: number;
	readonly guestsKept: number;
	// The optional permissions that the app holds in the tenant by the platform's record, which the last
	// session that read the grant made: the page says them once the session is over.
	readonly optionalConsents: readonly OptionalConsent[];
	// The people left, by the address that their allowlist entry gives: a person no longer on the
	// allowlist is not left.
	readonly people: readonly { readonly address: string; readonly reason: LeftPerson['reason'] }[];
	// The update URL that finishes an incomplete setup, while it can still be used, and the day it expires.
	readonly finishUrl: { readonly url: string; readonly expiresAt: Date } | null;
}

// The update URL that the page of an incomplete setup gives, where its token opens and its URL can still
// be used: a URL that was used, revoked or has expired is no way to finish the setup any more.
async function readFinishUrl(
	deps: ConnectionDeps,
	row: SetupPageRow
): Promise<SetupPageView['finishUrl']> {
	const { finishUrl } = row.progress;
	if (finishUrl === null) return null;
	const token = deps.secretBox.open(
		{ ciphertext: finishUrl.ciphertext, keyId: finishUrl.keyId },
		makeFinishUrlContext(row)
	);
	if (token === null) return null;
	const connection = await findConnectionByToken(deps.database, token);
	if (connection === null || findSpentReason(connection) !== null) return null;
	return { url: makeConnectionUrl(deps.config.publicUrl, token), expiresAt: connection.expiresAt };
}

// The reasons whose words do not say that the same thing stopped a step twice: the people left may be others,
// whom the page lists, two answers of Microsoft's that the platform does not know may differ, and a stop of
// the platform tells nothing of the tenant.
const REASONS_THAT_PROVE_NOTHING: readonly string[] = (
	['people left', 'assignment left', 'UNKNOWN', 'platform stopped'] satisfies readonly LeftWhy[]
).map(describeWhy);

// The steps that the session left as the session before it had, for the same reason.
export function listStepsLeftAgain({
	left,
	leftBefore
}: Pick<SetupProgress, 'left' | 'leftBefore'>): readonly SetupStep[] {
	return left
		.filter(
			({ step, reason }) =>
				!REASONS_THAT_PROVE_NOTHING.includes(reason) &&
				leftBefore.some((before) => before.step === step && before.reason === reason)
		)
		.map(({ step }) => step);
}

export type SetupPageRead =
	| { readonly kind: 'page'; readonly view: SetupPageView }
	// The page is not for this browser, or is no more, or never was: the same answer for each, so that
	// the address tells a browser that did not start the setup nothing of the tenant.
	| { readonly kind: 'elsewhere' };

export async function readSetupPage(
	deps: ConnectionDeps,
	pageToken: string,
	cookieHeader: string | undefined
): Promise<SetupPageRead> {
	const row = await findSetupByPage(deps.database, pageToken);
	if (row === null) return { kind: 'elsewhere' };
	const key = readCookie(cookieHeader, row.browserCookie);
	if (key === null || !isSameSecret(hashToken(key), row.browserHash)) return { kind: 'elsewhere' };
	if (Date.now() - row.startedAt.getTime() > SETUP_PAGE_LIFETIME_MS) return { kind: 'elsewhere' };
	const bridge = await findBridge(deps.database, row.bridgeId);
	const entries = bridge === null ? [] : allowlistSchema.parse(bridge.allowlist);
	const { progress } = row;
	return {
		kind: 'page',
		view: {
			organization: progress.organization,
			role: progress.role,
			tenantName: progress.tenantName,
			kind: progress.kind,
			bridgeProgress: progress.bridgeProgress,
			appId: deps.config.microsoft.client.clientId,
			state: row.endedAt === null ? 'running' : progress.interrupted ? 'interrupted' : 'ended',
			plan: progress.plan,
			done: progress.done,
			left: progress.left.map(({ step, reason }) => ({
				step,
				reason,
				roles: findRolesToMend(step, reason)
			})),
			leftAgain: listStepsLeftAgain(progress),
			running: progress.running,
			failedStep: row.failedStep,
			refusal: progress.refusal,
			isBridgeRemoved: progress.removed,
			named: progress.named,
			invited: progress.invited,
			assigned: progress.assigned,
			unassigned: progress.unassigned,
			kept: progress.kept,
			deleted: progress.deleted,
			guestsKept: progress.guestsKept,
			optionalConsents: row.optionalConsents,
			people: progress.people.flatMap(({ matrixUserId, reason }) => {
				const entry = entries.find((candidate) => candidate.matrixUserId === matrixUserId);
				return entry === undefined ? [] : [{ address: entry.email, reason }];
			}),
			finishUrl: await readFinishUrl(deps, row)
		}
	};
}
