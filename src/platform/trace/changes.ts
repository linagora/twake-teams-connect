import { recordAgreement, type RecordedAgreement } from '../agreement/record.js';
import type { GivenAgreement } from '../agreement/store.js';
import {
	createBridge,
	resumeCreation,
	type BridgeRunnerDeps,
	type ChangeListener,
	type CreationRequest,
	type CreationResult,
	type CreationStepsResult
} from '../bridges/creation.js';
import { askConnection, type AskResult, type ConnectionRequest } from '../connections/ask.js';
import { isConnectionId, revokeConnection, type RevocationResult } from '../connections/pending.js';
import { deleteBridge, type DeletionResult } from '../bridges/deletion.js';
import { changeHomeserverUrl } from '../bridges/homeserver-address.js';
import { changeFileUrls } from '../bridges/file-urls.js';
import { changeLanguage } from '../bridges/language.js';
import { findBridge, isBridgeId, saveBridgeDeleting, type DeletionMark } from '../bridges/store.js';
import {
	changeTenantsOrAllowlist,
	type ChangeResult,
	type TenantsOrAllowlist
} from '../bridges/tenants-and-allowlist.js';
import { reportError } from '../../infra/errors.js';
import type { TraceOutcome, TraceTarget, TraceTargetChange } from '../schema.js';
import { recordChange, recordDescribedChange, type TraceDeps } from './recording.js';
import type { NewTraceRecord, TraceAction, TraceAuthor } from './store.js';
import { computeChangeTargets, computeCreationTargets } from './targets.js';

// The admin API's changes, and the console's, each made as an author and recorded once it ended:
// a route calls one of them and answers with its result, as it would the change's own.

const CREATION: TraceAction = 'bridge.create';
const DELETION: TraceAction = 'bridge.delete';
const LANGUAGE_CHANGE: TraceAction = 'language.set';
const FILE_URLS_CHANGE: TraceAction = 'file-urls.set';
const HOMESERVER_URL_CHANGE: TraceAction = 'homeserver-url.set';
const AGREEMENT: TraceAction = 'agreement.accept';
const CONNECTION_ASK: TraceAction = 'connection.ask';
const CONNECTION_REVOCATION: TraceAction = 'connection.revoke';

// A change of a bridge's tenants or allowlist is named by its kind: a tenant that joins the bridge
// through a connection URL is the use of that URL, an entry that is set or taken away is a change
// of the allowlist, and a tenant corrected or disconnected is a change of the tenants, whose targets
// tell which.
const CHANGE_ACTIONS = {
	tenants: 'tenants.set',
	allowlist: 'allowlist.set',
	connection: 'connection.use',
	entry: 'allowlist.set',
	correction: 'tenants.set',
	disconnection: 'tenants.set'
} as const satisfies Record<TenantsOrAllowlist['kind'], TraceAction>;

// The creation is recorded once it ended, whether the caller answered before or not.
export function createBridgeAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	request: CreationRequest,
	listener?: ChangeListener
): Promise<CreationResult> {
	return runTraced(deps, author, {
		action: CREATION,
		run: () => createBridge(deps, author, request, listener),
		describe: describeCreation,
		describeCrash: () => ({
			action: CREATION,
			organizationId: request.organizationId,
			targets: [],
			outcome: 'failed'
		})
	});
}

// A creation the admin API refused before it ran, for a request that is not one: its organization
// is known only if what names it is an organization's id.
export function recordInvalidCreation(
	deps: TraceDeps,
	author: TraceAuthor,
	organizationId: string | null
): Promise<void> {
	return recordChange(deps, author, {
		action: CREATION,
		organizationId,
		targets: [],
		outcome: 'invalid'
	});
}

// The agreement of a bridge's organization, accepted online by its admin or signed on paper.
export function recordAgreementAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	given: GivenAgreement
): Promise<RecordedAgreement> {
	return runTraced(deps, author, {
		action: AGREEMENT,
		run: () => recordAgreement(deps, author, bridgeId, given),
		describe: async (result) =>
			result.kind === 'not found'
				? describeUntouched(
						AGREEMENT,
						bridgeId,
						await findOrganizationId(deps, bridgeId),
						result.kind
					)
				: describeUntouched(
						AGREEMENT,
						result.bridge.id,
						result.bridge.organizationId,
						result.kind === 'recorded' ? 'done' : result.kind
					),
		describeCrash: async () =>
			describeUntouched(AGREEMENT, bridgeId, await findOrganizationId(deps, bridgeId), 'failed')
	});
}

