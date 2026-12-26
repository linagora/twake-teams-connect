import { performance } from 'node:perf_hooks';
import { asc, eq, lte, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import { makeFailureIds } from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { makeSpacing, type Spacing } from '../../infra/spacing.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import {
	isSameTeamsUser,
	isSameTenant,
	type AdapterFailure,
	type ChatMember,
	type ResolvedIdentity
} from '../../product/port.js';
import { findLinkInChat, type ChatLinkDeps, type LinkInChat } from '../bridging/chat-link.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { showGhostPhotos } from '../bridging/ghost-photos.js';
import { splitGroupMembers, type LinkRow } from '../bridging/member-links.js';
import { followGroupMembers, type PortalRoomDeps } from '../bridging/portal-room.js';
import {
	computeNextAttempt,
	countRateLimited,
	countRetry,
	makeFailedCall,
	type TemporaryFailure
} from '../bridging/retry.js';
import { doesLinkReach } from '../chat-request/command.js';
import { CHAT_REQUEST_LOCK } from '../chat-request/worker.js';
import type { AccessCache } from '../link/access.js';
import type { Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { findPersonSeenById, resolveAddress } from '../people-seen/people.js';
import { memberChanges, type MemberChangeKind } from './schema.js';

const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// Graph takes 4 additions a minute to a chat, and "a sustained limit of approximately 83 percent of
// the listed value is also evaluated over a longer window" (Microsoft Graph service-specific
// throttling limits, updated 2026-11-19, read 2026-12-24): an addition each 60 / (4 x 0.83)
// seconds, rounded up. A removal has a limit of its own on that page, which a 429 with its wait
// tells the worker of, as for any call.
const ADDITION_SPACING_MS = 18_100;

export interface MemberChangeWorkerDeps extends ChatLinkDeps, PortalRoomDeps {
	readonly stuckAfterMs: number;
	readonly retries: RetrySettings;
	// The tenants' email domains, which tell whether a guest link reaches the address of an addition.
	readonly allowlist: Allowlist;
	readonly onNoticeQueued: () => void;
}

type MemberChange = typeof memberChanges.$inferSelect;

// What a pass shares: the accesses it refreshed, and the spacing of each chat's additions, which
// outlives it.
interface Pass {
	readonly accesses: AccessCache;
	readonly additions: Spacing;
}

type FoundLink = Extract<LinkInChat, { readonly kind: 'found' }>;

// The Teams side of a Matrix user the room holds: the Teams user id the ghost stands for, or the
// links of an internal user, the oldest first.
type MatrixTarget =
	| { readonly kind: 'ghost'; readonly teamsUserId: string }
	| { readonly kind: 'internalUser'; readonly links: readonly [LinkRow, ...LinkRow[]] };

// What a change concerns: a Matrix user the room holds, or the person an `add` names by address
// (#436), whom no Matrix user stands for until the room follows the chat's members.
type Target = MatrixTarget | { readonly kind: 'address'; readonly email: string };

// Why a change was undone: Teams refused it, which the user reads as unsupported, or the bridge
// could not tell, or failed. An addition by address ends so too when no link of the internal user
// reaches the address, or the link that reaches the chat is broken, which are told apart there.
type UndoKind = 'unsupported' | 'failed' | 'unreachable' | 'link_broken';

// How a change ended. done: Teams holds it. undone: the room goes back to the chat's members, with
// the notice that says why. postponed: it may pass later. The link the change went through is known
// once the chat listed its members. answer: for an addition by address, whether its call made the
// person a member of the chat, or the chat listed them already.
type Outcome =
	| {
			readonly kind: 'done';
			readonly reason: string;
			readonly ids: LogIds;
			readonly answer?: 'added' | 'already';
	  }
	| {
			readonly kind: 'undone';
			readonly why: UndoKind;
			readonly reason: string;
			readonly ids: LogIds;
			readonly found: FoundLink | null;
	  }
	| {
			readonly kind: 'postponed';
			readonly cause: TemporaryFailure;
			readonly ids: LogIds;
			readonly found: FoundLink | null;
	  };

const UNDO_NOTICES = {
	addition: {
		unsupported: { kind: 'memberAdditionUnsupported' },
		failed: { kind: 'memberAdditionFailed' }
	},
	removal: {
		unsupported: { kind: 'memberRemovalUnsupported' },
		failed: { kind: 'memberRemovalFailed' }
	}
} as const satisfies Record<MemberChangeKind, Record<'unsupported' | 'failed', Notice>>;

// What an invite or a removal that ended undone says: only a refusal is told apart from a failure.
function toRoomUndo(why: UndoKind): 'unsupported' | 'failed' {
	return why === 'unsupported' ? 'unsupported' : 'failed';
}

// Carries to the Teams chat what the members of a group's portal room did to its members, each
// chat's changes in the order they came, through a link of the internal user who made them whose
// Teams account is in the chat, checked on every change: an invite adds the ghost or the internal
// user to the chat, a removal removes them. A call reads the chat's members first, so that one
// whose answer was lost, and which took effect, is not made twice. Additions keep to Graph's
// pace. A change Teams does not take is undone in the room, with a notice: an invite is revoked,
// and a member removed comes back (#15). Its logs carry ids only, never a Matrix id, which holds a
// Teams user id. Its pass takes the chat request worker's lock, so that the two take turns and the
// connections the locks hold stay at fourteen (architecture.md, Sending).
export function makeMemberChangeWorker(deps: MemberChangeWorkerDeps): Worker {
	const additions = makeSpacing(ADDITION_SPACING_MS);
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CHAT_REQUEST_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'member change pass failed',
		runPass: async (isStopping) => {
			const pass: Pass = { accesses: new Map(), additions };
			await handleDueEntries(
				() => fetchDueChatHeads(deps),
				(change) => handleChange(deps, change, pass),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

// The oldest change of each chat: the rest wait for it, so that a removal never comes before the
// addition of the member it removes.
async function fetchDueChatHeads(deps: MemberChangeWorkerDeps): Promise<MemberChange[]> {
	const { db } = deps.database;
	const heads = db
		.selectDistinctOn([memberChanges.teamsChatId])
		.from(memberChanges)
		.orderBy(memberChanges.teamsChatId, memberChanges.position)
		.as('heads');
	return db
		.select()
		.from(heads)
		.where(lte(heads.nextAttemptAt, sql`now()`))
		.orderBy(heads.position)
		.limit(BATCH_SIZE);
}

async function handleChange(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	pass: Pass
): Promise<void> {
	const ids: LogIds = { eventId: change.eventId, roomId: change.roomId };
	try {
		const waitMs =
			change.kind === 'addition'
				? pass.additions.computeWaitMs(change.teamsChatId, performance.now())
				: 0;
		if (waitMs > 0) {
			await defer(deps, change, waitMs, ids);
			return;
		}
		const outcome = await carryOut(deps, change, pass, ids);
		switch (outcome.kind) {
			case 'done':
				await finishDone(deps, change, outcome);
				return;
			case 'undone':
				await finishUndone(deps, change, outcome, pass);
				return;
			case 'postponed':
				await postpone(deps, change, outcome, pass);
				return;
		}
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'member change failed');
		await postpone(
			deps,
			change,
			{ kind: 'postponed', cause: { reason: 'error', call: null }, ids, found: null },
			pass
		);
	}
}

// An addition that must wait for its chat's pace falls due again once it is over, which counts as
// no attempt, and holds back that chat's other changes alone. Its due time is set on the database's
// clock, which the next pass compares it with.
async function defer(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	waitMs: number,
	ids: LogIds
): Promise<void> {
	const delayMs = Math.ceil(waitMs);
	await deps.database.db
		.update(memberChanges)
		.set({ nextAttemptAt: sql`now() + make_interval(secs => ${delayMs / 1_000})` })
		.where(eq(memberChanges.eventId, change.eventId));
	deps.logger.debug({ ...ids, delayMs }, 'member change paced');
}

async function carryOut(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	pass: Pass,
	ids: LogIds
): Promise<Outcome> {
	const found = await findLinkInChat(
		deps,
		change.matrixUserId,
		change.teamsChatId,
		pass.accesses,
		ids
	);
	switch (found.kind) {
		case 'postponed':
			return { kind: 'postponed', cause: found.cause, ids: found.ids, found: null };
		case 'link_broken':
			// An addition by address says it apart, which tells how to mend the link; an invite or a
			// removal tells a failure, as it always did.
			return makeUndone(change.email === null ? 'failed' : 'link_broken', 'link broken', ids, null);
		case 'absent':
			return makeUndone('failed', 'no link of the user in the chat', ids, null);
		case 'found':
			break;
	}
	if (found.chat.chatType !== 'group') {
		return makeUndone('unsupported', 'not a group chat', found.ids, found);
	}
	const target = await findTarget(deps, change);
	if (target === null) return makeUndone('unsupported', 'not a Teams user', found.ids, found);
	if (target.kind === 'address') {
		return addByAddress(deps, change, found, target.email, pass.additions);
	}
	return change.kind === 'addition'
		? addMember(deps, change, found, target, pass.additions)
		: removeMember(deps, change, found, target);
}

async function findTarget(
	deps: MemberChangeWorkerDeps,
	change: MemberChange
): Promise<Target | null> {
	if (change.email !== null) return { kind: 'address', email: change.email };
	const matrixUserId = change.target;
	if (matrixUserId === null) return null;
	if (deps.gateway.isBridgeUser(matrixUserId)) {
		const teamsUserId = deps.ghosts.findTeamsUserId(matrixUserId);
		return teamsUserId === null ? null : { kind: 'ghost', teamsUserId };
	}
	const [oldest, ...others] = await deps.database.db
		.select()
		.from(links)
		.where(eq(links.matrixUserId, matrixUserId))
		.orderBy(asc(links.linkedAt));
	return oldest === undefined ? null : { kind: 'internalUser', links: [oldest, ...others] };
}

function findMember(members: readonly ChatMember[], target: MatrixTarget): ChatMember | null {
	return (
		members.find((member) =>
			target.kind === 'ghost'
				? member.teamsUserId.toLowerCase() === target.teamsUserId
				: target.links.some((link) => isSameTeamsUser(link, member))
		) ?? null
	);
}

// A person the chat lists already is added: an earlier attempt, whose answer was lost, took effect
// (port.ts). The call counts toward the chat's pace whatever the answer, as a send does: the bridge
// does not know whether Graph counts a refused call, and pacing one it did not costs only a delay.
async function addMember(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	found: FoundLink,
	target: MatrixTarget,
	additions: Spacing
): Promise<Outcome> {
	if (findMember(found.chat.members, target) !== null) {
		return { kind: 'done', reason: 'already in the chat', ids: found.ids };
	}
	const person = await fetchIdentity(deps, found, target);
	try {
		const added = await deps.adapter.addMember(found.access, change.teamsChatId, person);
		if (!added.ok) return failCall(deps, 'addMember', added, found);
		return { kind: 'done', reason: 'added', ids: found.ids };
	} finally {
		additions.record(change.teamsChatId, performance.now());
	}
}

// Adds the person an `add` names by address (#436), through the link that reaches the chat, whose
// account the chat's members were just read with. The address is resolved as the chat command
// resolves one: a person that link saw, by their Teams user id, else the address in the link's
// tenant, which a guest link reaches by the domains of its tenant. A link that reaches the chat but
// not the address ends the change as unreachable, though another link of the user may reach it: a
// person reaches a Teams chat only through a link, and the chat decides which. A person the chat
// lists with that address, or whom the link saw and the chat lists, is in already, and no call adds
// them again; once the bridge called Teams, a chat that lists them is their addition's own, as one
// whose answer was lost took effect. The call counts toward the chat's pace as an invite's does.
async function addByAddress(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	found: FoundLink,
	email: string,
	additions: Spacing
): Promise<Outcome> {
	const { ids } = found;
	const done = (answer: 'added' | 'already'): Outcome => ({
		kind: 'done',
		reason: answer === 'added' ? 'added' : 'already in the chat',
		ids,
		answer
	});
	const alreadyAnswer = change.calledAt === null ? 'already' : 'added';
	const address = email.toLowerCase();
	if (found.chat.members.some((member) => member.email?.toLowerCase() === address)) {
		return done(alreadyAnswer);
	}
	const resolved = await resolveAddress(deps, found.linkId, found.access, email);
	if (!resolved.ok) return failCall(deps, 'resolveIdentity', resolved, found);
	const person = resolved.value;
	if (
		person.isVerified &&
		found.chat.members.some((member) =>
			isSameTeamsUser(member, { tenantId: person.tenantId, teamsUserId: person.userReference })
		)
	) {
		return done(alreadyAnswer);
	}
	const [link] = await deps.database.db
		.select({ kind: links.kind, tenantId: links.tenantId })
		.from(links)
		.where(eq(links.id, found.linkId));
	// The link ended since the chat's members were read: its internal user relinks, or asks again.
	if (link === undefined) return makeUndone('failed', 'link ended', ids, found);
	if (!doesLinkReach(link, deps.allowlist, person.isVerified, email)) {
		return makeUndone('unreachable', 'address not reached by the link', ids, found);
	}
	await deps.database.db
		.update(memberChanges)
		.set({ calledAt: sql`coalesce(${memberChanges.calledAt}, now())` })
		.where(eq(memberChanges.eventId, change.eventId));
	try {
		const added = await deps.adapter.addMember(found.access, change.teamsChatId, person);
		if (!added.ok) return failCall(deps, 'addMember', added, found);
		return done('added');
	} finally {
		additions.record(change.teamsChatId, performance.now());
	}
}

// A ghost's person is the one the link saw, named by their Teams user id and type in the link's
// tenant. The bridge keeps the tenant and the type of the people its link saw with an address in
// its own tenant only, so any other is taken for a member of the link's tenant, whom Teams is
// expected to refuse where they are not (INFERENCE: no run made the call). An internal user is
// named by their account in the link's tenant, or else in the tenant of their oldest link.
async function fetchIdentity(
	deps: MemberChangeWorkerDeps,
	found: FoundLink,
	target: MatrixTarget
): Promise<ResolvedIdentity> {
	if (target.kind === 'ghost') {
		const seen = await findPersonSeenById(deps.database, found.linkId, target.teamsUserId);
		return (
			seen ?? {
				tenantId: found.access.tenantId,
				userReference: target.teamsUserId,
				type: 'Member',
				isVerified: false
			}
		);
	}
	const account =
		target.links.find((link) => isSameTenant(link.tenantId, found.access.tenantId)) ??
		target.links[0];
	return {
		tenantId: account.tenantId,
		userReference: account.teamsUserId,
		type: account.kind === 'guest' ? 'Guest' : 'Member',
		isVerified: true
	};
}

async function removeMember(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	found: FoundLink,
	target: MatrixTarget
): Promise<Outcome> {
	const member = findMember(found.chat.members, target);
	if (member === null) return { kind: 'done', reason: 'not in the chat', ids: found.ids };
	const removed = await deps.adapter.removeMember(found.access, change.teamsChatId, member);
	if (!removed.ok) return failCall(deps, 'removeMember', removed, found);
	return { kind: 'done', reason: 'removed', ids: found.ids };
}

// A call Teams throttled, or that may pass later, goes again (port.ts). A refusal, which would
// come again, undoes the change; so does a failure the bridge cannot tell apart, such as a broken
// link. A removal Teams does not find the member of is done.
function failCall(
	deps: MemberChangeWorkerDeps,
	operation: 'addMember' | 'removeMember' | 'resolveIdentity',
	failed: { readonly failure: AdapterFailure; readonly retryAfterMs?: number },
	found: FoundLink
): Outcome {
	const call = makeFailedCall(operation, failed);
	countRateLimited(deps.metrics, call);
	const reason = `${operation} ${call.failure}`;
	const { ids } = found;
	switch (call.failure) {
		case 'RATE_LIMITED':
		case 'TRANSIENT':
			return { kind: 'postponed', cause: { reason, call }, ids, found };
		case 'NOT_FOUND':
			return operation === 'removeMember'
				? { kind: 'done', reason, ids }
				: makeUndone('unsupported', reason, ids, found);
		case 'UNSUPPORTED':
		case 'REFUSED':
			return makeUndone('unsupported', reason, ids, found);
		case 'SIGN_IN_REQUIRED':
		case 'UNKNOWN':
		case 'CREDENTIALS_REJECTED':
		case 'QUOTA_REACHED':
			return makeUndone('failed', reason, ids, found);
	}
}

// An addition by address ends with its answer, in the direct chat where it was typed, queued in the
// transaction that deletes it, so that a stop between the two loses nothing and answers nothing
// twice. The notice names the group by its room's id: the outbox reads the room's name when it sends
// it, and no name waits in the database.
async function answerAddition(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	answerRoomId: string,
	notice: Notice
): Promise<boolean> {
	const answered = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(memberChanges)
			.where(eq(memberChanges.eventId, change.eventId))
			.returning({ eventId: memberChanges.eventId });
		if (deleted.length === 0) return false;
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: answerRoomId,
			notice,
			audience: { kind: 'person', matrixUserId: change.matrixUserId }
		});
		return true;
	});
	if (answered) deps.onNoticeQueued();
	return answered;
}

