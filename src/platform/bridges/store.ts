import { randomBytes } from 'node:crypto';
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	notInArray,
	or,
	sql,
	type SQL
} from 'drizzle-orm';

import type { Language } from '../../i18n/languages.js';
import type { Sealed } from '../../infra/crypto.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import {
	bridges,
	connections,
	tenantAccounts,
	tenantSetups,
	WAITING_FOR_HOME_TENANT,
	type BridgeState
} from '../schema.js';
import { makeAuthorColumns, readAuthor, type TraceAuthor } from '../trace/store.js';

export type BridgeRow = typeof bridges.$inferSelect;

type AskedByColumns = Pick<
	BridgeRow,
	'askedByKind' | 'askedByApplication' | 'askedByRole' | 'askedBySubject' | 'askedByEmail'
>;

// How the row keeps the author who asked for the work that goes on, as the trace keeps an author:
// none when nobody has, once the work ended or stopped at a step.
function makeAskedByColumns(author: TraceAuthor | null): AskedByColumns {
	if (author === null) {
		return {
			askedByKind: null,
			askedByApplication: null,
			askedByRole: null,
			askedBySubject: null,
			askedByEmail: null
		};
	}
	const columns = makeAuthorColumns(author);
	return {
		askedByKind: columns.authorKind,
		askedByApplication: columns.authorApplication,
		askedByRole: columns.authorRole,
		askedBySubject: columns.authorSubject,
		askedByEmail: columns.authorEmail
	};
}

const NO_ASKED_BY = makeAskedByColumns(null);

// The step a bridge's work stopped at, and why, which a bridge whose work goes on, or ended, has none
// of.
const NO_FAILURE = { failedStep: null, failedReason: null } as const;

// The author who asked for the creation or the deletion that goes on with the bridge, or null for a
// bridge that has none going on, and for work that a platform which did not keep who asked left
// going on.
export function readAskedBy(row: BridgeRow): TraceAuthor | null {
	if (row.askedByKind === null) return null;
	return readAuthor({
		authorKind: row.askedByKind,
		authorApplication: row.askedByApplication,
		authorRole: row.askedByRole,
		authorSubject: row.askedBySubject,
		authorEmail: row.askedByEmail
	});
}

// What a platform admin asks of a bridge: the organization's Twake Chat, and its tenants in the
// bridge's format. A request that names no language leaves the bridge's as it is: French for a new
// bridge, and the one a creation asked again for a bridge still `creating` already holds.
export interface BridgeRequest {
	readonly organizationId: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	// Whether that address is the pattern's, which the platform works out as it saves the request:
	// the platform admin never says it. Null while no pattern is set.
	readonly homeserverUrlFollowsPattern: boolean | null;
	readonly twakeChatUrl: string;
	readonly language?: Language;
	readonly tenants: unknown;
}

// A bridge's id names its database, its role, its Secrets and its paths: 48 random bits in hex.
export function makeBridgeId(): string {
	return randomBytes(6).toString('hex');
}

export function isBridgeId(text: string): boolean {
	return /^[0-9a-f]{12}$/.test(text);
}

// Saves a new bridge, `creating`, or nothing when its organization has a bridge already. Its
// creation is asked by `author`, whom a platform that starts before it ends records it under.
export async function saveBridge(
	database: DatabaseHandle,
	id: string,
	request: BridgeRequest,
	sealedSecrets: Sealed,
	author: TraceAuthor
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.insert(bridges)
		.values({
			id,
			...request,
			allowlist: [],
			secrets: sealedSecrets.ciphertext,
			secretsKeyId: sealedSecrets.keyId,
			...makeAskedByColumns(author)
		})
		.onConflictDoNothing()
		.returning();
	return saved ?? null;
}

// A creation run again takes the request it is given, as one that mends a mistyped address, and is
// a new attempt, by the one who asks again: the step that the one before stopped at, and why, are
// told no more, so that a bridge that is `creating` with no failed step is one whose steps go on.
// A bridge that is no longer `creating`, since a deletion marked it meanwhile, keeps its request and
// gives null.
export async function saveBridgeRequest(
	database: DatabaseHandle,
	id: string,
	request: BridgeRequest,
	author: TraceAuthor
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({
			...request,
			...NO_FAILURE,
			...makeAskedByColumns(author),
			updatedAt: new Date()
		})
		.where(and(eq(bridges.id, id), eq(bridges.state, 'creating')))
		.returning();
	return saved ?? null;
}

