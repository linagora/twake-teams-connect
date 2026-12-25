import { and, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import type { Tenant } from '../../config.js';
import { hashToken } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { INVITATION_SETTINGS } from '../../product/graph/protocol.js';
import { listAssignedPeople, listChangesWaiting, type WaitingChange } from './changes.js';
import { makeLiveBridgeCondition } from '../bridges/store.js';
import { normalizeTenants } from '../bridges/tenants.js';
import {
	CONNECTION_ROLES,
	LEFT_REASONS,
	SETUP_STEPS,
	tenantSetups,
	type SetupStep,
	type TenantSetupState
} from '../schema.js';

// How a tenant was set up, in the words the APIs give: by a session of the platform, `done`, `waiting`
// where a session left it done and changes wait for an update session, or `incomplete`, or by hand,
// which is every tenant that no session set up, and which shows no changes waiting: it has no record
// of what was done in it, so that every person of the allowlist would read as waiting, which an update
// session does not ask to be.
export type TenantSetupWord = TenantSetupState | 'waiting' | 'byHand';

export interface TenantSetup {
	readonly state: TenantSetupState;
	// The step that failed, where one did: an `incomplete` setup that none failed was cut short.
	readonly failedStep: SetupStep | null;
}

export async function saveTenantSetup(
	database: DatabaseHandle,
	tenant: { readonly bridgeId: string; readonly tenantId: string },
	setup: TenantSetup
): Promise<void> {
	await database.db
		.insert(tenantSetups)
		.values({ ...tenant, ...setup })
		.onConflictDoUpdate({
			target: [tenantSetups.bridgeId, tenantSetups.tenantId],
			set: { ...setup, updatedAt: new Date() }
		});
}

// A tenant connected by hand has none: a record of an earlier connection of the same tenant would
// say a session set it up.
export async function deleteTenantSetup(
	database: DatabaseHandle,
	tenant: { readonly bridgeId: string; readonly tenantId: string }
): Promise<void> {
	await database.db
		.delete(tenantSetups)
		.where(
			and(eq(tenantSetups.bridgeId, tenant.bridgeId), eq(tenantSetups.tenantId, tenant.tenantId))
		);
}

// The setups of a bridge's tenants, by the tenant's id in lowercase.
export async function readTenantSetups(
	database: DatabaseHandle,
	bridgeId: string
): Promise<ReadonlyMap<string, TenantSetup>> {
	const rows = await database.db
		.select()
		.from(tenantSetups)
		.where(eq(tenantSetups.bridgeId, bridgeId));
	return new Map(
		rows.map(({ tenantId, state, failedStep }) => [tenantId.toLowerCase(), { state, failedStep }])
	);
}

export function describeSetup(setup: TenantSetup | undefined): TenantSetupWord {
	return setup === undefined ? 'byHand' : setup.state;
}

export interface SetUpTenant extends Tenant {
	readonly setup: TenantSetupWord;
	// The changes that wait for an update session, for a tenant whose setup is `waiting`.
	readonly changes?: readonly WaitingChange[];
}

export interface SetUpTenants {
	readonly home?: SetUpTenant;
	readonly partners: readonly SetUpTenant[];
}

export async function describeSetUpTenants(
	database: DatabaseHandle,
	bridge: { readonly id: string; readonly tenants: unknown; readonly allowlist: unknown }
): Promise<SetUpTenants> {
	const setups = await readTenantSetups(database, bridge.id);
	// What the setups recorded assigned is read only where a tenant's session ended done, which is where
	// changes can wait.
	const assigned = [...setups.values()].some(({ state }) => state === 'done')
		? await listAssignedPeople(database, bridge.id)
		: new Set<string>();
	const setUp = (tenant: Tenant): SetUpTenant => {
		const setup = setups.get(tenant.id.toLowerCase());
		const changes = setup?.state === 'done' ? listChangesWaiting(bridge, tenant.id, assigned) : [];
		return changes.length > 0
			? { ...tenant, setup: 'waiting', changes }
			: { ...tenant, setup: describeSetup(setup) };
	};
	const { home, partners } = normalizeTenants(bridge.tenants);
	return {
		...(home === undefined || home === null ? {} : { home: setUp(home) }),
		partners: partners.map(setUp)
	};
}

// The tenants as a bridge's row holds them, each with how it was set up, for the admin API, which
// tells a row as it is: a key that the row does not hold stays out, a deleted bridge's among them.
export async function describeHeldTenants(
	database: DatabaseHandle,
	bridge: { readonly id: string; readonly tenants: unknown; readonly allowlist: unknown }
): Promise<Readonly<Record<string, unknown>>> {
	const held: Record<string, unknown> =
		typeof bridge.tenants === 'object' && bridge.tenants !== null ? { ...bridge.tenants } : {};
	const { home, partners } = await describeSetUpTenants(database, bridge);
	if (home !== undefined) held.home = home;
	if ('partners' in held) held.partners = partners;
	return held;
}

// A person of the allowlist whom the session left without an account assigned, by their Matrix
// account: the page tells their address from the allowlist, where they still are.
const leftPersonSchema = z.object({
	matrixUserId: z.string().min(1),
	reason: z.enum(LEFT_REASONS)
});
export type LeftPerson = z.infer<typeof leftPersonSchema>;

// Why an invitation was refused, where one was: the setting of the tenant that Microsoft's answer
// pointed to, or none that it could tell. A lookup that Microsoft refused is no refusal of an invitation.
export const INVITATION_REFUSALS = [...INVITATION_SETTINGS, 'other'] as const;
export type InvitationRefusal = (typeof INVITATION_REFUSALS)[number];

// What the page that follows a session shows of it, which the session keeps up to date as it runs:
// what the page says of the tenant, the steps of this session and where each stands, the people it
// left, and whether the platform stopped before it ended.
const progressSchema = z.object({
	organization: z.string(),
	role: z.enum(CONNECTION_ROLES),
	tenantName: z.string(),
	bridgeProgress: z.enum(['starting', 'restarting', 'waiting']),
	plan: z.array(z.enum(SETUP_STEPS)),
	done: z.array(z.enum(SETUP_STEPS)),
	// The steps left, in the order they were left, each with why in the English words of the trace.
	left: z.array(z.object({ step: z.enum(SETUP_STEPS), reason: z.string() })),
	running: z.enum(SETUP_STEPS).nullable(),
	// How many people of the allowlist have an entry that names the tenant, how many guest accounts
	// the session invited, and how many of their accounts are assigned.
	named: z.number().int().nonnegative(),
	// A session of the platform from before the invitations kept none.
	invited: z.number().int().nonnegative().default(0),
	assigned: z.number().int().nonnegative(),
	people: z.array(leftPersonSchema),
	// Where the invitations stopped at a refusal of an invitation: why, for the page.
	refusal: z.enum(INVITATION_REFUSALS).nullable().default(null),
	interrupted: z.boolean(),
	// Where the organization removed its bridge before the setup ended, so that the setup stopped.
	removed: z.boolean().default(false)
});
export type SetupProgress = z.infer<typeof progressSchema>;

// The step that a stop interrupted, or that an error that nobody expected broke: the one that was
// running, else the first of the plan that is neither done nor left, which a stop between two steps
// finds next, and the last of the plan when none is left to make.
export function findStopStep(progress: {
	readonly plan: readonly SetupStep[];
	readonly done: readonly SetupStep[];
	readonly left: readonly { readonly step: SetupStep; readonly reason: string }[];
	readonly running: SetupStep | null;
}): SetupStep {
	if (progress.running !== null) return progress.running;
	const next = progress.plan.find(
		(step) => !progress.done.includes(step) && !progress.left.some((left) => left.step === step)
	);
	return next ?? progress.plan.at(-1) ?? 'application';
}

export interface SetupTarget {
	readonly bridgeId: string;
	readonly tenantId: string;
}

// Starts the record of a session that the platform follows: `incomplete` from the start, so that a
// session that the platform does not survive leaves the tenant so, with the page that shows it, which
// only the browser that holds the key reads. A session of the same tenant that came before is replaced.
export async function startTenantSetup(
	database: DatabaseHandle,
	target: SetupTarget,
	run: {
		readonly connectionId: string;
		readonly pageToken: string;
		readonly browserCookie: string;
		readonly browserHash: string;
		readonly progress: SetupProgress;
	}
): Promise<void> {
	const values = {
		state: 'incomplete' as const,
		failedStep: null,
		connectionId: run.connectionId,
		pageHash: hashToken(run.pageToken),
		browserCookie: run.browserCookie,
		browserHash: run.browserHash,
		progress: run.progress,
		startedAt: new Date(),
		endedAt: null
	};
	await database.db
		.insert(tenantSetups)
		.values({ ...target, ...values })
		.onConflictDoUpdate({
			target: [tenantSetups.bridgeId, tenantSetups.tenantId],
			set: { ...values, updatedAt: new Date() }
		});
}

// The progress as a statement writes it: where the bridge is being deleted, or is, the people that the
// page names are not kept in it, so that a write that comes after the deletion, which erased them, puts
// none back. The statement decides, not a read before it.
function makeProgressValue(bridgeId: string, progress: SetupProgress): SQL {
	const json = JSON.stringify(progress);
	return sql`case when ${makeLiveBridgeCondition(bridgeId)} then ${json}::jsonb else jsonb_set(${json}::jsonb, '{people}', '[]'::jsonb) end`;
}

export async function saveSetupProgress(
	database: DatabaseHandle,
	target: SetupTarget,
	progress: SetupProgress
): Promise<void> {
	await database.db
		.update(tenantSetups)
		.set({ progress: makeProgressValue(target.bridgeId, progress), updatedAt: new Date() })
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
}

// Ends the record of a session: `done`, or `incomplete` with the first step it left.
export async function endTenantSetup(
	database: DatabaseHandle,
	target: SetupTarget,
	ended: {
		readonly state: TenantSetupState;
		readonly failedStep: SetupStep | null;
		readonly progress: SetupProgress;
	}
): Promise<void> {
	await database.db
		.update(tenantSetups)
		.set({
			state: ended.state,
			failedStep: ended.failedStep,
			progress: makeProgressValue(target.bridgeId, ended.progress),
			endedAt: new Date(),
			updatedAt: new Date()
		})
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
}

// A session as its page reads it, found by the hash of the page's address.
export interface SetupPageRow extends SetupTarget {
	readonly state: TenantSetupState;
	readonly failedStep: SetupStep | null;
	readonly browserCookie: string;
	readonly browserHash: string;
	readonly progress: SetupProgress;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

export async function findSetupByPage(
	database: DatabaseHandle,
	pageToken: string
): Promise<SetupPageRow | null> {
	const [found] = await database.db
		.select()
		.from(tenantSetups)
		.where(eq(tenantSetups.pageHash, hashToken(pageToken)));
	if (
		found === undefined ||
		found.browserCookie === null ||
		found.browserHash === null ||
		found.startedAt === null ||
		found.progress === null
	) {
		return null;
	}
	return {
		bridgeId: found.bridgeId,
		tenantId: found.tenantId,
		state: found.state,
		failedStep: found.failedStep,
		browserCookie: found.browserCookie,
		browserHash: found.browserHash,
		progress: progressSchema.parse(found.progress),
		startedAt: found.startedAt,
		endedAt: found.endedAt
	};
}

// A session that the platform did not survive, which its next start ends: still `incomplete`, with the
// steps that were done, the page saying that the platform stopped.
export interface InterruptedSetup extends SetupTarget {
	readonly connectionId: string | null;
	readonly progress: SetupProgress;
}

export async function interruptRunningSetups(
	database: DatabaseHandle
): Promise<InterruptedSetup[]> {
	return database.db.transaction(async (tx) => {
		const running = await tx
			.select()
			.from(tenantSetups)
			.where(and(isNull(tenantSetups.endedAt), isNotNull(tenantSetups.startedAt)));
		const interrupted: InterruptedSetup[] = [];
		for (const row of running) {
			const parsed = progressSchema.safeParse(row.progress);
			if (!parsed.success) continue;
			const stopped = findStopStep(parsed.data);
			const progress = {
				...parsed.data,
				running: null,
				interrupted: true,
				left: parsed.data.left.some(({ step }) => step === stopped)
					? parsed.data.left
					: [...parsed.data.left, { step: stopped, reason: 'platform stopped' }]
			};
			await tx
				.update(tenantSetups)
				.set({
					progress,
					failedStep: progress.left[0]?.step ?? null,
					endedAt: new Date(),
					updatedAt: new Date()
				})
				.where(
					and(eq(tenantSetups.bridgeId, row.bridgeId), eq(tenantSetups.tenantId, row.tenantId))
				);
			interrupted.push({
				bridgeId: row.bridgeId,
				tenantId: row.tenantId,
				connectionId: row.connectionId,
				progress
			});
		}
		return interrupted;
	});
}
