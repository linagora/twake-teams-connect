import { readField, summarizeError } from '../../infra/errors.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { SecretBox } from '../../infra/crypto.js';
import type { Logger } from '../../infra/logger.js';
import type { PlatformConfig } from '../config.js';
import { ControlPlaneError } from '../organizations/control-plane.js';
import { ForcedUpdateError } from '../organizations/forced-update.js';
import { KubernetesError } from '../organizations/kubernetes.js';
import {
	OrganizationRegistrationError,
	type OrganizationRegistrar
} from '../organizations/registrar.js';
import { ensureBridgeDatabase } from './databases.js';
import type { BridgeLocks } from './locks.js';
import type { BridgeProcess, BridgeProcesses, Readiness } from './processes.js';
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
	saveBridgeState,
	type BridgeRequest,
	type BridgeRow
} from './store.js';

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
	readonly registrar: OrganizationRegistrar;
	readonly logger: Logger;
}

// The bridge's process ended, or did not get ready in time: its message tells the platform admin
// which.
export class BridgeNotReadyError extends Error {
	override readonly name = 'BridgeNotReadyError';
}

// The bridge's notices did not reach the homeserver in the time a deletion waits for them.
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

// Creates the bridge of an organization: records it with secrets of its own, creates its database
// and role, registers it on the organization's Synapse, then starts it and waits until it is
// ready. Each step can run again, so that a creation run again for a bridge still `creating`
// resumes it, with the request it is given; a bridge already `running` stays as it is. The steps
// run after the bridge's other work, as a creation of the same bridge asked meanwhile, whose
// request the bridge takes only once the steps before it ended, if it is still `creating`: the
// request saved is always the one its steps ran with.
export async function createBridge(
	deps: BridgeRunnerDeps,
	request: BridgeRequest
): Promise<CreationResult> {
	const ensured = await ensureOrganizationBridge(deps, request);
	return deps.locks.run(ensured.id, async () => {
		const found = (await findBridge(deps.database, ensured.id)) ?? ensured;
		if (found.state !== 'creating') return { kind: 'exists', bridge: found };
		const bridge = (await saveBridgeRequest(deps.database, found.id, request)) ?? found;
		return runCreationSteps(deps, bridge);
	});
}

async function runCreationSteps(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow
): Promise<CreationResult> {
	const ids = { bridge: bridge.id, organization: bridge.organizationId };
	const secrets = openSecrets(deps, bridge);
	let step: CreationStep = 'database';
	try {
		const databaseUrl = await ensureBridgeDatabase(
			deps.config.databaseAdminUrl,
			bridge.id,
			secrets.databasePassword
		);
		step = 'registrations';
		await deps.registrar.register(
			bridge,
			renderBridgeRegistrations(
				{
					serverName: bridge.serverName,
					appserviceUrl: makeBridgeUrl(deps.config.internalUrl, bridge.id)
				},
				secrets
			)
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
	} catch (error: unknown) {
		const reason = describeFailure(error);
		deps.logger.warn(
			{ ...ids, step, reason, error: summarizeError(error) },
			'bridge creation failed'
		);
		await saveBridgeState(deps.database, bridge.id, 'creating', step);
		return { kind: 'failed', bridge: { ...bridge, failedStep: step }, step, reason };
	}
	await saveBridgeState(deps.database, bridge.id, 'running', null);
	deps.logger.info(ids, 'bridge created');
	return { kind: 'created', bridge: { ...bridge, state: 'running', failedStep: null } };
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

// What a failure says to the platform admin: the messages of the platform's own errors, which name
// a call and a status, or the control plane's state and step, short names it bounds, Postgres's
// code, or else the kind of error, never a message of another's, which may carry a name or a value.
export function describeFailure(error: unknown): string {
	if (
		error instanceof KubernetesError ||
		error instanceof ControlPlaneError ||
		error instanceof ForcedUpdateError ||
		error instanceof OrganizationRegistrationError ||
		error instanceof BridgeNotReadyError ||
		error instanceof BridgeNoticesPendingError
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
	request: BridgeRequest
): Promise<BridgeRow> {
	const existing = await findOrganizationBridge(deps.database, request.organizationId);
	if (existing !== null) return existing;
	const id = makeBridgeId();
	const saved = await saveBridge(
		deps.database,
		id,
		request,
		sealBridgeSecrets(deps.secretBox, id, makeBridgeSecrets())
	);
	// Another creation of the same organization recorded its bridge meanwhile.
	const found = saved ?? (await findOrganizationBridge(deps.database, request.organizationId));
	if (found === null) throw new Error('The organization has no bridge');
	return found;
}

function startBridgeProcess(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	secrets: BridgeSecrets,
	databaseUrl: string
): Promise<BridgeProcess> {
	return deps.processes.start(bridge.id, (ports) =>
		makeBridgeSettings(deps.config, bridge, secrets, databaseUrl, ports)
	);
}
