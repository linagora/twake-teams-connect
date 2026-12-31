import { readField, summarizeError } from '../../infra/errors.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { SecretBox } from '../../infra/crypto.js';
import type { Logger } from '../../infra/logger.js';
import type { PlatformConfig } from '../config.js';
import {
	fetchPreparingTenants,
	type PreparingTenants,
	type ToldTenants
} from '../connections/readiness.js';
import { ControlPlaneError, RegistrationRefusedError } from '../organizations/control-plane.js';
import { ForcedUpdateError } from '../organizations/forced-update.js';
import {
	OrganizationRegistrationError,
	type OrganizationRegistrar,
	type RegistrationRecord
} from '../organizations/registrar.js';
import { WAITING_FOR_HOME_TENANT } from '../schema.js';
import type { TraceAuthor } from '../trace/store.js';
import { ensureBridgeDatabase } from './databases.js';
import { decideFollowsPattern } from './homeserver-url.js';
import { TooManyLinkPeriodsError } from './link-periods.js';
import type { BridgeLocks } from './locks.js';
import {
	PlatformStoppingError,
	type BridgeProcess,
	type BridgeProcesses,
	type Readiness
} from './processes.js';
import { renderBridgeRegistrations } from './registrations.js';
import {
	makeBridgeSecrets,
	openSecrets,
	sealBridgeSecrets,
	type BridgeSecrets
} from './secrets.js';
import { makeBridgeSettings, makeBridgeUrl } from './settings.js';
import {
	findBridge,
	findOrganizationBridge,
	makeBridgeId,
	saveBridge,
	saveBridgeRequest,
	saveBridgeStepsEnd,
	saveMayBeRegistered,
	type BridgeRequest,
	type BridgeRow
} from './store.js';
import { hasHomeTenant, makeWaitingTenants } from './tenants.js';

// The steps of a bridge's creation, in order, as a failure names the one it stopped at.
export type CreationStep = 'database' | 'registrations' | 'start';

export type CreationResult =
	| { readonly kind: 'created'; readonly bridge: BridgeRow }
	| { readonly kind: 'exists'; readonly bridge: BridgeRow }
	| {
			readonly kind: 'failed';
			readonly bridge: BridgeRow;
			readonly step: CreationStep;
			readonly reason: string;
	  };

export interface BridgeRunnerDeps {
	readonly config: PlatformConfig;
	readonly database: DatabaseHandle;
	readonly secretBox: SecretBox;
	readonly processes: BridgeProcesses;
	readonly locks: BridgeLocks;
	// What each bridge's process was told at its last start of the tenants being prepared for its people.
	readonly told: ToldTenants;
	readonly registrar: OrganizationRegistrar;
	readonly logger: Logger;
}

// The bridge's process ended, or did not get ready in time: its message tells the platform admin
// which.
export class BridgeNotReadyError extends Error {
	override readonly name = 'BridgeNotReadyError';
}

// The bridge's notices did not reach the homeserver: its calls stopped getting fewer for as long as a
// deletion waits for them.
export class BridgeNoticesPendingError extends Error {
	override readonly name = 'BridgeNoticesPendingError';
}

// What a start that did not get ready tells the platform admin, or null once it is ready.
export function describeReadiness(readiness: Readiness): string | null {
	switch (readiness) {
		case 'ready':
			return null;
		case 'exited':
			return 'The bridge ended before it was ready';
		case 'timeout':
			return 'The bridge was not ready in time';
	}
}

export interface CreationRequest extends Omit<
	BridgeRequest,
	'tenants' | 'homeserverUrlFollowsPattern'
> {
	readonly tenants?: unknown;
}

// What a caller that answers before a change ends hears of it while it goes on.
export interface ChangeListener {
	// The change is saved, and its steps still to run in the bridge's turn, which for a bridge that
	// gets its home tenant take the control plane's update and the bridge's start: the caller may
	// answer now.
	readonly onSaved?: (saved: BridgeRow) => void;
}