async function finishDone(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	outcome: Extract<Outcome, { kind: 'done' }>
): Promise<void> {
	if (change.email !== null && change.answerRoomId !== null) {
		const group = { email: change.email, roomId: change.roomId };
		await answerAddition(
			deps,
			change,
			change.answerRoomId,
			outcome.answer === 'already'
				? { kind: 'addAlready', ...group }
				: { kind: 'addAdded', ...group }
		);
	} else {
		await deps.database.db.delete(memberChanges).where(eq(memberChanges.eventId, change.eventId));
	}
	deps.logger.info(
		{ ...outcome.ids, kind: change.kind, outcome: 'done', reason: outcome.reason },
		'member change carried out'
	);
}

// What an addition by address that was undone tells its internal user.
function makeAdditionUndoNotice(email: string, why: UndoKind): Notice {
	switch (why) {
		case 'unsupported':
			return { kind: 'addUnsupported', email };
		case 'unreachable':
			return { kind: 'addUnreachable', email };
		case 'link_broken':
			return { kind: 'addLinkBroken', email };
		case 'failed':
			return { kind: 'addFailed', email };
	}
}

// The change ends with its notice, to the internal user who made it, in the transaction that
// deletes it: an invite is revoked, and a member removed gets the notice alone, once the change is
// gone, so that the room, which follows the chat's members no further than the changes still
// waiting, brings the member back. An addition by address has no invite to revoke, and the room
// changed nothing: its notice goes to the direct chat where it was typed.
async function finishUndone(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	outcome: Extract<Outcome, { kind: 'undone' }>,
	pass: Pass
): Promise<void> {
	const logUndone = (): void => {
		deps.logger[outcome.why === 'failed' ? 'error' : 'warn'](
			{ ...outcome.ids, kind: change.kind, outcome: outcome.why, reason: outcome.reason },
			'member change undone'
		);
	};
	if (change.email !== null && change.answerRoomId !== null) {
		await answerAddition(
			deps,
			change,
			change.answerRoomId,
			makeAdditionUndoNotice(change.email, outcome.why)
		);
		logUndone();
		return;
	}
	const { target } = change;
	// A change names an address or a Matrix user (member_changes_one_target): this one names none.
	if (target === null) {
		await deps.database.db.delete(memberChanges).where(eq(memberChanges.eventId, change.eventId));
		logUndone();
		return;
	}
	const notice: Notice = UNDO_NOTICES[change.kind][toRoomUndo(outcome.why)];
	const audience = { kind: 'person', matrixUserId: change.matrixUserId } as const;
	const undone = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(memberChanges)
			.where(eq(memberChanges.eventId, change.eventId))
			.returning({ eventId: memberChanges.eventId });
		if (deleted.length === 0) return false;
		await enqueueHomeserverAction(
			tx,
			change.kind === 'addition'
				? {
						kind: 'revokeInvite',
						roomId: change.roomId,
						invitee: target,
						explanation: { notice, audience }
					}
				: { kind: 'notice', roomId: change.roomId, notice, audience }
		);
		return true;
	});
	if (undone) deps.onNoticeQueued();
	logUndone();
	if (!undone || change.kind !== 'removal') return;
	const found = outcome.found ?? (await findChatThroughOthers(deps, change, pass));
	if (found === null) {
		deps.logger.warn({ ...outcome.ids, kind: change.kind }, 'member not brought back');
		return;
	}
	await bringBack(deps, change, found, pass);
}

