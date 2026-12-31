import { and, eq, sql } from 'drizzle-orm';

import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { portalRooms } from './schema.js';

// The most bytes of images and files the bridge copies from one Teams chat to the homeserver in a
// UTC day: enough for a message with the ten files Teams lets it carry, each as large as the bridge
// reads (teams-files.ts). Whoever writes in a chat, a partner's Teams user included, fills the
// homeserver's storage no faster than that. The count is a chat's, not the bridge's: a chat that
// used its day leaves the images and files of the others to cross.
const MAX_DAILY_COPIED_BYTES = 1024 * 1024 * 1024;

const TODAY = sql`(now() at time zone 'utc')::date`;

// What the chat's day still takes, as the images and files of one of its messages are copied. The
// handling's end stores what it copied: a message handled again after a failure, whose images and
// files are uploaded again, counts once.
export interface DailyCopies {
	// The bytes the day still takes.
	readonly getLeft: () => number;
	readonly add: (bytes: number) => void;
	// The bytes this handling copied.
	readonly getCopied: () => number;
}

export async function openDailyCopies(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<DailyCopies> {
	const [room] = await database.db
		.select({ bytes: portalRooms.copiedBytes })
		.from(portalRooms)
		.where(and(eq(portalRooms.teamsChatId, teamsChatId), eq(portalRooms.copiedOn, TODAY)));
	const copiedBefore = room?.bytes ?? 0;
	let copied = 0;
	return {
		getLeft: () => Math.max(0, MAX_DAILY_COPIED_BYTES - copiedBefore - copied),
		add: (bytes) => {
			copied += bytes;
		},
		getCopied: () => copied
	};
}

// What a handled message copied from its chat.
export interface CopiedBytes {
	readonly teamsChatId: string;
	readonly bytes: number;
}

// Counts what a message copied in its chat's day, in the transaction that stores its handling. A
// message its writer deletes then shows again is copied again, and counts again.
export async function saveCopiedBytes(
	tx: DatabaseTransaction,
	{ teamsChatId, bytes }: CopiedBytes
): Promise<void> {
	await tx
		.update(portalRooms)
		.set({
			copiedOn: TODAY,
			copiedBytes: sql`case when ${portalRooms.copiedOn} = ${TODAY} then ${portalRooms.copiedBytes} else 0 end + ${bytes}`
		})
		.where(eq(portalRooms.teamsChatId, teamsChatId));
}
