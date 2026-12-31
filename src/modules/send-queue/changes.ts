import { setTimeout as sleep } from 'node:timers/promises';
import { eq } from 'drizzle-orm';

import {
	findOutgoingEdit,
	findOutgoingMessage,
	isMessageEvent,
	isRedactedMessage,
	stripReplyFallback,
	type FetchedEvent,
	type OutgoingEdit,
	type OutgoingMessage
} from '../../homeserver/events.js';
import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type Poster
} from '../../homeserver/gateway.js';
import type { Language } from '../../i18n/languages.js';
import type { LogIds } from '../../infra/errors.js';
import type { Notice } from '../../notices.js';
import type { LinkAccess } from '../../product/port.js';
import {
	fetchMappedEvents,
	fetchMappedTeamsMessageId,
	saveMessageEditIn,
	type MappedEvents
} from '../bridging/message-map.js';
import { isTemporary, makeFailedCall, type TemporaryFailure } from '../bridging/retry.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { isPastRetention } from '../retention/age.js';
import { describePoll } from './poll-text.js';
import { sendQueue } from './schema.js';

// The edits and deletions that internal users make in Twake Chat reach Teams from here (#404): what
// a queue entry of kind edit or deletion needs to know before its call, and what it records once
// Teams took the change. The worker keeps what the entries share: the order, the pace, the lock of
// the chat, the retries and the notices.

// What the edit or the deletion needs of the worker's deps: the link's accesses, the homeserver the
// events are read from, and Teams.
export interface ChangeDeps extends LinkAccessDeps {
	readonly gateway: HomeserverGateway;
	// The language of what the Teams users of a chat read, as the text of a poll.
	readonly bridgeLanguage: Language;
	readonly messageIdRetentionMs: number | null;
}

// A queue entry that carries a change: the event of the change, the one it concerns, and who made it.
export interface ChangeEntry {
	readonly eventId: string;
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly kind: 'edit' | 'deletion';
	readonly annotatedEventId: string | null;
	readonly sender: string;
}

// What goes to Teams: the new text of a message, which is the caption of an image, or the deletion of
// a message. Both name the Teams message by its id. An edit carries the time of the last edit the
// bridge handled of the message, which the read after it must show a later one than.
export type SentChange =
	| {
			readonly kind: 'edit';
			readonly messageId: string;
			readonly text: string;
			readonly handledEditAt: Date | null;
	  }
	| { readonly kind: 'deletion'; readonly messageId: string };

// What the entry's preparation found. A change that does not cross ends with the notice of one that
// did not (#160), unless it goes nowhere that its author would notice. It is `unsupported` where the
// bridge does not carry it, as without the tenant's consent, and `failed` where Teams or the
// homeserver refused it. A failure that may pass later postpones the entry.
export type ChangePreparation =
	| {
			readonly kind: 'ready';
			// The access that edits and deletes, which a refresh asked for apart (EDIT_SCOPES).
			readonly access: LinkAccess;
			readonly change: SentChange;
			readonly ids: LogIds;
	  }
	| {
			readonly kind: 'not_sent';
			readonly outcome: 'unsupported' | 'failed';
			readonly reason: string;
			readonly ids: LogIds;
			readonly notifies: boolean;
			// The notice that answers it when it says more than its kind's.
			readonly notice?: Notice;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

// A step of the preparation: what it found, or how the whole ends.
type Step<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly end: ChangePreparation };

// The message a change concerns: the event it names, as the homeserver gives it, the Teams message
// that event became, and the events of that message.
interface ChangedMessage {
	readonly target: FetchedEvent;
	readonly teamsMessageId: string;
	readonly mapped: MappedEvents;
	readonly ids: LogIds;
}