// A removal that failed before the chat's members were read, as with a broken link, has them read
// through the link of another internal user in the room whose Teams account is in the chat.
async function findChatThroughOthers(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	pass: Pass
): Promise<FoundLink | null> {
	const listed = await deps.gateway.listRoomMembers(change.roomId);
	if (!listed.ok) return null;
	const ids: LogIds = { eventId: change.eventId, roomId: change.roomId };
	for (const { userId, membership } of listed.value) {
		if (membership !== 'join' || userId === change.matrixUserId) continue;
		if (deps.gateway.isBridgeUser(userId)) continue;
		const found = await findLinkInChat(deps, userId, change.teamsChatId, pass.accesses, ids);
		if (found.kind === 'found') return found;
	}
	return null;
}

// A member Teams did not remove comes back as the room follows the chat's members: their ghost
// joins again, the bot inviting it first, and an internal user is invited again. A failure of it
// is logged, and left to the next change of the chat's members, which the room follows as well.
async function bringBack(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	found: FoundLink,
	pass: Pass
): Promise<void> {
	const group = await splitGroupMembers(deps.database, found.chat.members);
	const followed = await withChatLock(deps.database, change.teamsChatId, () =>
		followGroupMembers(deps, change.roomId, group, found.ids)
	);
	if (!followed.ok) {
		deps.logger.warn(
			makeFailureIds(followed.failure, { ...found.ids, roomId: change.roomId }),
			'member not brought back'
		);
		return;
	}
	const source = {
		linkId: found.linkId,
		tenantId: found.access.tenantId,
		accesses: pass.accesses,
		ids: found.ids
	};
	await showGhostPhotos(deps, source, change.roomId, group.unlinked);
}

// Postponed after the wait Teams asked for, or an exponential backoff, within the retry bounds
// counted from when the change was queued, past which it is undone as failed.
async function postpone(
	deps: MemberChangeWorkerDeps,
	change: MemberChange,
	outcome: Extract<Outcome, { kind: 'postponed' }>,
	pass: Pass
): Promise<void> {
	const { cause, ids, found } = outcome;
	const { reason, call } = cause;
	const { attempts, delayMs } = computeNextAttempt(
		deps.retries,
		change.attempts,
		change.queuedAt,
		cause
	);
	if (delayMs === null) {
		const undone = makeUndone('failed', reason, { ...ids, attempts }, found);
		await finishUndone(deps, change, undone, pass);
		return;
	}
	await deps.database.db
		.update(memberChanges)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(memberChanges.eventId, change.eventId));
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'member change postponed');
}

function makeUndone(
	why: UndoKind,
	reason: string,
	ids: LogIds,
	found: FoundLink | null
): Extract<Outcome, { kind: 'undone' }> {
	return { kind: 'undone', why, reason, ids, found };
}
