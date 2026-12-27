import { and, eq, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import type { Tenant } from '../../config.js';
import { hashToken } from '../../infra/crypto.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { INVITATION_SETTINGS } from '../../product/graph/protocol.js';
import { listChangesWaiting, listRecordedAccounts, type WaitingChange } from './changes.js';
import { SETUP_PAGE_LIFETIME_MS } from './legs.js';
import { readConsentWords, type OptionalConsent } from './optional-consents.js';
import { findRolesToMend, type EntraRole } from './roles.js';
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

// Records, as a session joins the tenant to the bridge, that the tenant is still to set up: `incomplete`,
// with no step and no page, until the session's own record takes its place (`startTenantSetup`). It is
// saved with the tenant, so that a bridge that starts in between prepares the tenant's people, and a
// platform that stops in between leaves a tenant that an update URL finishes. What an earlier session
// recorded of the same tenant goes, but for the optional permissions, as when a session starts.
export async function saveSetupToCome(
	tx: DatabaseTransaction,
	target: SetupTarget,
	connectionId: string
): Promise<void> {
	const values = {
		state: 'incomplete' as const,
		failedStep: null,
		connectionId,
		pageHash: null,
		browserCookie: null,
		browserHash: null,
		progress: null,
		startedAt: null,
		endedAt: null
	};
	await tx
		.insert(tenantSetups)
		.values({ ...target, ...values })
		.onConflictDoUpdate({
			target: [tenantSetups.bridgeId, tenantSetups.tenantId],
			set: { ...values, updatedAt: new Date() }
		});
}

// A tenant connected by hand has none: a record of an earlier connection of the same tenant would
// say a session set it up.
export async function deleteTenantSetup(
	tx: DatabaseTransaction,
	target: SetupTarget
): Promise<void> {
	await tx
		.delete(tenantSetups)
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
}

// A step that the last session left, with the Entra roles that would have let the account make it: none
// where no role mends it.
export interface StepLeft {
	readonly step: SetupStep;
	readonly roles: readonly EntraRole[];
}

// A tenant's setup as it is read, with the steps that its last session left.
export interface ReadTenantSetup extends TenantSetup {
	readonly left: readonly StepLeft[];
	// The optional permissions that the grant held when the last session that read it did.
	readonly optionalConsents: readonly OptionalConsent[];
}

// The steps that a session left, from its progress, with the roles that each reason says: a record that
// kept no progress, from before the platform followed the sessions, has the step that failed alone, with
// no reason to say what mends it.
function readStepsLeft(progress: unknown, failedStep: SetupStep | null): readonly StepLeft[] {
	const parsed = progressSchema.safeParse(progress);
	if (parsed.success) {
		return parsed.data.left.map(({ step, reason }) => ({
			step,
			roles: findRolesToMend(step, reason)
		}));
	}
	return failedStep === null ? [] : [{ step: failedStep, roles: [] }];
}

// The setups of a bridge's tenants, by the tenant's id in lowercase.
export async function readTenantSetups(
	database: DatabaseHandle,
	bridgeId: string
): Promise<ReadonlyMap<string, ReadTenantSetup>> {
	const rows = await database.db
		.select()
		.from(tenantSetups)
		.where(eq(tenantSetups.bridgeId, bridgeId));
	return new Map(
		rows.map(({ tenantId, state, failedStep, progress, optionalConsents }) => [
			tenantId.toLowerCase(),
			{
				state,
				failedStep,
				left: readStepsLeft(progress, failedStep),
				optionalConsents: readConsentWords(optionalConsents)
			}
		])
	);
}

export function describeSetup(setup: TenantSetup | undefined): TenantSetupWord {
	return setup === undefined ? 'byHand' : setup.state;
}

export interface SetUpTenant extends Tenant {
	readonly setup: TenantSetupWord;
	// The changes that wait for an update session, for a tenant whose setup is `waiting`.
	readonly changes?: readonly WaitingChange[];
	// The steps that the last session left, each with the Entra roles that would have let the account make
	// it, for a tenant whose setup is `incomplete`.
	readonly stepsLeft?: readonly StepLeft[];
	// The optional permissions that the LINAGORA app's grant held when the last session that read it did,
	// for a tenant that a session set up: none is told for a tenant set up by hand, whose grant the platform
	// never read. One tenant admin's consent serves every organization of the platform, so that another
	// organization's session may have given more than this record says.
	readonly optionalConsents?: readonly OptionalConsent[];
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
	// What the setups recorded is read only where a tenant's session ended done, which is where changes can
	// wait.
	const accounts = [...setups.values()].some(({ state }) => state === 'done')
		? await listRecordedAccounts(database, bridge.id)
		: [];
	const setUp = (tenant: Tenant): SetUpTenant => {
		const setup = setups.get(tenant.id.toLowerCase());
		const changes = setup?.state === 'done' ? listChangesWaiting(bridge, tenant.id, accounts) : [];
		const consents = setup === undefined ? {} : { optionalConsents: setup.optionalConsents };
		if (changes.length > 0) return { ...tenant, setup: 'waiting', changes, ...consents };
		return setup?.state === 'incomplete'
			? { ...tenant, setup: 'incomplete', stepsLeft: setup.left, ...consents }
			: { ...tenant, setup: describeSetup(setup), ...consents };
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

// A session that connects the tenant, through a connection URL, or one that applies the changes waiting
// in a tenant that is connected already, through an update URL.
export const SETUP_KINDS = ['connect', 'update'] as const;
export type SetupKind = (typeof SETUP_KINDS)[number];

// A step that a session left, with why in the English words of the trace.
const stepLeftSchema = z.object({ step: z.enum(SETUP_STEPS), reason: z.string() });

// What the page that follows a session shows of it, which the session keeps up to date as it runs:
// what the page says of the tenant, the steps of this session and where each stands, the people it
// left, and whether the platform stopped before it ended.
const progressSchema = z.object({
	organization: z.string(),
	role: z.enum(CONNECTION_ROLES),
	tenantName: z.string(),
	// A session of the platform from before the update URLs connected every tenant it set up.
	kind: z.enum(SETUP_KINDS).default('connect'),
	// What the bridge does next with the tenant that joined it, which an update session has none to say:
	// its tenant is the bridge's already.
	bridgeProgress: z.enum(['starting', 'restarting', 'waiting']).nullable(),
	plan: z.array(z.enum(SETUP_STEPS)),
	done: z.array(z.enum(SETUP_STEPS)),
	// The steps left, in the order they were left.
	left: z.array(stepLeftSchema),
	// The steps that the session before an update session left, as that session's plan read them: the page
	// says where it left one again for the same reason, which its list of steps alone would not show. A
	// session of the platform from before that sentence kept none.
	leftBefore: z.array(stepLeftSchema).default([]),
	running: z.enum(SETUP_STEPS).nullable(),
	// How many people of the allowlist have an entry that names the tenant, how many guest accounts
	// the session invited, and how many of their accounts are assigned.
	named: z.number().int().nonnegative(),
	// A session of the platform from before the invitations kept none.
	invited: z.number().int().nonnegative().default(0),
	assigned: z.number().int().nonnegative(),
	// How many assignments the session removed, for the people who left, and how many accounts of people
	// who left it kept assigned for now: where another organization's allowlist still names the account,
	// or where the person's account at their new address is not assigned yet. A session of the platform
	// from before the departures kept none.
	unassigned: z.number().int().nonnegative().default(0),
	kept: z.number().int().nonnegative().default(0),
	// How many guest accounts the session deleted, which its tenant admin ticked the deletion of, and how many
	// of those it listed stay.
	deleted: z.number().int().nonnegative().default(0),
	guestsKept: z.number().int().nonnegative().default(0),
	// The Matrix account of the person of each account that the session deleted, for the trace, which a
	// session that a stop of the platform interrupted writes from here. Erased with the people that the page
	// names, where the organization's bridge is deleted.
	deletedPeople: z.array(z.string()).default([]),
	people: z.array(leftPersonSchema),
	// Where the invitations stopped at a refusal of an invitation: why, for the page.
	refusal: z.enum(INVITATION_REFUSALS).nullable().default(null),
	interrupted: z.boolean(),
	// Where the organization removed its bridge before the setup ended, so that the setup stopped.
	removed: z.boolean().default(false),
	// The update URL that the page of an incomplete setup gives, by its token sealed, since the page shows
	// it again whenever it is read, and the day it expires. None while the setup runs and where it ended
	// done.
	finishUrl: z
		.object({ ciphertext: z.string(), keyId: z.string(), expiresAt: z.string() })
		.nullable()
		.default(null)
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

// How long a session may run: the time that its page may be read, which the page stops at. A record
// with no end past it is one whose turn could not write its end, or whose progress cannot be read, which
// the platform's next start ends by hand: it holds no tenant, so that no update URL of the tenant waits
// on it for good.
export const RUNNING_LIMIT_MS = SETUP_PAGE_LIFETIME_MS;

// Starts the record of a session that the platform follows: `incomplete` from the start, so that a
// session that the platform does not survive leaves the tenant so, with the page that shows it, which
// only the browser that holds the key reads. A session of the same tenant that came before is replaced,
// unless the session asked that none runs: an update session of a tenant that a session is setting up
// already takes nothing, and the answer says so, false, in the statement that decides it, so that two
// sessions that start together do not both run.
export async function startTenantSetup(
	database: DatabaseHandle,
	target: SetupTarget,
	run: {
		readonly connectionId: string;
		readonly pageToken: string;
		readonly browserCookie: string;
		readonly browserHash: string;
		readonly progress: SetupProgress;
	},
	options: { readonly unlessRunning?: boolean } = {}
): Promise<boolean> {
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
	const started = await database.db
		.insert(tenantSetups)
		.values({ ...target, ...values })
		.onConflictDoUpdate({
			target: [tenantSetups.bridgeId, tenantSetups.tenantId],
			set: { ...values, updatedAt: new Date() },
			// A record that has no start, which the save of a tenant left for a session that never followed, or
			// a session from before the platform followed them, one that ended, and one that started longer ago
			// than a session runs, are not running.
			...(options.unlessRunning === true
				? {
						setWhere: or(
							isNull(tenantSetups.startedAt),
							isNotNull(tenantSetups.endedAt),
							lt(tenantSetups.startedAt, new Date(Date.now() - RUNNING_LIMIT_MS))
						)
					}
				: {})
		})
		.returning({ bridgeId: tenantSetups.bridgeId });
	return started.length > 0;
}

// A session that runs in a tenant, as another session that meets it reads it: whether its cleanup is
// done already, which deletes the onboarding app that it works through.
export interface RunningSetup {
	readonly isCleanupSettled: boolean;
}

// The session of the bridge that runs in the tenant: none where the tenant has no record, where its
// record ended or started longer ago than a session runs, or where its progress cannot be read.
export async function findRunningSetup(
	database: DatabaseHandle,
	target: SetupTarget
): Promise<RunningSetup | null> {
	const [found] = await database.db
		.select()
		.from(tenantSetups)
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
	if (found === undefined || found.startedAt === null || found.endedAt !== null) return null;
	if (Date.now() - found.startedAt.getTime() > RUNNING_LIMIT_MS) return null;
	const progress = progressSchema.safeParse(found.progress);
	if (!progress.success) return null;
	const { done, left } = progress.data;
	return {
		isCleanupSettled: done.includes('cleanup') || left.some(({ step }) => step === 'cleanup')
	};
}

// What the setups last recorded of a tenant, as an update session reads it to know what is left to
// ask for: how the last session ended, and the steps it did, which an old record, from before the
// platform followed the sessions, does not hold.
export interface SetupRecord {
	readonly state: TenantSetupState;
	readonly failedStep: SetupStep | null;
	readonly done: readonly SetupStep[] | null;
	// The steps it left, none where the record does not hold them.
	readonly left: SetupProgress['left'];
	// The optional permissions that the grant held when the last session that read it did.
	readonly optionalConsents: readonly OptionalConsent[];
}

export async function findSetupRecord(
	database: DatabaseHandle,
	target: SetupTarget
): Promise<SetupRecord | null> {
	const [found] = await database.db
		.select()
		.from(tenantSetups)
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
	if (found === undefined) return null;
	const progress = progressSchema.safeParse(found.progress);
	return {
		state: found.state,
		failedStep: found.failedStep,
		done: progress.success ? progress.data.done : null,
		left: progress.success ? progress.data.left : [],
		optionalConsents: readConsentWords(found.optionalConsents)
	};
}

// What the LINAGORA app's grant held when a session read it, which the session just did: the words of the
// optional permissions, whatever put them there, a tick of this session, of an earlier one, of another
// organization's, or the tenant admin's own hand. The record changes only here, so that a session that
// could not read the grant leaves it as it was.
export async function saveOptionalConsents(
	database: DatabaseHandle,
	target: SetupTarget,
	consents: readonly OptionalConsent[]
): Promise<void> {
	await database.db
		.update(tenantSetups)
		.set({ optionalConsents: [...consents], updatedAt: new Date() })
		.where(
			and(eq(tenantSetups.bridgeId, target.bridgeId), eq(tenantSetups.tenantId, target.tenantId))
		);
}

// The progress as a statement writes it: where the bridge is being deleted, or is, the people that the
// page names, and those whose accounts the session deleted, are not kept in it, so that a write that comes
// after the deletion, which erased them, puts none back. The statement decides, not a read before it.
function makeProgressValue(bridgeId: string, progress: SetupProgress): SQL {
	const json = JSON.stringify(progress);
	return sql`case when ${makeLiveBridgeCondition(bridgeId)} then ${json}::jsonb else jsonb_set(jsonb_set(${json}::jsonb, '{people}', '[]'::jsonb), '{deletedPeople}', '[]'::jsonb) end`;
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
	// The optional permissions that the grant held when the last session that read it did.
	readonly optionalConsents: readonly OptionalConsent[];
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
		endedAt: found.endedAt,
		optionalConsents: readConsentWords(found.optionalConsents)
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
