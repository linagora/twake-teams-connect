import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';

import {
	allowlistSchema,
	computeAllowlistIssues,
	findDeclaredTenant,
	listTenants,
	tenantsSchema,
	type Tenant
} from '../../config.js';
import { summarizeError } from '../../infra/errors.js';
import { findServerName } from '../../infra/matrix-ids.js';
import {
	describeFailure,
	describeReadiness,
	ensureBridgeStartPrerequisites,
	startBridge,
	type BridgeRunnerDeps,
	type BridgeStartPrerequisites
} from './creation.js';
import { findBridge, saveTenantsAndAllowlist, type BridgeRow } from './store.js';

type TenantsSetting = z.output<typeof tenantsSchema>;
type AllowlistSetting = z.output<typeof allowlistSchema>;

// A change a platform admin asks for: the bridge's tenants, or its allowlist, in the bridge's
// formats.
export type TenantsOrAllowlist =
	| { readonly kind: 'tenants'; readonly tenants: unknown }
	| { readonly kind: 'allowlist'; readonly allowlist: unknown };

// A problem, and where it is in what the admin sent.
export interface ChangeIssue {
	readonly path: string;
	readonly message: string;
}

// The steps of a change, as a failure names the one it stopped at.
export type ChangeStep = 'restart';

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

// Sets a running bridge's tenants or allowlist, then starts its process again with them, after the
// bridge's other work. A change the bridge would refuse, or an allowlist account outside the
// organization's server, leaves the bridge as it is: nothing is saved and its process runs on, as
// it does when what its start needs fails before the change is saved. A change that changes
// nothing of a running bridge starts nothing again.
export function changeTenantsOrAllowlist(
	deps: BridgeRunnerDeps,
	bridgeId: string,
	change: TenantsOrAllowlist
): Promise<ChangeResult> {
	return deps.locks.run(bridgeId, async () => {
		const bridge = await findBridge(deps.database, bridgeId);
		if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
		if (bridge.state !== 'running') return { kind: 'not running', bridge };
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
		const reason = await restart(deps, saved, prerequisites);
		if (reason !== null) {
			deps.logger.warn({ ...ids, reason }, 'bridge restart failed');
			return { kind: 'failed', bridge: saved, before: bridge, step: 'restart', reason };
		}
		deps.logger.info(ids, 'bridge restarted with its new settings');
		return { kind: 'changed', bridge: saved, before: bridge };
	});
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

function checkChange(
	current: { readonly tenants: TenantsSetting; readonly allowlist: AllowlistSetting },
	change: TenantsOrAllowlist,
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
// a tenant goes, as the bridge takes no entry without one.
function computeAllowlistAfter(
	allowlist: AllowlistSetting,
	before: TenantsSetting,
	after: TenantsSetting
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