// Creates the bridge of an organization: records it with secrets of its own, creates its database
// and role, registers it on the organization's Synapse, then starts it and waits until it is
// ready. Each step can run again, so that a creation run again for a bridge still `creating`
// resumes it, with the request it is given; a bridge already `running`, or waiting for its home
// tenant, stays as it is. The steps run after the bridge's other work, as a creation of the same
// bridge asked meanwhile, whose request the bridge takes only once the steps before it ended, if
// it is still `creating`: the request saved is always the one its steps ran with. A request
// without tenants creates the bridge's database alone: the bridge waits for its home tenant,
// registered nowhere and without a process. A caller that answers before the creation ends hears
// when a request with a home tenant is saved, since only its registrations and its start take
// minutes: the database of a bridge that waits is made in seconds. The bridge keeps the author who
// asked until the steps end, so that a platform that starts before they do goes on with them, and
// records them, under the same one.
export async function createBridge(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	creation: CreationRequest,
	listener: ChangeListener = {}
): Promise<CreationResult> {
	// Worked out for each request, since a creation asked again for a bridge still `creating` may
	// mend its address.
	const request: BridgeRequest = {
		...creation,
		tenants: creation.tenants ?? makeWaitingTenants(),
		homeserverUrlFollowsPattern: decideFollowsPattern(
			deps.config.organizationPatterns.homeserverUrl,
			creation
		)
	};
	const ensured = await ensureOrganizationBridge(deps, request, author);
	return deps.locks.run(ensured.id, async () => {
		const found = (await findBridge(deps.database, ensured.id)) ?? ensured;
		if (found.state !== 'creating') return { kind: 'exists', bridge: found };
		// Only an earlier request with a home tenant may have registered the bridge.
		const mayBeRegistered = hasHomeTenant(found.tenants);
		// A deletion marks the bridge without waiting for its turn: one that came since the bridge was
		// read wins, and the request is not saved over it.
		const bridge = await saveBridgeRequest(deps.database, found.id, request, author);
		if (bridge === null) {
			return { kind: 'exists', bridge: (await findBridge(deps.database, found.id)) ?? found };
		}
		if (hasHomeTenant(bridge.tenants)) listener.onSaved?.(bridge);
		return runCreationSteps(deps, bridge, mayBeRegistered);
	});
}

// What a run of the steps keeps of whether the control plane may hold the bridge's registrations
// (decisions, 2026-12-31). A refusal gives back what the bridge held when the run began: the control
// plane that refuses registers nothing, and still holds what an earlier run registered.
function makeRegistrationRecord(deps: BridgeRunnerDeps, bridge: BridgeRow): RegistrationRecord {
	return {
		beforeAsking: () => saveMayBeRegistered(deps.database, bridge.id, true),
		afterRefusal: () => saveMayBeRegistered(deps.database, bridge.id, bridge.mayBeRegistered)
	};
}

export type CreationStepsResult = Exclude<CreationResult, { readonly kind: 'exists' }>;

// Goes on with the steps of a creation that a stop of the platform interrupted, in the bridge's turn,
// from the request the bridge holds: its row is `creating` with no failed step, which a reader takes
// for steps that go on. The bridge may be registered, whatever its request says, so that the steps
// take its registrations away when it waits for its home tenant. It finds nothing left when the
// bridge is no longer `creating` with no failed step once its turn comes: its steps ended or stopped
// meanwhile, run by a creation asked again.
export async function resumeCreation(
	deps: BridgeRunnerDeps,
	bridgeId: string
): Promise<CreationStepsResult | { readonly kind: 'nothing left' }> {
	return deps.locks.run(bridgeId, async () => {
		const found = await findBridge(deps.database, bridgeId);
		if (found?.state !== 'creating' || found.failedStep !== null) return { kind: 'nothing left' };
		return runCreationSteps(deps, found);
	});
}

// Runs the steps a bridge's tenants ask: with a home tenant, the database, the registrations and
// the start, which leave the bridge `running`; without, the database and, while the bridge may be
// registered, the registrations' end, which leave it waiting. A step that fails leaves the bridge
// in the state it is in, `creating`, or waiting for its home tenant when a change of its tenants
// runs the steps, with the step.
export async function runCreationSteps(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	mayBeRegistered = true
): Promise<CreationStepsResult> {
	const ids = { bridge: bridge.id, organization: bridge.organizationId };
	const secrets = openSecrets(deps, bridge);
	const isCreation = bridge.state === 'creating';
	const waits = !hasHomeTenant(bridge.tenants);
	let step: CreationStep = 'database';
	try {
		const databaseUrl = await ensureBridgeDatabase(
			deps.config.databaseAdminUrl,
			bridge.id,
			secrets.databasePassword
		);
		step = 'registrations';
		if (waits) {
			// A bridge that waits is registered nowhere: what a run of the steps registered, before the
			// bridge's tenants lost their home tenant, goes. A creation that never had a home tenant has
			// nothing to take away, and asks the control plane nothing.
			if (mayBeRegistered) await deps.registrar.unregister(bridge);
		} else {
			await deps.registrar.register(
				bridge,
				renderBridgeRegistrations(
					{
						serverName: bridge.serverName,
						appserviceUrl: makeBridgeUrl(deps.config.internalUrl, bridge.id)
					},
					secrets
				),
				makeRegistrationRecord(deps, bridge)
			);
			step = 'start';
			const started = await startBridgeProcess(deps, bridge, secrets, databaseUrl);
			const notReady = describeReadiness(
				await started.waitUntilReady(deps.config.bridgeReadyTimeoutMs)
			);
			if (notReady !== null) {
				await started.stop();
				throw new BridgeNotReadyError(notReady);
			}
		}
	} catch (error: unknown) {
		const reason = describeFailure(error);
		deps.logger.warn(
			{ ...ids, step, reason, error: summarizeError(error) },
			isCreation ? 'bridge creation failed' : 'bridge change failed'
		);
		await saveBridgeStepsEnd(deps.database, bridge.id, bridge.state, { step, reason });
		return {
			kind: 'failed',
			bridge: { ...bridge, failedStep: step, failedReason: reason },
			step,
			reason
		};
	}
	const state = waits ? WAITING_FOR_HOME_TENANT : 'running';
	await saveBridgeStepsEnd(deps.database, bridge.id, state, null);
	deps.logger.info(ids, isCreation ? 'bridge created' : 'bridge changed');
	return { kind: 'created', bridge: { ...bridge, state, failedStep: null, failedReason: null } };
}