// An agreement refused before it was recorded, for a request that accepts nothing.
export async function recordInvalidAgreement(
	deps: TraceDeps,
	author: TraceAuthor,
	bridgeId: string
): Promise<void> {
	await recordChange(
		deps,
		author,
		describeUntouched(AGREEMENT, bridgeId, await findOrganizationId(deps, bridgeId), 'invalid')
	);
}

// A connection URL asked for, or an update URL, whose author its use is recorded under.
export function askConnectionAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	request: ConnectionRequest
): Promise<AskResult> {
	return runTraced(deps, author, {
		action: CONNECTION_ASK,
		run: () => askConnection(deps, author, bridgeId, request),
		describe: (result) => describeAsk(deps, bridgeId, request, result),
		describeCrash: async () =>
			describeUntouched(
				CONNECTION_ASK,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				'failed'
			)
	});
}

export function revokeConnectionAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	connectionId: string
): Promise<RevocationResult> {
	return runTraced(deps, author, {
		action: CONNECTION_REVOCATION,
		run: () => revokeConnection(deps, bridgeId, connectionId),
		describe: (result) => describeRevocation(deps, bridgeId, connectionId, result),
		describeCrash: async () => ({
			action: CONNECTION_REVOCATION,
			organizationId: await findOrganizationId(deps, bridgeId),
			targets: computeConnectionTargets(bridgeId, connectionId, null),
			outcome: 'failed'
		})
	});
}

// An ask the admin API refused before it ran, for a request that is not one.
export async function recordInvalidAsk(
	deps: TraceDeps,
	author: TraceAuthor,
	bridgeId: string
): Promise<void> {
	await recordChange(
		deps,
		author,
		describeUntouched(CONNECTION_ASK, bridgeId, await findOrganizationId(deps, bridgeId), 'invalid')
	);
}

// The change is recorded once it ended, whether the caller answered before or not.
export function changeTenantsOrAllowlistAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	change: TenantsOrAllowlist,
	listener?: ChangeListener
): Promise<ChangeResult> {
	const action = CHANGE_ACTIONS[change.kind];
	return runTraced(deps, author, {
		action,
		run: () => changeTenantsOrAllowlist(deps, bridgeId, change, listener),
		describe: async (result) =>
			withNamedTenant(
				withConnectionTarget(await describeChange(deps, action, bridgeId, result), change),
				change
			),
		describeCrash: async () =>
			withNamedTenant(
				withTouchedConnection(
					describeUntouched(action, bridgeId, await findOrganizationId(deps, bridgeId), 'failed'),
					change
				),
				change
			)
	});
}

// The change of a bridge's language is recorded once it ended. The request is the body as it came,
// which the change checks.
export function changeLanguageAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return runTraced(deps, author, {
		action: LANGUAGE_CHANGE,
		run: () => changeLanguage(deps, bridgeId, request),
		describe: (result) => describeChange(deps, LANGUAGE_CHANGE, bridgeId, result),
		describeCrash: async () =>
			describeUntouched(
				LANGUAGE_CHANGE,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				'failed'
			)
	});
}

// The same for whether the bridge sends files as file URLs.
export function changeFileUrlsAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return runTraced(deps, author, {
		action: FILE_URLS_CHANGE,
		run: () => changeFileUrls(deps, bridgeId, request),
		describe: (result) => describeChange(deps, FILE_URLS_CHANGE, bridgeId, result),
		describeCrash: async () =>
			describeUntouched(
				FILE_URLS_CHANGE,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				'failed'
			)
	});
}