// The organization's bridge that is not deleted, if any.
export async function findOrganizationBridge(
	database: DatabaseHandle,
	organizationId: string
): Promise<BridgeRow | null> {
	const [found] = await database.db
		.select()
		.from(bridges)
		.where(and(eq(bridges.organizationId, organizationId), ne(bridges.state, 'deleted')));
	return found ?? null;
}

export async function findBridge(database: DatabaseHandle, id: string): Promise<BridgeRow | null> {
	const [found] = await database.db.select().from(bridges).where(eq(bridges.id, id));
	return found ?? null;
}

// The state of a bridge, a light read for what asks it often, or null for a bridge that is not there.
export async function findBridgeState(
	database: DatabaseHandle,
	id: string
): Promise<BridgeState | null> {
	const [found] = await database.db
		.select({ state: bridges.state })
		.from(bridges)
		.where(eq(bridges.id, id));
	return found?.state ?? null;
}

// Whether a bridge is being deleted, or is: what is kept about its people goes with its allowlist.
export function isBridgeGoing(state: BridgeState | null): boolean {
	return state === null || state === 'deleting' || state === 'deleted';
}

// The condition that a statement puts on the bridge's state, for a write about its tenants' people, so
// that one that comes after the deletion starts keeps nothing: the statement decides, where a read
// before it would not, and the share lock on the bridge's row makes the deletion's update, which takes
// the row, wait for a statement that already holds it, whose rows the deletion then erases.
export function makeLiveBridgeCondition(bridgeId: string): SQL {
	return sql`exists (select 1 from ${bridges} where ${bridges.id} = ${bridgeId} and ${bridges.state} not in ('deleting', 'deleted') for share)`;
}

export async function listBridges(database: DatabaseHandle): Promise<BridgeRow[]> {
	return database.db.select().from(bridges).orderBy(asc(bridges.createdAt));
}

export async function listBridgesIn(
	database: DatabaseHandle,
	state: BridgeState
): Promise<BridgeRow[]> {
	return database.db.select().from(bridges).where(eq(bridges.state, state));
}

// The bridges whose secrets another key than this one sealed. A deleted bridge has none left.
export async function listBridgesSealedOtherwise(
	database: DatabaseHandle,
	keyId: string
): Promise<BridgeRow[]> {
	return database.db
		.select()
		.from(bridges)
		.where(and(ne(bridges.secretsKeyId, keyId), ne(bridges.state, 'deleted')));
}

// Puts the bridge's secrets, sealed again, in the place of those it has.
export async function saveSealedSecrets(
	database: DatabaseHandle,
	id: string,
	sealed: Sealed
): Promise<void> {
	await database.db
		.update(bridges)
		.set({ secrets: sealed.ciphertext, secretsKeyId: sealed.keyId })
		.where(eq(bridges.id, id));
}

// The bridges whose homeserver address is the environment's pattern's, or may be: those that follow
// it, and those made before the platform kept whether they do. A deleted bridge, with no process to
// start, is none of them.
export async function listBridgesToFollowPattern(database: DatabaseHandle): Promise<BridgeRow[]> {
	return database.db
		.select()
		.from(bridges)
		.where(
			and(
				or(
					eq(bridges.homeserverUrlFollowsPattern, true),
					isNull(bridges.homeserverUrlFollowsPattern)
				),
				ne(bridges.state, 'deleted')
			)
		);
}

// Saves that a bridge made before the platform kept whether it follows the pattern does.
export async function saveFollowsPattern(database: DatabaseHandle, id: string): Promise<void> {
	await database.db
		.update(bridges)
		.set({ homeserverUrlFollowsPattern: true, updatedAt: new Date() })
		.where(and(eq(bridges.id, id), isNull(bridges.homeserverUrlFollowsPattern)));
}

// Saves the address that the pattern now gives a bridge, which its next start reaches its
// homeserver at.
export async function saveHomeserverUrl(
	database: DatabaseHandle,
	id: string,
	homeserverUrl: string
): Promise<void> {
	await database.db
		.update(bridges)
		.set({ homeserverUrl, updatedAt: new Date() })
		.where(and(eq(bridges.id, id), ne(bridges.state, 'deleted')));
}

// What a platform admin chooses for a bridge's homeserver address: the address, and whether the
// bridge follows the pattern from then on.
export interface ChosenHomeserverUrl {
	readonly homeserverUrl: string;
	readonly followsPattern: boolean;
}

