import { allowlistSchema, findDeclaredTenant, type Tenant } from '../../config.js';
import { hashToken, isSameSecret } from '../../infra/crypto.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { SIGN_IN_SCOPES, type AdapterFailure } from '../../product/port.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import { normalizeTenants } from '../bridges/tenants.js';
import type { SetupStep, TraceTarget } from '../schema.js';
import { recordChange } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import type { ConnectionDeps } from './flow.js';
import { readCookie, SETUP_PAGE_LIFETIME_MS } from './legs.js';
import type { EnterpriseApplication, TenantSetupSession } from './setup-microsoft.js';
import {
	endTenantSetup,
	findSetupByPage,
	findStopStep,
	interruptRunningSetups,
	saveSetupProgress,
	startTenantSetup,
	type LeftPerson,
	type SetupProgress,
	type SetupTarget
} from './setups.js';
import { findConnection, type ConnectionRow } from './store.js';
import type { BridgeProgress } from './tenants.js';

// The platform's own turn for a session's setup. The sign-in's answer connects the tenant and ends
// with the page that follows the setup, and the steps run after it, with the token that the session
// holds in memory alone and drops when they end, whatever ends them: nobody waits on a request for the
// assignments of an allowlist, nor for Graph to see an app that was just made.

// The steps of a session in each role, in the order it makes them. A partner tenant's list grows with
// the guest accounts that its session invites.
const HOME_PLAN: readonly SetupStep[] = [
	'application',
	'grant',
	'assignment',
	'requirement',
	'cleanup'
];
const PARTNER_PLAN: readonly SetupStep[] = ['application', 'grant', 'cleanup'];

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

// What stops a step besides a refusal of Microsoft's: people of the allowlist with no account to
// assign, an assignment not required while one is left, and the platform's own stop.
type LeftWhy = AdapterFailure | 'people left' | 'assignment left' | 'platform stopped';

function describeWhy(why: LeftWhy): string {
	return why === 'people left' || why === 'assignment left' || why === 'platform stopped'
		? why
		: ADAPTER_REASONS[why];
}

// The platform stops: no step starts after it, and the ones left are left.
class SetupStopped extends Error {}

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
	readonly bridgeProgress: BridgeProgress;
	// The page's address holds this token, of which the platform keeps a hash.
	readonly pageToken: string;
	// The cookie that the page asks of the browser, and the hash of the key it holds.
	readonly browserCookie: string;
	readonly browserHash: string;
	readonly ids: LogIds;
}

// Records the session, `incomplete` from the start, and runs its steps in the platform's own turn,
// which this does not wait for: the answer that follows it only needs the record, for its page.
export async function startSetupRun(deps: ConnectionDeps, input: SetupRunInput): Promise<void> {
	const { connection, bridge, tenant } = input;
	const initial: SetupProgress = {
		organization: bridge.serverName,
		role: connection.role,
		tenantName: tenant.name,
		bridgeProgress: input.bridgeProgress,
		plan: [...(connection.role === 'home' ? HOME_PLAN : PARTNER_PLAN)],
		done: [],
		left: [],
		running: null,
		named: 0,
		assigned: 0,
		people: [],
		interrupted: false
	};
	const target = { bridgeId: bridge.id, tenantId: tenant.id };
	await startTenantSetup(deps.database, target, {
		connectionId: connection.id,
		pageToken: input.pageToken,
		browserCookie: input.browserCookie,
		browserHash: input.browserHash,
		progress: initial
	});
	deps.setupRuns.track(
		runTurn(deps, input, target, initial).catch((error: unknown) => {
			reportError(deps.logger, error, input.ids, 'connection setup turn failed');
		})
	);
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

	async keepAssignments(
		named: number,
		assigned: number,
		people: readonly LeftPerson[]
	): Promise<void> {
		this.#progress = { ...this.#progress, named, assigned, people: [...people] };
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
			// The step that the stop or the error broke is left, after those left before it, which stay
			// the first: the one the trace tells.
			isInterrupted = error instanceof SetupStopped;
			if (!isInterrupted) reportError(deps.logger, error, input.ids, 'connection setup failed');
			await keeper.leave(
				findStopStep(keeper.current),
				isInterrupted ? 'platform stopped' : 'unknown'
			);
		}
		await makeCleanup(deps, input, keeper);
		const [first] = keeper.current.left;
		// The trace first: a page that says the setup ended is read after a record that tells it.
		await recordSetup(deps, input.connection, input.bridge, input.tenant.id, first ?? null);
		await keeper.end(isInterrupted);
		deps.logger.info(
			{
				...input.ids,
				tenantId: input.tenant.id,
				assigned: keeper.current.assigned,
				people: keeper.current.people.length,
				...(first === undefined ? {} : { step: first.step })
			},
			first === undefined ? 'connection tenant set up' : 'connection tenant set up in part'
		);
	} catch (error: unknown) {
		reportError(deps.logger, error, input.ids, 'connection setup not recorded');
	} finally {
		input.session.end();
	}
}