// The change of a bridge's homeserver address, or of whether it follows the pattern, is recorded once
// it ended. The request is the body as it came, which the change checks.
export function changeHomeserverUrlAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	request: unknown
): Promise<ChangeResult> {
	return runTraced(deps, author, {
		action: HOMESERVER_URL_CHANGE,
		run: () => changeHomeserverUrl(deps, bridgeId, request),
		describe: (result) => describeChange(deps, HOMESERVER_URL_CHANGE, bridgeId, result),
		describeCrash: async () =>
			describeUntouched(
				HOMESERVER_URL_CHANGE,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				'failed'
			)
	});
}

export function deleteBridgeAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string
): Promise<DeletionResult> {
	return runTraced(deps, author, {
		action: DELETION,
		run: () => deleteBridge(deps, bridgeId, author),
		describe: (result) => describeDeletion(bridgeId, result),
		describeCrash: () => describeDeletionCrash(deps, bridgeId)
	});
}

// Marks the bridge `deleting` at once and gives the mark back, then goes on with the deletion after
// the caller's answer, which the bridge's other work may hold up for minutes: the deletion is
// recorded once it ended, under the author who asked. A deletion that goes on already is told as it
// is: nothing more runs for this ask, and nothing more is recorded.
export async function startDeletionAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string
): Promise<DeletionMark> {
	const marked = await saveBridgeDeleting(deps.database, bridgeId, author);
	if (marked.kind === 'marked') {
		deleteBridgeAs(deps, author, bridgeId).catch((error: unknown) => {
			reportError(deps.logger, error, { bridge: bridgeId }, 'bridge deletion ended unexpectedly');
		});
	}
	return marked;
}

// Goes on with a creation that a stop of the platform interrupted, in the bridge's turn, from the
// request the bridge holds, and records it as the creation of the author who asked. A creation that
// ended or stopped at a step before its turn came is left as it is, and recorded no more.
export function resumeCreationAs(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string
): Promise<CreationStepsResult | { readonly kind: 'nothing left' }> {
	return runTraced(deps, author, {
		action: CREATION,
		run: () => resumeCreation(deps, bridgeId),
		describe: (result) => (result.kind === 'nothing left' ? null : describeCreation(result)),
		describeCrash: async () =>
			describeUntouched(CREATION, bridgeId, await findOrganizationId(deps, bridgeId), 'failed')
	});
}

async function describeDeletionCrash(deps: TraceDeps, bridgeId: string): Promise<NewTraceRecord> {
	return describeUntouched(DELETION, bridgeId, await findOrganizationId(deps, bridgeId), 'failed');
}

interface TracedChange<Result extends { readonly kind: string }> {
	readonly action: TraceAction;
	readonly run: () => Promise<Result>;
	// What the record says of what the change answered, or of a failure nobody expected. A change
	// that found nothing to do, as a creation that ended before its turn came, has none.
	readonly describe: (result: Result) => Promise<NewTraceRecord | null> | NewTraceRecord | null;
	readonly describeCrash: () => Promise<NewTraceRecord> | NewTraceRecord;
}

// A failure nobody expected is recorded and thrown again, for the route's handler to answer as it
// answers any: the record never changes what the caller learns.
async function runTraced<Result extends { readonly kind: string }>(
	deps: TraceDeps,
	author: TraceAuthor,
	change: TracedChange<Result>
): Promise<Result> {
	let result: Result;
	try {
		result = await change.run();
	} catch (error: unknown) {
		await recordDescribedChange(deps, author, change.action, change.describeCrash);
		throw error;
	}
	await recordDescribedChange(deps, author, change.action, () => change.describe(result));
	return result;
}

function describeCreation(result: CreationResult): NewTraceRecord {
	const organizationId = result.bridge.organizationId;
	switch (result.kind) {
		case 'created':
			return {
				action: CREATION,
				organizationId,
				targets: computeCreationTargets(result.bridge),
				outcome: 'done'
			};
		case 'exists':
			return describeUntouched(CREATION, result.bridge.id, organizationId, 'exists');
		case 'failed':
			return {
				action: CREATION,
				organizationId,
				targets: computeCreationTargets(result.bridge),
				outcome: 'failed',
				step: result.step,
				reason: result.reason
			};
	}
}