// Saves the address a platform admin chose for a running bridge, or one that waits for its home
// tenant, or nothing when the bridge is neither any longer.
export async function saveChosenHomeserverUrl(
	database: DatabaseHandle,
	id: string,
	{ homeserverUrl, followsPattern }: ChosenHomeserverUrl
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({ homeserverUrl, homeserverUrlFollowsPattern: followsPattern, updatedAt: new Date() })
		.where(and(eq(bridges.id, id), inArray(bridges.state, ['running', WAITING_FOR_HOME_TENANT])))
		.returning();
	return saved ?? null;
}

// Saves whether the control plane may hold the bridge's registrations, and nothing else of the
// bridge: the state its steps end in is theirs to save, and a run saves this one around a call.
export async function saveMayBeRegistered(
	database: DatabaseHandle,
	id: string,
	mayBeRegistered: boolean
): Promise<void> {
	await database.db.update(bridges).set({ mayBeRegistered }).where(eq(bridges.id, id));
}

// A step that failed, and why, in the platform's own words.
export interface StepFailure {
	readonly step: string;
	readonly reason: string;
}

// Saves where the steps of a creation, or of a change of a waiting bridge's tenants, ended: the
// state they leave the bridge in, and the step they failed at with why, or neither. Nothing is saved
// for a bridge that a deletion marked `deleting` meanwhile, which no state saved by steps that began
// before the mark may hide: its deletion follows in the bridge's turn, and the steps have nothing to
// do about that, so that this tells nothing of whether it saved.
export async function saveBridgeStepsEnd(
	database: DatabaseHandle,
	id: string,
	state: BridgeState,
	failure: StepFailure | null
): Promise<void> {
	await database.db
		.update(bridges)
		.set({
			state,
			failedStep: failure?.step ?? null,
			failedReason: failure?.reason ?? null,
			...NO_ASKED_BY,
			updatedAt: new Date()
		})
		.where(and(eq(bridges.id, id), notInArray(bridges.state, ['deleting', 'deleted'])));
}

// What the mark of a deletion finds. A deletion goes on when the bridge is `deleting` with no failed
// step, which the readers take for work that goes on; a deletion that stopped at a step is marked
// again, so that it goes on.
export type DeletionMark =
	| { readonly kind: 'marked'; readonly bridge: BridgeRow }
	| { readonly kind: 'going on'; readonly bridge: BridgeRow }
	| { readonly kind: 'deleted'; readonly bridge: BridgeRow }
	| { readonly kind: 'not found' };

// Marks the bridge `deleting`, with an empty allowlist, which its next start ends every link by,
// and with the step that an earlier deletion stopped at, and why, told no more: in one statement,
// whatever the bridge's work holds, so that a deletion that goes on is not marked again, and two
// asks do not both mark it. The author who asks is kept for a platform that starts before it ends.
export async function saveBridgeDeleting(
	database: DatabaseHandle,
	id: string,
	author: TraceAuthor | null
): Promise<DeletionMark> {
	const [marked] = await database.db
		.update(bridges)
		.set({
			state: 'deleting',
			allowlist: [],
			...NO_FAILURE,
			...makeAskedByColumns(author),
			updatedAt: new Date()
		})
		.where(
			and(
				eq(bridges.id, id),
				ne(bridges.state, 'deleted'),
				or(ne(bridges.state, 'deleting'), isNotNull(bridges.failedStep))
			)
		)
		.returning();
	if (marked !== undefined) return { kind: 'marked', bridge: marked };
	const found = await findBridge(database, id);
	if (found === null) return { kind: 'not found' };
	return { kind: found.state === 'deleted' ? 'deleted' : 'going on', bridge: found };
}

// Saves the step that a deletion stopped at, and why: the bridge stays `deleting`, and nobody has
// asked for work that goes on.
export async function saveBridgeDeletionFailed(
	database: DatabaseHandle,
	id: string,
	failure: StepFailure
): Promise<void> {
	await database.db
		.update(bridges)
		.set({
			failedStep: failure.step,
			failedReason: failure.reason,
			...NO_ASKED_BY,
			updatedAt: new Date()
		})
		.where(and(eq(bridges.id, id), eq(bridges.state, 'deleting')));
}