// What a start of a bridge the platform created needs, made before its process stops: its secrets,
// open, and its database's address, once its database and role are there.
export interface BridgeStartPrerequisites {
	readonly secrets: BridgeSecrets;
	readonly databaseUrl: string;
}

export async function ensureBridgeStartPrerequisites(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow
): Promise<BridgeStartPrerequisites> {
	const secrets = openSecrets(deps, bridge);
	const databaseUrl = await ensureBridgeDatabase(
		deps.config.databaseAdminUrl,
		bridge.id,
		secrets.databasePassword
	);
	return { secrets, databaseUrl };
}

// Starts a bridge the platform already created, as when the platform starts, in place of its
// process if it has one.
export async function startBridge(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	prerequisites?: BridgeStartPrerequisites
): Promise<BridgeProcess> {
	const { secrets, databaseUrl } =
		prerequisites ?? (await ensureBridgeStartPrerequisites(deps, bridge));
	return startBridgeProcess(deps, bridge, secrets, databaseUrl);
}

// Starts the bridge the platform deletes, for the last time: told that it is being removed, it ends
// every link, whatever its allowlist says, and its bot tells each internal user and closes the
// rooms it opened in Twake Chat (#318).
export async function startBridgeToRemove(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow
): Promise<BridgeProcess> {
	const { secrets, databaseUrl } = await ensureBridgeStartPrerequisites(deps, bridge);
	return startBridgeProcess(deps, bridge, secrets, databaseUrl, true);
}

// What a failure says to the platform admin. Only the messages of the platform's own errors are
// shown: another's may carry a name or a value.
export function describeFailure(error: unknown): string {
	if (
		error instanceof ControlPlaneError ||
		error instanceof RegistrationRefusedError ||
		error instanceof ForcedUpdateError ||
		error instanceof OrganizationRegistrationError ||
		error instanceof BridgeNotReadyError ||
		error instanceof BridgeNoticesPendingError ||
		error instanceof TooManyLinkPeriodsError ||
		error instanceof PlatformStoppingError
	) {
		return error.message;
	}
	// A failed fetch keeps the network's code in its cause.
	const code = readField(error, 'code') ?? readField(readField(error, 'cause'), 'code');
	if (typeof code === 'string') return `Failed with the code ${code}`;
	return `Failed with ${error instanceof Error ? error.name : 'an unknown error'}`;
}

// The organization's bridge that is not deleted, made with the request if it has none.
async function ensureOrganizationBridge(
	deps: BridgeRunnerDeps,
	request: BridgeRequest,
	author: TraceAuthor
): Promise<BridgeRow> {
	const existing = await findOrganizationBridge(deps.database, request.organizationId);
	if (existing !== null) return existing;
	const id = makeBridgeId();
	const saved = await saveBridge(
		deps.database,
		id,
		request,
		sealBridgeSecrets(deps.secretBox, id, makeBridgeSecrets()),
		author
	);
	// Another creation of the same organization recorded its bridge meanwhile.
	const found = saved ?? (await findOrganizationBridge(deps.database, request.organizationId));
	if (found === null) throw new Error('The organization has no bridge');
	return found;
}

// Starts the bridge's process with the tenants being prepared for its people as the setups record them
// at this start, which a restart of the process by the platform, after a crash, keeps: the next start
// that the platform makes reads them again. A bridge that is being removed ends every link and tells
// nobody that an access is being prepared.
async function startBridgeProcess(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	secrets: BridgeSecrets,
	databaseUrl: string,
	beingRemoved = false
): Promise<BridgeProcess> {
	const preparing: PreparingTenants = beingRemoved
		? new Map()
		: await fetchPreparingTenants(deps.database, bridge, deps.config.onboarding !== null);
	const started = await deps.processes.start(bridge.id, (ports) =>
		makeBridgeSettings(deps.config, bridge, secrets, databaseUrl, ports, beingRemoved, preparing)
	);
	// What the process knows, for the session that ends later to tell whether it made someone ready.
	deps.told.remember(bridge.id, preparing);
	return started;
}