// The use of a URL names the URL it consumed: it is consumed once its tenant is saved, which the
// record's targets say, and goes back to its URL otherwise.
function withConnectionTarget(record: NewTraceRecord, change: TenantsOrAllowlist): NewTraceRecord {
	if (change.kind !== 'connection') return record;
	const isSaved = record.targets.some(
		({ kind, id, change: what }) => kind === 'tenant' && id === change.tenant.id && what === 'added'
	);
	return {
		...record,
		targets: [
			...record.targets,
			{ kind: 'connection', id: change.connectionId, change: isSaved ? 'removed' : null }
		]
	};
}

// A correction and a disconnection name the tenant they are about, which the record shows as touched
// when the change made it so, and as named when it did not, as for a refusal or a tenant the bridge
// does not hold: the trace holds the id the request gave, which the console checked to be one.
function withNamedTenant(record: NewTraceRecord, change: TenantsOrAllowlist): NewTraceRecord {
	if (change.kind !== 'correction' && change.kind !== 'disconnection') return record;
	const isNamed = record.targets.some(
		({ kind, id }) => kind === 'tenant' && id === change.tenantId
	);
	return isNamed
		? record
		: {
				...record,
				targets: [...record.targets, { kind: 'tenant', id: change.tenantId, change: null }]
			};
}

// A use that threw may have saved its tenant and consumed its URL, or not: the record names both as
// touched, and does not say how.
function withTouchedConnection(record: NewTraceRecord, change: TenantsOrAllowlist): NewTraceRecord {
	if (change.kind !== 'connection') return record;
	return {
		...record,
		targets: [
			...record.targets,
			{ kind: 'tenant', id: change.tenant.id, change: null },
			{ kind: 'connection', id: change.connectionId, change: null }
		]
	};
}

// Reads the organization of a bridge that a refused change names, which its result does not carry.
async function describeChange(
	deps: TraceDeps,
	action: TraceAction,
	bridgeId: string,
	result: ChangeResult
): Promise<NewTraceRecord> {
	switch (result.kind) {
		case 'changed':
			return {
				action,
				organizationId: result.bridge.organizationId,
				targets: computeChangeTargets(result.bridge.id, result.before, result.bridge),
				outcome: 'done'
			};
		case 'failed':
			return {
				action,
				organizationId: result.bridge.organizationId,
				targets: computeChangeTargets(result.bridge.id, result.before, result.bridge),
				outcome: 'failed',
				step: result.step,
				reason: result.reason
			};
		case 'not running':
			return describeUntouched(
				action,
				result.bridge.id,
				result.bridge.organizationId,
				'not running'
			);
		case 'not found':
		case 'invalid':
			return describeUntouched(
				action,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				result.kind
			);
	}
}

// The URL asked is a connection added, which names the people chosen with it, by their Matrix accounts,
// whom nothing gives access to yet, and an update URL names the tenant it is for; a refusal touches the
// bridge's id alone, and the tenant that an update URL named, as the request gave it.
async function describeAsk(
	deps: TraceDeps,
	bridgeId: string,
	request: ConnectionRequest,
	result: AskResult
): Promise<NewTraceRecord> {
	const named = (record: NewTraceRecord): NewTraceRecord =>
		request.kind === 'update'
			? {
					...record,
					targets: [...record.targets, { kind: 'tenant', id: request.tenantId, change: null }]
				}
			: record;
	switch (result.kind) {
		case 'asked':
			return {
				action: CONNECTION_ASK,
				organizationId: result.bridge.organizationId,
				targets: [
					{ kind: 'bridge', id: result.bridge.id, change: null },
					...(result.connection.forTenantId === null
						? []
						: [{ kind: 'tenant', id: result.connection.forTenantId, change: null } as const]),
					...result.connection.people.map(({ matrixUserId }): TraceTarget => ({
						kind: 'matrix-user',
						id: matrixUserId,
						change: null
					})),
					{ kind: 'connection', id: result.connection.id, change: 'added' }
				],
				outcome: 'done'
			};
		case 'invalid people':
			return describeUntouched(
				CONNECTION_ASK,
				result.bridge.id,
				result.bridge.organizationId,
				'invalid'
			);
		case 'not running':
		case 'agreement required':
		case 'home tenant exists':
		case 'by hand':
			return named(
				describeUntouched(
					CONNECTION_ASK,
					result.bridge.id,
					result.bridge.organizationId,
					result.kind
				)
			);
		case 'tenant not found':
			return named(
				describeUntouched(
					CONNECTION_ASK,
					result.bridge.id,
					result.bridge.organizationId,
					'not found'
				)
			);
		case 'not found':
			return describeUntouched(
				CONNECTION_ASK,
				bridgeId,
				await findOrganizationId(deps, bridgeId),
				result.kind
			);
	}
}

