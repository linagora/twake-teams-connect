import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';

import {
	allowlistSchema,
	computeAllowlistIssues,
	findDeclaredTenant,
	listTenants,
	tenantsSchema,
	type HeldTenants,
	type Tenant
} from '../../config.js';
import { summarizeError, type LogIds } from '../../infra/errors.js';
import { findServerName } from '../../infra/matrix-ids.js';
import { computeConnectedTenants } from '../connections/tenants.js';
import { WAITING_FOR_HOME_TENANT, type ConnectionRole } from '../schema.js';
import {
	describeFailure,
	describeReadiness,
	ensureBridgeStartPrerequisites,
	runCreationSteps,
	startBridge,
	type BridgeRunnerDeps,
	type BridgeStartPrerequisites,
	type CreationStep
} from './creation.js';
import { endLinksAndStop } from './deletion.js';
import { findBridge, saveBridgeWaiting, saveTenantsAndAllowlist, type BridgeRow } from './store.js';
import { hasHomeTenant, normalizeTenants, waitingTenantsSchema } from './tenants.js';

type TenantsSetting = z.output<typeof tenantsSchema>;
type AllowlistSetting = z.output<typeof allowlistSchema>;

// What an entry of the allowlist is asked to be, which the bridge's own format spells out in tenants'
// names: the console names a tenant by its id. What the request leaves out, `null`, is what the
// entry has if it is on the allowlist, and else a default: the address the directory gives the
// person, and every tenant of the bridge.
export interface EntryRequest {
	readonly email: string | null;
	readonly defaultEmail: string | null;
	readonly tenantIds: readonly string[] | null;
	// Whether the caller found the entry on the allowlist before it asked, and so did not ask the
	// directory about the person. An entry that another change took away since is not set again.
	readonly mustBeOnAllowlist: boolean;
}

// A change a platform admin asks for: the bridge's tenants, or its allowlist, in the bridge's
// formats. Tenants without a home tenant make the bridge wait for one. A connection joins a tenant,
// in its role, to the tenants as they are when the change runs, and an entry is set or taken away
// in the allowlist as it is then (`null` takes it away).
export type TenantsOrAllowlist =
	| { readonly kind: 'tenants'; readonly tenants: unknown }
	| { readonly kind: 'allowlist'; readonly allowlist: unknown }
	| {
			readonly kind: 'connection';
			// The URL the tenant connects through, which the trace names.
			readonly connectionId: string;
			readonly role: ConnectionRole;
			readonly tenant: Tenant;
	  }
	| {
			readonly kind: 'entry';
			readonly matrixUserId: string;
			readonly entry: EntryRequest | null;
	  };

type ConnectionChange = Extract<TenantsOrAllowlist, { readonly kind: 'connection' }>;
type EntryChange = Extract<TenantsOrAllowlist, { readonly kind: 'entry' }>;
type InvalidChange = Extract<ChangeResult, { readonly kind: 'invalid' }>;
type NotFoundChange = Extract<ChangeResult, { readonly kind: 'not found' }>;

// A change of one of the bridge's settings, which a connection or an entry becomes once it has read
// the settings.
type SettingChange = Exclude<TenantsOrAllowlist, ConnectionChange | EntryChange>;

// A problem, and where it is in what the admin sent.
export interface ChangeIssue {
	readonly path: string;
	readonly message: string;
}

// The step a change stopped at: the bridge's start again, the end of its links, or one of a
// creation's steps, as a bridge that gets its home tenant registers and starts.
export type ChangeStep = CreationStep | 'restart' | 'links';

// A change made, and a change that failed, tell the bridge as it was before them too: the trace
// says what they changed from the two, which a read of the bridge outside its work could not
// give exactly.
export type ChangeResult =
	| { readonly kind: 'changed'; readonly bridge: BridgeRow; readonly before: BridgeRow }
	| { readonly kind: 'not found' }
	| { readonly kind: 'not running'; readonly bridge: BridgeRow }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] }
	| {
			readonly kind: 'failed';
			readonly bridge: BridgeRow;
			readonly before: BridgeRow;
			readonly step: ChangeStep;
			readonly reason: string;
	  };

type CheckedChange =
	| {
			readonly kind: 'valid';
			readonly tenants: TenantsSetting;
			readonly allowlist: AllowlistSetting;
	  }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] };

type CheckedTenants =
	| { readonly kind: 'valid'; readonly tenants: HeldTenants }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] };