// The steps that make the tenant ready for the bridge: the LINAGORA app's enterprise application, the
// grant of its six permissions and, in the home tenant, the assignments of the people of the allowlist
// and the requirement of one. The steps that depend on a step left are not made; the others are.
async function makeSteps(
	deps: ConnectionDeps,
	input: SetupRunInput,
	keeper: ProgressKeeper
): Promise<void> {
	const { session, tenant } = input;
	const appId = deps.config.microsoft.client.clientId;
	const check = (): void => {
		if (deps.setupRuns.isStopping) throw new SetupStopped();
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

	check();
	await keeper.begin('application');
	const found = await session.findApplication(appId);
	let application: EnterpriseApplication | null = null;
	let applicationWhy: LeftWhy | null = null;
	if (!found.ok) {
		applicationWhy = found.failure;
	} else if (found.value !== null) {
		application = found.value;
	} else {
		const added = await session.addApplication(appId);
		if (added.ok) application = added.value;
		else applicationWhy = added.failure;
	}
	await keeper.finish('application', outcomeOf('application', applicationWhy));
	// Nothing else can be made without the app's enterprise application.
	if (application === null) return;

	check();
	await keeper.begin('grant');
	const granted = await session.grantToAllAccounts(application, SIGN_IN_SCOPES);
	await keeper.finish('grant', outcomeOf('grant', granted.ok ? null : granted.failure));

	if (input.connection.role !== 'home') return;

	check();
	await keeper.begin('assignment');
	const assignment = await assignAccounts(deps, input, session, application, keeper, check);
	await keeper.finish(
		'assignment',
		outcomeOf(
			'assignment',
			assignment.failure ?? (assignment.people.length > 0 ? 'people left' : null)
		)
	);

	check();
	await keeper.begin('requirement');
	let requirementWhy: LeftWhy | null = null;
	if (application.assignmentRequired) {
		// The tenant admin made it, or an earlier session did.
	} else if (assignment.failure !== null) {
		// An account that failed to be assigned would be locked out of an app that requires assignment.
		requirementWhy = 'assignment left';
	} else {
		const required = await session.requireAssignment(application);
		if (!required.ok) requirementWhy = required.failure;
	}
	await keeper.finish('requirement', outcomeOf('requirement', requirementWhy));
}

interface AssignmentOutcome {
	// Why a call of Microsoft's stopped the step, where one did.
	readonly failure: AdapterFailure | null;
	readonly people: readonly LeftPerson[];
}

// The people whose allowlist entry names the tenant, by their Matrix account and the address that
// their account carries in it.
function listPeopleOf(
	bridge: BridgeRow,
	tenant: Tenant
): { matrixUserId: string; email: string }[] {
	const tenants = normalizeTenants(bridge.tenants);
	return allowlistSchema
		.parse(bridge.allowlist)
		.filter((entry) =>
			entry.tenants.some(
				(name) => findDeclaredTenant(tenants, name)?.id.toLowerCase() === tenant.id.toLowerCase()
			)
		)
		.map(({ matrixUserId, email }) => ({ matrixUserId, email }));
}

// Assigns the account of each person of the allowlist whose entry names the tenant, found by the
// entry's address, and only the one still to assign: it reads what the app is assigned to first. A
// person whose address no account, or several, carry is left, and named. A refusal of Microsoft's stops
// the step, since the next call would meet it too. No address goes to a log.
async function assignAccounts(
	deps: ConnectionDeps,
	input: SetupRunInput,
	session: TenantSetupSession,
	application: EnterpriseApplication,
	keeper: ProgressKeeper,
	check: () => void
): Promise<AssignmentOutcome> {
	// The allowlist as it is now, which may have changed since the tenant connected.
	const bridge = (await findBridge(deps.database, input.bridge.id)) ?? input.bridge;
	const people = listPeopleOf(bridge, input.tenant);
	if (people.length === 0) return { failure: null, people: [] };
	await keeper.keepAssignments(people.length, 0, []);
	const held = await session.listAssignedPrincipals(application);
	if (!held.ok) return { failure: held.failure, people: [] };
	const left: LeftPerson[] = [];
	let assigned = 0;
	for (const person of people) {
		check();
		const found = await session.findAccounts(person.email);
		if (!found.ok) return { failure: found.failure, people: left };
		const [account, ...others] = found.value;
		if (account === undefined) {
			left.push({ matrixUserId: person.matrixUserId, reason: 'no account' });
			continue;
		}
		if (others.length > 0) {
			left.push({ matrixUserId: person.matrixUserId, reason: 'several accounts' });
			continue;
		}
		if (!held.value.has(account.id)) {
			const made = await session.assignAccount(application, account);
			if (!made.ok) return { failure: made.failure, people: left };
		}
		assigned += 1;
		if (assigned % PROGRESS_EVERY === 0) {
			await keeper.keepAssignments(people.length, assigned, left);
		}
	}
	await keeper.keepAssignments(people.length, assigned, left);
	return { failure: null, people: left };
}

// How many assignments pass between two saves of the page's count.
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
// tenant admin has no account to be named by.
async function recordSetup(
	deps: ConnectionDeps,
	connection: ConnectionRow,
	bridge: Pick<BridgeRow, 'id' | 'organizationId'>,
	tenantId: string,
	left: { readonly step: SetupStep; readonly reason: string } | null
): Promise<void> {
	const targets: TraceTarget[] = [
		{ kind: 'bridge', id: bridge.id, change: null },
		{ kind: 'tenant', id: tenantId, change: null },
		{ kind: 'connection', id: connection.id, change: null }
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
		await recordSetup(deps, connection, bridge, run.tenantId, run.progress.left[0] ?? null);
	}
}

// What the page that follows a session shows, for the browser that started it.
export interface SetupPageView {
	readonly organization: string;
	readonly role: ConnectionRow['role'];
	readonly tenantName: string;
	readonly bridgeProgress: BridgeProgress;
	readonly appId: string;
	readonly state: 'running' | 'interrupted' | 'ended';
	readonly plan: readonly SetupStep[];
	readonly done: readonly SetupStep[];
	readonly left: readonly SetupStep[];
	readonly running: SetupStep | null;
	// The first step left, which the page's closing words name.
	readonly failedStep: SetupStep | null;
	// How many people of the allowlist name the tenant, and how many of their accounts are assigned.
	readonly named: number;
	readonly assigned: number;
	// The people left, by the address that their allowlist entry gives: a person no longer on the
	// allowlist is not left.
	readonly people: readonly { readonly address: string; readonly reason: LeftPerson['reason'] }[];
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
			bridgeProgress: progress.bridgeProgress,
			appId: deps.config.microsoft.client.clientId,
			state: row.endedAt === null ? 'running' : progress.interrupted ? 'interrupted' : 'ended',
			plan: progress.plan,
			done: progress.done,
			left: progress.left.map(({ step }) => step),
			running: progress.running,
			failedStep: row.failedStep,
			named: progress.named,
			assigned: progress.assigned,
			people: progress.people.flatMap(({ matrixUserId, reason }) => {
				const entry = entries.find((candidate) => candidate.matrixUserId === matrixUserId);
				return entry === undefined ? [] : [{ address: entry.email, reason }];
			})
		}
	};
}
