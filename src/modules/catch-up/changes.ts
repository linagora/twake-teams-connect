import { and, eq, sql } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import type { ListedMessage, Period } from '../../product/port.js';
import { fetchKnownMessages, type KnownMessage } from '../bridging/message-map.js';
import { portalRooms } from '../bridging/schema.js';
import { saveCaughtUpChanges, type CaughtUpChange } from '../inbox/caught-up.js';
import { links } from '../link/schema.js';

// The messages of a chat that Teams listed as modified within the period, read through the link.
export interface ReadMessages {
	readonly linkId: string;
	readonly linkedAt: Date;
	readonly chatId: string;
	readonly period: Period;
	readonly messages: readonly ListedMessage[];
}

// A change, at the time Teams made it.
interface TimedChange extends CaughtUpChange {
	readonly at: Date;
}

// Keeps the link until the transaction ends, which an unlink then waits for; false once it ended.
export async function keepLink(tx: DatabaseTransaction, linkId: string): Promise<boolean> {
	const [link] = await tx
		.select({ id: links.id })
		.from(links)
		.where(eq(links.id, linkId))
		.for('key share');
	return link !== undefined;
}

// Stores the changes that the messages tell in the inbox, and tells how many: the inbox worker takes
// them as notifications. The chat's portal room, if it has one, is then read up to the end of the
// period, unless its own reading stopped before the period starts: what lies between is left to the
// room's next read.
export async function saveChanges(tx: DatabaseTransaction, read: ReadMessages): Promise<number> {
	const { linkId, linkedAt, chatId, period, messages } = read;
	const known = await fetchKnownMessages(
		tx,
		chatId,
		messages.map(({ id }) => id)
	);
	const changes = computeChanges(messages, known, linkedAt);
	await saveCaughtUpChanges(tx, linkId, chatId, changes);
	const readUntil = computeNextStart(period.before).toISOString();
	const unreadSince = sql`coalesce(${portalRooms.changesReadUntil}, ${portalRooms.createdAt})`;
	await tx
		.update(portalRooms)
		.set({ changesReadUntil: sql`${readUntil}::timestamptz` })
		.where(
			and(
				eq(portalRooms.teamsChatId, chatId),
				sql`${unreadSince} >= ${period.after.toISOString()}::timestamptz`,
				sql`${unreadSince} < ${readUntil}::timestamptz`
			)
		);
	return changes.length;
}

// Graph's filter leaves out both ends of a period (port.ts): the next one starts a millisecond before
// this one ended, so that a message modified at that very moment is read once.
export function computeNextStart(periodEnd: Date): Date {
	return new Date(periodEnd.getTime() - 1);
}

// The notifications Graph would have sent, in the order of the changes. A message that the bridge does
// not know, created since the link, gives its creation, then its change if Teams modified it since:
// telling a creation by the time of linking rather than by the period's start keeps a message whose
// creation and change fall in two periods. One created before the link crosses, if at all, with the
// history of the portal room a new link's read opens (#38): the bridge then knows it, and an edit or a
// deletion of it crosses as of any other message it knows. A deleted message gives its deletion, unless
// the bridge redacted its events already; so does one the bridge does not know, since a notification of
// its creation may still wait in the inbox.
function computeChanges(
	messages: readonly ListedMessage[],
	known: ReadonlyMap<string, KnownMessage>,
	linkedAt: Date
): TimedChange[] {
	const changes = messages.flatMap((message): TimedChange[] => {
		const { id, createdAt, lastModifiedAt, deletedAt } = message;
		const knownMessage = known.get(id) ?? null;
		if (knownMessage === null && createdAt <= linkedAt) return [];
		if (deletedAt !== null) {
			return knownMessage?.isRedacted === true
				? []
				: [{ event: 'deleted', messageId: id, at: lastModifiedAt }];
		}
		const created: TimedChange = { event: 'created', messageId: id, at: createdAt };
		const updated: TimedChange = { event: 'updated', messageId: id, at: lastModifiedAt };
		return [
			...(knownMessage === null ? [created] : []),
			...(lastModifiedAt > createdAt ? [updated] : [])
		];
	});
	return changes.sort((a, b) => a.at.getTime() - b.at.getTime());
}