// What a caller that answers before the change ends hears of it while it goes on.
export interface ChangeListener {
	// The tenants are saved, with the bridge's start or its start again, and the registrations of a
	// bridge that gets its home tenant, still to run in the bridge's turn: the caller may answer now.
	readonly onSaved?: (saved: BridgeRow) => void;
}

// Sets a bridge's tenants or allowlist, after the bridge's other work. A running bridge's process
// starts again with them. A bridge that waits for its home tenant takes tenants alone, and
// registers and starts once they name it; a running bridge whose tenants lose it ends its links,
// stops, and waits. A change the bridge would refuse, or an allowlist account outside the
// organization's server, leaves the bridge as it is: nothing is saved and its process runs on, as
// it does when what its start needs fails before the change is saved. A change that changes
// nothing of a running bridge starts nothing again. The registrations a change makes or takes away
// are made in the bridge's turn, so that no other change of the bridge runs meanwhile.
export function changeTenantsOrAllowlist(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	change: TenantsOrAllowlist,
	listener: ChangeListener = {}
): Promise<ChangeResult> {
	return deps.locks.run(bridgeId, async () => {
		const bridge = await findBridge(deps.database, bridgeId);
		if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
		// An entry names the bridge's tenants, which a bridge that does not run is not asked for.
		if (change.kind === 'entry' && bridge.state !== 'running') {
			return { kind: 'not running', bridge };
		}
		const requested = readRequestedSetting(bridge, change);
		if (requested.kind === 'invalid' || requested.kind === 'not found') return requested;
		const isWaiting = bridge.state === WAITING_FOR_HOME_TENANT;
		const losesHomeTenant =
			bridge.state === 'running' &&
			requested.kind === 'tenants' &&
			!hasHomeTenant(requested.tenants);
		if (requested.kind === 'tenants' && (isWaiting || losesHomeTenant)) {
			const checked = checkTenants(requested.tenants);
			if (checked.kind === 'invalid') return checked;
			if (losesHomeTenant) {
				const ended = await endLinksAndWait(deps, bridge);
				if (ended !== null) return ended;
			}
			return saveTenantsAndRunSteps(deps, bridge, checked.tenants, listener);
		}
		if (bridge.state !== 'running') return { kind: 'not running', bridge };
		return changeRunningBridge(deps, bridge, requested, listener);
	});
}

function readRequestedSetting(
	bridge: BridgeRow,
	change: TenantsOrAllowlist
): SettingChange | InvalidChange | NotFoundChange {
	switch (change.kind) {
		case 'connection':
			return readConnection(bridge, change);
		case 'entry':
			return readEntry(bridge, change);
		case 'tenants':
		case 'allowlist':
			return change;
	}
}

// What an entry asks of the allowlist, read in the bridge's turn: the allowlist as it is, with the
// entry in its place when it is there and after the others when it is new, or without it. The
// bridge's own checks of an allowlist then run on it, as for any change of the allowlist.
function readEntry(
	bridge: BridgeRow,
	change: EntryChange
): SettingChange | InvalidChange | NotFoundChange {
	const allowlist = allowlistSchema.parse(bridge.allowlist);
	const { matrixUserId, entry } = change;
	if (entry === null) {
		return {
			kind: 'allowlist',
			allowlist: allowlist.filter((listed) => listed.matrixUserId !== matrixUserId)
		};
	}
	const current = allowlist.find((listed) => listed.matrixUserId === matrixUserId);
	if (current === undefined && entry.mustBeOnAllowlist) return { kind: 'not found' };
	const held = listTenants(normalizeTenants(bridge.tenants));
	const findHeld = (id: string): Tenant | null =>
		held.find((tenant) => tenant.id === id.toLowerCase()) ?? null;
	if (entry.tenantIds?.some((id) => findHeld(id) === null) === true) {
		return {
			kind: 'invalid',
			issues: [{ path: 'tenantIds', message: 'Names an undeclared tenant' }]
		};
	}
	const names =
		entry.tenantIds === null
			? (current?.tenants ?? held.map(({ name }) => name))
			: entry.tenantIds.flatMap((id) => findHeld(id)?.name ?? []);
	const updated = {
		matrixUserId,
		email: entry.email ?? current?.email ?? entry.defaultEmail ?? '',
		tenants: [...new Set(names)]
	};
	return {
		kind: 'allowlist',
		allowlist:
			current === undefined
				? [...allowlist, updated]
				: allowlist.map((listed) => (listed === current ? updated : listed))
	};
}

