import { eq } from 'drizzle-orm';

import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { makeUrlUnder } from '../../infra/url.js';
import { fileUrls } from './schema.js';

export interface FileUrlSettings {
	readonly publicUrl: string;
	readonly lifetimeMs: number;
}

// What a file URL serves: the content an event of a portal room names.
export interface FileToServe {
	readonly eventId: string;
	readonly roomId: string;
	readonly contentUri: string;
}

export interface SavedFileUrl {
	readonly id: string;
	readonly url: string;
	readonly expiresAt: Date;
}

// The units of a file's size, a thousand times larger each, as the bridge's notices count them.
const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

const PARIS_DAY = new Intl.DateTimeFormat('fr-FR', {
	day: 'numeric',
	month: 'long',
	timeZone: 'Europe/Paris'
});

// Saves the event's file URL with a new secret, which replaces any an earlier attempt of its send
// saved: that attempt reached no one, since a send goes again only when Teams made no message of it.
// The URL lies under the bridge's public address, and the store keeps a hash of its secret only.
export async function saveFileUrl(
	database: DatabaseHandle,
	settings: FileUrlSettings,
	file: FileToServe
): Promise<SavedFileUrl> {
	const secret = makeRandomToken();
	const stored = {
		secretHash: hashToken(secret),
		roomId: file.roomId,
		contentUri: file.contentUri,
		expiresAt: new Date(Date.now() + settings.lifetimeMs)
	};
	const [saved] = await database.db
		.insert(fileUrls)
		.values({ eventId: file.eventId, ...stored })
		.onConflictDoUpdate({ target: fileUrls.eventId, set: stored })
		.returning({ id: fileUrls.id });
	if (saved === undefined) throw new Error('The file URL was not saved');
	const url = makeUrlUnder(settings.publicUrl, `files/${secret}`).href;
	return { id: saved.id, url, expiresAt: stored.expiresAt };
}

export async function deleteFileUrl(database: DatabaseHandle, id: string): Promise<void> {
	await database.db.delete(fileUrls).where(eq(fileUrls.id, id));
}

// What the Teams message says of a file after its name: its size, when the event gives one, and
// the day its URL expires, in Paris time.
export function describeServedFile(size: number | null, expiresAt: Date): string {
	const until = `disponible jusqu’au ${formatDay(expiresAt)}`;
	return size === null ? until : `${formatSize(size)}, ${until}`;
}

// A size in the largest unit it reaches once rounded, so that 999,96 ko reads 1 Mo.
function formatSize(bytes: number): string {
	let value = bytes;
	let unit = 0;
	while (unit < SIZE_UNITS.length - 1 && Math.round(value * 10) / 10 >= 1_000) {
		value /= 1_000;
		unit += 1;
	}
	return new Intl.NumberFormat('fr-FR', {
		style: 'unit',
		unit: SIZE_UNITS[unit],
		maximumFractionDigits: 1
	}).format(value);
}

// The first of a month reads 1er in French.
function formatDay(at: Date): string {
	return PARIS_DAY.formatToParts(at)
		.map(({ type, value }) => (type === 'day' && value === '1' ? '1er' : value))
		.join('');
}