// Finds what an edit or a deletion of a message needs, under the chat's lock, before any call to
// Teams, from the cheapest check to the dearest: the entry's own event and the event it concerns,
// which the homeserver gives with its sender, the Teams message that event became, and last the
// link's access to edit, a refresh that Teams answers with the tenant's consent or without it. No
// message body is kept: the new text is read from the homeserver now. The reader is whoever reads the
// room's events for a send, the ghost of a 1:1's other member or the bridge bot.
//
// Only the author of a message changes it: the event the change concerns must have been sent by the
// change's own sender. The homeserver already refuses an internal user's redaction of another's
// event in the rooms the bridge makes, where their level is below the one that redacts, and it
// leaves an edit by another sender unapplied (Event replacements, Matrix specification v1.19, read
// 2026-12-13); this is the bridge's own check, on what it reads, so that no change of a message
// reaches Teams for one who did not write it.
//
// A Teams message is a whole. An edit changes the first event of the message, the one the message
// map holds, and keeps the images and files the message shows after its text. A deletion takes the
// Teams message away once no event of it is left in the room: the redaction of one of several
// events changes nothing in Teams, and its author is told.
export async function prepareChange(
	deps: ChangeDeps,
	entry: ChangeEntry,
	linkId: string,
	reader: Poster | null,
	ownEvent: FetchedEvent,
	accesses: AccessCache,
	ids: LogIds
): Promise<ChangePreparation> {
	// An edit redacted since it was queued, as when its author took it back, reads as no edit: there
	// is nothing to pass on, and nothing is said.
	const edit = entry.kind === 'edit' ? findOutgoingEdit(ownEvent) : null;
	if (entry.kind === 'edit' && edit === null) {
		return end('unsupported', 'edit redacted since queued', ids, false);
	}
	const concerned = await findChangedMessage(deps, entry, reader, ids);
	if (!concerned.ok) return concerned.end;
	const messageIds = concerned.value.ids;
	const change =
		edit === null
			? await makeDeletion(deps, entry, reader, concerned.value)
			: makeEdit(edit, concerned.value, deps.bridgeLanguage);
	if (!change.ok) return change.end;
	const fresh = await fetchCachedAccess(deps, linkId, accesses, messageIds, 'edits');
	if (fresh.kind === 'ended') return end('failed', 'link ended', messageIds, true);
	if (fresh.kind === 'failed') {
		const call = makeFailedCall('refreshEditAccess', fresh);
		if (isTemporary(call.failure)) {
			const cause = { reason: `refresh ${call.failure}`, call };
			return { kind: 'postponed', cause, ids: messageIds };
		}
		// A tenant whose tenant admin did not consent to the permission answers UNSUPPORTED: the notice
		// of #160 stays, as it was before the bridge edited anything.
		const outcome = call.failure === 'UNSUPPORTED' ? 'unsupported' : 'failed';
		return end(outcome, `refresh ${call.failure}`, messageIds, true);
	}
	return { kind: 'ready', access: fresh.access, change: change.value, ids: messageIds };
}

// The event the change concerns, its author, and the Teams message it became, or how the change
// ends: quietly where nothing of what its author did is lost, as an edit of an event they took back
// since, or with the notice where it is.
async function findChangedMessage(
	deps: ChangeDeps,
	entry: ChangeEntry,
	reader: Poster | null,
	ids: LogIds
): Promise<Step<ChangedMessage>> {
	const targetId = entry.annotatedEventId;
	if (targetId === null) return stop(end('unsupported', 'no event concerned', ids, false));
	const read = await deps.gateway.fetchEvent(reader, entry.roomId, targetId);
	if (!read.ok) return stop(makeEventReadFailure(read.failure, ids));
	const target = read.value;
	// An event that a redaction emptied has no text left to change: its deletion goes by its own entry.
	if (entry.kind === 'edit' && isRedactedMessage(target)) {
		return stop(end('unsupported', 'event redacted', ids, false));
	}
	if (target.sender !== entry.sender) {
		return stop(end('unsupported', 'change by another than the author', ids, true));
	}
	const teamsMessageId = await fetchMappedTeamsMessageId(
		deps.database,
		entry.teamsChatId,
		targetId
	);
	if (teamsMessageId === null) return stop(await findUnmappedEnd(deps, target, targetId, ids));
	const mapped = await fetchMappedEvents(deps.database, entry.teamsChatId, teamsMessageId);
	if (mapped === null) return stop(end('unsupported', 'message not mapped', ids, false));
	return {
		ok: true,
		value: { target, teamsMessageId, mapped, ids: { ...ids, messageId: teamsMessageId } }
	};
}