// Marks the bridge `deleted`, at the deletion's time, and erases its secrets, tenants and
// allowlist: its row stays, for the statements. The people that its tenants' setups kept go with its
// allowlist: the account of each, and those that a setup's page named. So do the people chosen with a
// connection URL that no tenant used.
export async function saveBridgeDeleted(
	database: DatabaseHandle,
	id: string,
	deletedAt: Date
): Promise<BridgeRow | null> {
	return database.db.transaction(async (tx) => {
		const [saved] = await tx
			.update(bridges)
			.set({
				state: 'deleted',
				secrets: '',
				secretsKeyId: '',
				tenants: {},
				allowlist: [],
				...NO_FAILURE,
				...NO_ASKED_BY,
				updatedAt: deletedAt,
				deletedAt
			})
			.where(eq(bridges.id, id))
			.returning();
		await tx.delete(tenantAccounts).where(eq(tenantAccounts.bridgeId, id));
		await tx.update(connections).set({ people: [] }).where(eq(connections.bridgeId, id));
		await tx
			.update(tenantSetups)
			.set({
				progress: sql`jsonb_set(jsonb_set(${tenantSetups.progress}, '{people}', '[]'::jsonb), '{deletedPeople}', '[]'::jsonb)`
			})
			.where(and(eq(tenantSetups.bridgeId, id), isNotNull(tenantSetups.progress)));
		return saved ?? null;
	});
}

// A bridge's tenants and allowlist, in the bridge's formats.
export interface TenantsAndAllowlist {
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// What a change of the tenants or of the allowlist saves of the platform's own, in the transaction that
// saves them, so that a bridge that starts afterwards never reads the one without the other.
export type SaveAlongside = (tx: DatabaseTransaction) => Promise<void>;

// Saves the tenants and allowlist of a bridge that waits for its home tenant, or that is to wait
// for it, and leaves it waiting, with no failed step: the steps that follow set it again if one
// fails. Nothing is saved for a bridge that is neither running nor waiting.
export async function saveBridgeWaiting(
	database: DatabaseHandle,
	id: string,
	{ tenants, allowlist }: TenantsAndAllowlist,
	saveAlongside: SaveAlongside
): Promise<BridgeRow | null> {
	return database.db.transaction(async (tx) => {
		const [saved] = await tx
			.update(bridges)
			.set({
				state: WAITING_FOR_HOME_TENANT,
				tenants,
				allowlist,
				...NO_FAILURE,
				updatedAt: new Date()
			})
			.where(and(eq(bridges.id, id), inArray(bridges.state, ['running', WAITING_FOR_HOME_TENANT])))
			.returning();
		if (saved === undefined) return null;
		await saveAlongside(tx);
		return saved;
	});
}

// Saves the language of a bridge that runs, or waits for its home tenant, or nothing when it is
// neither any longer.
export async function saveLanguage(
	database: DatabaseHandle,
	id: string,
	language: Language
): Promise<BridgeRow | null> {
	return saveSetting(database, id, { language });
}

// The same for whether the bridge sends files as file URLs.
export async function saveFileUrlsEnabled(
	database: DatabaseHandle,
	id: string,
	fileUrlsEnabled: boolean
): Promise<BridgeRow | null> {
	return saveSetting(database, id, { fileUrlsEnabled });
}

async function saveSetting(
	database: DatabaseHandle,
	id: string,
	setting: Partial<Pick<BridgeRow, 'language' | 'fileUrlsEnabled'>>
): Promise<BridgeRow | null> {
	const [saved] = await database.db
		.update(bridges)
		.set({ ...setting, updatedAt: new Date() })
		.where(and(eq(bridges.id, id), inArray(bridges.state, ['running', WAITING_FOR_HOME_TENANT])))
		.returning();
	return saved ?? null;
}

// Saves a running bridge's tenants and allowlist, in the bridge's formats, or nothing when it no
// longer runs.
export async function saveTenantsAndAllowlist(
	database: DatabaseHandle,
	id: string,
	{ tenants, allowlist }: TenantsAndAllowlist,
	saveAlongside: SaveAlongside
): Promise<BridgeRow | null> {
	return database.db.transaction(async (tx) => {
		const [saved] = await tx
			.update(bridges)
			.set({ tenants, allowlist, updatedAt: new Date() })
			.where(and(eq(bridges.id, id), eq(bridges.state, 'running')))
			.returning();
		if (saved === undefined) return null;
		await saveAlongside(tx);
		return saved;
	});
}