// What a connection asks of the tenants, read in the bridge's turn: the tenants as they are, with
// the tenant joined in its role, or the refusal of a home tenant to a bridge that has one.
function readConnection(
	bridge: BridgeRow,
	change: ConnectionChange
): SettingChange | InvalidChange {
	const connected = computeConnectedTenants(
		normalizeTenants(bridge.tenants),
		change.role,
		change.tenant
	);
	if (connected.kind === 'home tenant exists') {
		return {
			kind: 'invalid',
			issues: [{ path: 'home', message: 'The bridge has a home tenant' }]
		};
	}
	return { kind: 'tenants', tenants: connected.tenants };
}

// Ends every link of a running bridge whose tenants lose their home tenant, as a deletion does, and
// stops it, while it is still registered, since its bridge bot needs its registration to tell each
// internal user. Gives null once they ended. A bridge whose links cannot end keeps its tenants and
// starts again with the settings it had, whose links the attempt may have ended: the change fails.
async function endLinksAndWait(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow
): Promise<ChangeResult | null> {
	const ids = { bridge: bridge.id, organization: bridge.organizationId, change: 'tenants' };
	try {
		// The bridge starts with the tenants it has, which its start needs, and none allowed.
		await endLinksAndStop(deps, { ...bridge, allowlist: [] });
		return null;
	} catch (error: unknown) {
		const reason = describeFailure(error);
		deps.logger.warn({ ...ids, reason, error: summarizeError(error) }, 'bridge links did not end');
		await startBridgeAgain(deps, bridge, ids);
		return { kind: 'failed', bridge, before: bridge, step: 'links', reason };
	}
}

// Starts the bridge again with the settings it had, without waiting until it is ready: a failure
// is logged, since the answer says the change failed, and the bridge starts with the platform's
// next change or start.
async function startBridgeAgain(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	ids: LogIds
): Promise<void> {
	try {
		await startBridge(deps, bridge);
	} catch (error: unknown) {
		deps.logger.warn({ ...ids, error: summarizeError(error) }, 'bridge failed to start again');
	}
}

// Saves the tenants, with the allowlist that follows them, leaving the bridge waiting, then runs the
// steps they ask: the registrations and the start of a bridge that has its home tenant, or the end
// of a bridge's registrations without one, which a step that failed earlier is run again to make
// true.
async function saveTenantsAndRunSteps(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	tenants: HeldTenants,
	listener: ChangeListener
): Promise<ChangeResult> {
	const allowlist = computeAllowlistAfter(
		allowlistSchema.parse(bridge.allowlist),
		normalizeTenants(bridge.tenants),
		tenants
	);
	const saved = await saveBridgeWaiting(deps.database, bridge.id, { tenants, allowlist });
	if (saved === null) return { kind: 'not running', bridge };
	listener.onSaved?.(saved);
	const steps = await runCreationSteps(deps, saved);
	return steps.kind === 'failed'
		? {
				kind: 'failed',
				bridge: steps.bridge,
				before: bridge,
				step: steps.step,
				reason: steps.reason
			}
		: { kind: 'changed', bridge: steps.bridge, before: bridge };
}

async function changeRunningBridge(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	change: SettingChange,
	listener: ChangeListener
): Promise<ChangeResult> {
	const current = {
		tenants: tenantsSchema.parse(bridge.tenants),
		allowlist: allowlistSchema.parse(bridge.allowlist)
	};
	const checked = checkChange(current, change, bridge.serverName);
	if (checked.kind === 'invalid') return checked;
	const isUnchanged =
		isDeepStrictEqual(checked.tenants, current.tenants) &&
		isDeepStrictEqual(checked.allowlist, current.allowlist);
	if (isUnchanged && deps.processes.find(bridge.id)?.isRunning() === true) {
		return { kind: 'changed', bridge, before: bridge };
	}
	const ids = { bridge: bridge.id, organization: bridge.organizationId, change: change.kind };
	let prerequisites: BridgeStartPrerequisites;
	try {
		prerequisites = await ensureBridgeStartPrerequisites(deps, bridge);
	} catch (error: unknown) {
		deps.logger.warn({ ...ids, error: summarizeError(error) }, 'bridge change failed');
		return {
			kind: 'failed',
			bridge,
			before: bridge,
			step: 'restart',
			reason: describeFailure(error)
		};
	}
	const saved = await saveTenantsAndAllowlist(deps.database, bridge.id, checked);
	if (saved === null) return { kind: 'not running', bridge };
	listener.onSaved?.(saved);
	const reason = await restart(deps, saved, prerequisites);
	if (reason !== null) {
		deps.logger.warn({ ...ids, reason }, 'bridge restart failed');
		return { kind: 'failed', bridge: saved, before: bridge, step: 'restart', reason };
	}
	deps.logger.info(ids, 'bridge restarted with its new settings');
	return { kind: 'changed', bridge: saved, before: bridge };
}