// A message the bridge has no Teams message for: a send that failed was answered by its own notice,
// and a send whose outcome is unknown may be in the chat, which the bridge cannot tell and will not
// change. The queue does not hold a message whose ids the purge erased: its author is told that the
// bridge changes nothing of it in Teams any more (#552).
async function findUnmappedEnd(
	deps: ChangeDeps,
	target: FetchedEvent,
	targetId: string,
	ids: LogIds
): Promise<ChangePreparation> {
	const [queued] = await deps.database.db
		.select({ state: sendQueue.state })
		.from(sendQueue)
		.where(eq(sendQueue.eventId, targetId));
	if (queued === undefined && isMessageEvent(target)) {
		if (isPastRetention(target.postedAt, deps.messageIdRetentionMs)) {
			return end('unsupported', 'message too old', ids, true, { kind: 'changeTooOld' });
		}
	}
	if (queued === undefined || queued.state === 'failed') {
		return end('unsupported', 'message never reached Teams', ids, false);
	}
	return end('unsupported', 'message not confirmed in Teams', ids, true);
}

// The edit, from the new content of the edit's own event: the first event of the message only, as
// the image and the file events that follow it are parts of it, and a file's caption is not carried
// (run R18, 2026-12-25: the paragraph of a file's link reads back as it was sent, which makes it
// possible, and leaves it for a later change).
function makeEdit(
	edit: OutgoingEdit,
	concerned: ChangedMessage,
	language: Language
): Step<SentChange> {
	const { target, teamsMessageId, mapped, ids } = concerned;
	if (mapped.eventIds[0] !== edit.replaces) {
		return stop(end('unsupported', 'edit of a part of a message', ids, true));
	}
	const original = findOutgoingMessage(target);
	if (original?.kind === 'file') return stop(end('unsupported', 'file caption', ids, true));
	const text = findEditedText(original, edit.content, language);
	if (text === null) return stop(end('unsupported', 'edit not carried', ids, true));
	// A text cannot be edited into nothing, where the caption of an image can be taken away.
	if (text === '' && original?.kind !== 'image') {
		return stop(end('unsupported', 'no text left', ids, true));
	}
	const change: SentChange = {
		kind: 'edit',
		messageId: teamsMessageId,
		text,
		handledEditAt: mapped.handledEditAt
	};
	return { ok: true, value: change };
}

// The deletion, once no event of the message is left in the room, which the homeserver tells by what
// a redaction emptied.
async function makeDeletion(
	deps: ChangeDeps,
	entry: ChangeEntry,
	reader: Poster | null,
	concerned: ChangedMessage
): Promise<Step<SentChange>> {
	const { teamsMessageId, mapped, ids } = concerned;
	for (const eventId of mapped.eventIds) {
		if (eventId === entry.annotatedEventId) continue;
		const read = await deps.gateway.fetchEvent(reader, entry.roomId, eventId);
		if (!read.ok) return stop(makeEventReadFailure(read.failure, ids));
		if (!isRedactedMessage(read.value)) {
			return stop(end('unsupported', 'events of the message remain', ids, true));
		}
	}
	return { ok: true, value: { kind: 'deletion', messageId: teamsMessageId } };
}

// What the edit makes of the message in Teams, by what the message was: the text of a text or an
// emote, the caption of an image, the text a poll reads as, whole, whatever changed of its question
// and its answers. A reply's text may open with the fallback that quotes its message,
// which crosses without it, as for a reply (Rich replies, matrix-org/matrix-spec 974b0b7, read
// 2026-12-06): an edit carries no reply of its own, so that the original says. Teams has no emote:
// one reads after an asterisk. An edit that turns a message into another type of one is not
// carried: the specification lets a text become an emote ("it is legitimate to replace an `m.text`
// event with an `m.emote`", Event replacements, read 2026-12-24), and no other change.
function findEditedText(
	original: OutgoingMessage | null,
	content: OutgoingMessage,
	language: Language
): string | null {
	if (original === null) return null;
	if (original.kind === 'poll') {
		return content.kind === 'poll' ? describePoll(content, language) : null;
	}
	const unquote = (text: string): string =>
		original.inReplyTo === null ? text : stripReplyFallback(text);
	if (original.kind === 'image') {
		return content.kind === 'image' ? unquote(content.caption) : null;
	}
	if (original.kind === 'file' || (content.kind !== 'text' && content.kind !== 'emote'))
		return null;
	const text = unquote(content.text);
	return content.kind === 'emote' ? `* ${text}` : text;
}