// A URL revoked is a connection removed from the pending ones. A refusal, or a URL that is not the
// bridge's, touches the ids the request named, if they are ones.
async function describeRevocation(
	deps: TraceDeps,
	bridgeId: string,
	connectionId: string,
	result: RevocationResult
): Promise<NewTraceRecord> {
	switch (result.kind) {
		case 'revoked':
			return {
				action: CONNECTION_REVOCATION,
				organizationId: result.bridge.organizationId,
				targets: computeConnectionTargets(
					result.bridge.id,
					connectionId,
					'removed',
					result.connection.forTenantId
				),
				outcome: 'done'
			};
		case 'spent':
			return {
				action: CONNECTION_REVOCATION,
				organizationId: result.bridge.organizationId,
				targets: computeConnectionTargets(result.bridge.id, connectionId, null),
				outcome: result.reason
			};
		case 'not found':
			return {
				action: CONNECTION_REVOCATION,
				organizationId: await findOrganizationId(deps, bridgeId),
				targets: computeConnectionTargets(bridgeId, connectionId, null),
				outcome: 'not found'
			};
	}
}

function describeDeletion(bridgeId: string, result: DeletionResult): NewTraceRecord {
	switch (result.kind) {
		case 'deleted':
			return {
				action: DELETION,
				organizationId: result.bridge.organizationId,
				targets: [
					{ kind: 'bridge', id: result.bridge.id, change: result.removed ? 'removed' : null }
				],
				outcome: 'done'
			};
		case 'failed':
			// The deletion began: the bridge is `deleting`, with an empty allowlist.
			return {
				action: DELETION,
				organizationId: result.bridge.organizationId,
				targets: [{ kind: 'bridge', id: result.bridge.id, change: 'changed' }],
				outcome: 'failed',
				step: result.step,
				reason: result.reason
			};
		case 'not found':
			return describeUntouched(DELETION, bridgeId, null, 'not found');
	}
}

// What a record says of a change that touched nothing of the bridge it names, which it refused or
// which failed unexpectedly.
function describeUntouched(
	action: TraceAction,
	bridgeId: string,
	organizationId: string | null,
	outcome: TraceOutcome
): NewTraceRecord {
	return { action, organizationId, targets: computeBridgeTargets(bridgeId), outcome };
}

// The bridge a request names, if what it names it by is a bridge's id. The trace holds ids, and a
// URL says whatever its sender typed.
function computeBridgeTargets(bridgeId: string): TraceTarget[] {
	return isBridgeId(bridgeId) ? [{ kind: 'bridge', id: bridgeId, change: null }] : [];
}

// The bridge and the connection a request names, each if what names it is an id, and the tenant that
// the URL is for, where it is an update URL.
function computeConnectionTargets(
	bridgeId: string,
	connectionId: string,
	change: TraceTargetChange | null,
	forTenantId: string | null = null
): TraceTarget[] {
	return [
		...computeBridgeTargets(bridgeId),
		...(forTenantId === null ? [] : [{ kind: 'tenant', id: forTenantId, change: null } as const]),
		...(isConnectionId(connectionId)
			? [{ kind: 'connection', id: connectionId.toLowerCase(), change } satisfies TraceTarget]
			: [])
	];
}

// The organization of the bridge a request names, or null for what is no bridge's id, or when the
// database does not say: a record that cannot say it is still a record.
async function findOrganizationId(deps: TraceDeps, bridgeId: string): Promise<string | null> {
	if (!isBridgeId(bridgeId)) return null;
	try {
		return (await findBridge(deps.database, bridgeId))?.organizationId ?? null;
	} catch {
		return null;
	}
}