// Starts the bridge again and waits until it is ready, or says why it is not. A bridge not ready in
// time keeps its process, which may get ready later, as its answer then says it runs.
async function restart(
	deps: BridgeRunnerDeps,
	bridge: BridgeRow,
	prerequisites: BridgeStartPrerequisites
): Promise<string | null> {
	try {
		const started = await startBridge(deps, bridge, prerequisites);
		return describeReadiness(await started.waitUntilReady(deps.config.bridgeReadyTimeoutMs));
	} catch (error: unknown) {
		return describeFailure(error);
	}
}

// Tenants that name a home tenant are checked as the bridge checks TENANTS, and those that do not,
// which make the bridge wait, by a stricter schema: an admin who mistypes `home` ends no link.
function checkTenants(tenants: unknown): CheckedTenants {
	const parsed = hasHomeTenant(tenants)
		? tenantsSchema.safeParse(tenants)
		: waitingTenantsSchema.safeParse(tenants);
	return parsed.success
		? { kind: 'valid', tenants: parsed.data }
		: { kind: 'invalid', issues: parsed.error.issues.map(toChangeIssue) };
}

function checkChange(
	current: { readonly tenants: TenantsSetting; readonly allowlist: AllowlistSetting },
	change: SettingChange,
	serverName: string
): CheckedChange {
	if (change.kind === 'tenants') {
		const tenants = tenantsSchema.safeParse(change.tenants);
		if (!tenants.success)
			return { kind: 'invalid', issues: tenants.error.issues.map(toChangeIssue) };
		const allowlist = computeAllowlistAfter(current.allowlist, current.tenants, tenants.data);
		// The allowlist names only tenants the new ones declare, which the bridge checks too.
		if (computeAllowlistIssues(tenants.data, allowlist).length > 0) {
			throw new Error('The allowlist that follows the tenants is not one the bridge takes');
		}
		return { kind: 'valid', tenants: tenants.data, allowlist };
	}
	const allowlist = allowlistSchema.safeParse(change.allowlist);
	if (!allowlist.success) {
		return { kind: 'invalid', issues: allowlist.error.issues.map(toChangeIssue) };
	}
	const issues = [
		...computeAllowlistIssues(current.tenants, allowlist.data).map(toChangeIssue),
		...computeForeignAccountIssues(allowlist.data, serverName)
	];
	if (issues.length > 0) return { kind: 'invalid', issues };
	return { kind: 'valid', tenants: current.tenants, allowlist: allowlist.data };
}

// The allowlist once the tenants change. An entry keeps a name the new tenants still declare, as a
// tenant declared again with another id; names a tenant renamed under its id by its new name; and
// no longer names a removed one, whose links then end at the bridge's start. An entry left without
// a tenant goes, as the bridge takes no entry without one. Tenants without a home tenant declare
// their partner tenants alone.
function computeAllowlistAfter(
	allowlist: AllowlistSetting,
	before: HeldTenants,
	after: HeldTenants
): AllowlistSetting {
	const findRenamed = (name: string): Tenant | null => {
		const tenant = findDeclaredTenant(before, name);
		return listTenants(after).find((candidate) => candidate.id === tenant?.id) ?? null;
	};
	return allowlist.flatMap((entry) => {
		const names = entry.tenants.flatMap((name) => {
			const kept = findDeclaredTenant(after, name) ?? findRenamed(name);
			return kept === null ? [] : [kept.name];
		});
		const tenants = [...new Set(names)];
		return tenants.length === 0 ? [] : [{ ...entry, tenants }];
	});
}

// An entry's account is on the organization's server: the bridge acts for its users alone.
function computeForeignAccountIssues(
	allowlist: AllowlistSetting,
	serverName: string
): ChangeIssue[] {
	return allowlist.flatMap((entry, index) =>
		findServerName(entry.matrixUserId) === serverName
			? []
			: [{ path: `${index}.matrixUserId`, message: "Not an account of the organization's server" }]
	);
}

export function toChangeIssue(issue: {
	readonly path: readonly PropertyKey[];
	readonly message: string;
}): ChangeIssue {
	return { path: issue.path.map(String).join('.'), message: issue.message };
}