function stop(ended: ChangePreparation): { readonly ok: false; readonly end: ChangePreparation } {
	return { ok: false, end: ended };
}

// The change ends without reaching Teams, with the notice of one that did not unless it goes
// nowhere its author would notice.
function end(
	outcome: 'unsupported' | 'failed',
	reason: string,
	ids: LogIds,
	notifies: boolean,
	notice?: Notice
): ChangePreparation {
	const notSent = { kind: 'not_sent', outcome, reason, ids, notifies } as const;
	return notice === undefined ? notSent : { ...notSent, notice };
}

function makeEventReadFailure(failure: HomeserverFailure, ids: LogIds): ChangePreparation {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? { kind: 'postponed', cause: { reason: 'event read failed', call: null }, ids: failureIds }
		: end('failed', 'event read failed', failureIds, true);
}

// How many times the message is read after an edit, to see its new edit time, and how far apart:
// each of ten edits of run R18 (2026-12-25) read the new time at the first read, so that a later one
// is a precaution, which costs nothing while the first one answers.
const EDIT_READS = 4;
const EDIT_READ_INTERVAL_MS = 1_000;

// What an edit leaves in the database, once Teams took it, with its queue entry's state. The message
// is read again, still under the chat's lock, for the time Teams gives of the edit, which is recorded
// as handled: the inbox worker takes the same lock for the whole handling of a notification, so that
// the notification of this very edit, which Graph sends as updated, is handled once this committed,
// and finds the edit handled, where it would otherwise put the text of the first of two quick edits
// back in the room over the second. A read that does not show the edit in four tries, as a Graph
// that lists a change late would give, is logged and records nothing: the notification then
// compares the text of the room with the message's, which shows nothing when they are the same, and
// shows the first text only if the notification of an earlier edit comes between two quick ones.
export async function finishChange(
	deps: ChangeDeps,
	entry: ChangeEntry,
	access: LinkAccess,
	change: SentChange,
	ids: LogIds
): Promise<void> {
	const editedAt =
		change.kind === 'edit' ? await readEditTime(deps, entry, access, change, ids) : null;
	await deps.database.db.transaction(async (tx) => {
		if (change.kind === 'edit' && editedAt !== null) {
			await saveMessageEditIn(tx, entry.teamsChatId, change.messageId, editedAt);
		}
		await tx.update(sendQueue).set({ state: 'sent' }).where(eq(sendQueue.eventId, entry.eventId));
	});
	const message = change.kind === 'edit' ? 'message edited in Teams' : 'message deleted in Teams';
	deps.logger.info({ ...ids, outcome: 'sent' }, message);
}

// The message's last edit time as Graph lists it once it is later than the one handled before the
// edit; null when the reads never showed one.
async function readEditTime(
	deps: ChangeDeps,
	entry: ChangeEntry,
	access: LinkAccess,
	change: Extract<SentChange, { readonly kind: 'edit' }>,
	ids: LogIds
): Promise<Date | null> {
	const { handledEditAt } = change;
	for (let read = 1; read <= EDIT_READS; read += 1) {
		if (read > 1) await sleep(EDIT_READ_INTERVAL_MS);
		const message = await deps.adapter.readMessage(access, entry.teamsChatId, change.messageId);
		if (!message.ok) continue;
		const { editedAt } = message.value;
		if (editedAt !== null && (handledEditAt === null || editedAt > handledEditAt)) return editedAt;
	}
	deps.logger.warn({ ...ids, reads: EDIT_READS }, 'edit time not read');
	return null;
}
